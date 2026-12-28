import axios, { AxiosError } from 'axios';
import { BaseProvider } from '../../core/BaseProvider';
import { EventEmitter } from '../../core/EventEmitter';
import {
  PaymentOptions,
  PaymentResult,
  PaymentStatus,
  ProviderConfig,
  RefundOptions,
  WebhookEvent,
  WebhookHeaders,
} from '../../types';
import {
  getErrorMessage,
  InvalidConfigError,
  PaymentFailedError,
  RefundError,
  ValidationError,
  WebhookVerificationError,
} from '../../utils/errors';
import { toMajorUnitString, toMinorUnitAmount } from '../../utils/currency';
import { validatePaymentId, validatePaymentOptions, validateRefundOptions, validateTimeoutMs } from '../../utils/validators';

const DEFAULT_TIMEOUT_MS = 15000;
const ALLOWED_PAYPAL_CERT_HOSTS = new Set([
  'api.paypal.com',
  'api.sandbox.paypal.com',
  'api-m.paypal.com',
  'api-m.sandbox.paypal.com',
]);

interface PaypalTokenResponse {
  access_token: string;
  expires_in: number;
}

interface PaypalAmount {
  currency_code?: string;
  value?: string;
}

interface PaypalCapture {
  id?: string;
  amount?: PaypalAmount;
  status?: string;
}

interface PaypalPurchaseUnit {
  amount?: PaypalAmount;
  payments?: {
    captures?: PaypalCapture[];
  };
}

interface PaypalOrderResponse {
  id: string;
  status: string;
  purchase_units?: PaypalPurchaseUnit[];
}

interface PaypalRefundResponse {
  id: string;
  status: string;
  amount?: PaypalAmount;
}

interface PaypalVerifySignatureResponse {
  verification_status: string;
}

interface PaypalWebhookEventBody {
  event_type?: string;
  [key: string]: unknown;
}

function mapPaypalStatus(status: string): PaymentStatus {
  switch (status.toUpperCase()) {
    case 'APPROVED':
      return 'authorized';
    case 'COMPLETED':
      return 'captured';
    case 'VOIDED':
    case 'CANCELLED':
    case 'FAILED':
      return 'failed';
    case 'REFUNDED':
      return 'refunded';
    default:
      return 'created';
  }
}

/**
 * Extracts a safe error message and response payload without leaking
 * Axios request config objects (which contain Basic Auth / Bearer tokens).
 */
function extractSafeAxiosError(error: unknown, fallback: string): { message: string; raw: unknown } {
  if (typeof error === 'object' && error !== null && 'response' in error) {
    const axiosErr = error as AxiosError<{ message?: string }>;
    const responseData = axiosErr.response?.data;
    if (responseData && typeof responseData === 'object' && typeof responseData.message === 'string') {
      return { message: responseData.message, raw: responseData };
    }
    return {
      message: getErrorMessage(error, fallback),
      raw: responseData ?? { status: axiosErr.response?.status, code: axiosErr.code },
    };
  }
  return { message: getErrorMessage(error, fallback), raw: { message: getErrorMessage(error, fallback) } };
}

function getHeaderValue(headers: WebhookHeaders | undefined, key: string): string | undefined {
  if (!headers) {
    return undefined;
  }
  const direct = headers[key] ?? headers[key.toLowerCase()];
  if (Array.isArray(direct)) {
    return direct[0];
  }
  return typeof direct === 'string' ? direct : undefined;
}

function isValidPaypalCertUrl(certUrl: string): boolean {
  try {
    const parsed = new URL(certUrl);
    if (parsed.protocol !== 'https:') {
      return false;
    }
    const hostname = parsed.hostname.toLowerCase();
    return ALLOWED_PAYPAL_CERT_HOSTS.has(hostname);
  } catch {
    return false;
  }
}

export class PaypalProvider extends BaseProvider {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;
  private accessToken: string | null = null;
  private tokenExpiresAt = 0;
  private tokenPromise: Promise<string> | null = null;

  constructor(config: ProviderConfig, emitter: EventEmitter) {
    super(config, emitter);
    const apiKey = this.config.apiKey?.trim();
    const secretKey = this.config.secretKey?.trim();
    if (!apiKey || !secretKey) {
      throw new InvalidConfigError('PayPal requires apiKey (clientId) and secretKey', 'paypal');
    }
    validateTimeoutMs(this.config.timeoutMs, 'paypal');
    this.baseUrl = this.config.sandbox ? 'https://api-m.sandbox.paypal.com' : 'https://api-m.paypal.com';
    this.timeoutMs = this.config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async getAccessToken(): Promise<string> {
    if (this.accessToken && Date.now() < this.tokenExpiresAt) {
      return this.accessToken;
    }

    if (this.tokenPromise) {
      return this.tokenPromise;
    }

    this.tokenPromise = this.fetchAccessToken().finally(() => {
      this.tokenPromise = null;
    });

    return this.tokenPromise;
  }

  private async fetchAccessToken(): Promise<string> {
    const auth = Buffer.from(`${this.config.apiKey!.trim()}:${this.config.secretKey!.trim()}`).toString('base64');

    try {
      const response = await axios.post<PaypalTokenResponse>(
        `${this.baseUrl}/v1/oauth2/token`,
        'grant_type=client_credentials',
        {
          timeout: this.timeoutMs,
          headers: {
            Authorization: `Basic ${auth}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
        }
      );

      const token = response.data?.access_token;
      const expiresIn = response.data?.expires_in;
      if (typeof token !== 'string' || token.length === 0 || typeof expiresIn !== 'number' || expiresIn <= 0) {
        throw new Error('Invalid OAuth token response');
      }

      this.accessToken = token;
      this.tokenExpiresAt = Date.now() + expiresIn * 1000 - 10000;

      return token;
    } catch {
      throw new InvalidConfigError('Failed to authenticate with PayPal', 'paypal');
    }
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    validatePaymentOptions(options, 'paypal');

    try {
      const token = await this.getAccessToken();
      const currency = options.currency.toUpperCase();
      const amountValue = toMajorUnitString(options.amount, currency);

      const payload = {
        intent: 'CAPTURE',
        purchase_units: [
          {
            reference_id: options.orderId ?? options.idempotencyKey ?? `ref_${Date.now()}`,
            amount: {
              currency_code: currency,
              value: amountValue,
            },
            description: options.description,
          },
        ],
      };

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
      if (options.idempotencyKey) {
        headers['PayPal-Request-Id'] = options.idempotencyKey;
      }

      const response = await axios.post<PaypalOrderResponse>(`${this.baseUrl}/v2/checkout/orders`, payload, {
        timeout: this.timeoutMs,
        headers,
      });

      const order = response.data;
      if (!order?.id) {
        throw new Error('PayPal did not return an order ID');
      }

      const result: PaymentResult = {
        success: true,
        paymentId: order.id,
        orderId: order.id,
        amount: options.amount,
        currency,
        status: mapPaypalStatus(order.status ?? 'CREATED'),
        provider: 'paypal',
        raw: order,
      };

      this.emitter.emit('payment.created', result);
      return result;
    } catch (error: unknown) {
      const { message, raw } = extractSafeAxiosError(error, 'PayPal order creation failed');
      this.emitter.emit('payment.failed', { provider: 'paypal', error: message, raw });
      throw new PaymentFailedError(message, 'paypal', raw);
    }
  }

  async capturePayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'paypal');

    try {
      const token = await this.getAccessToken();
      const response = await axios.post<PaypalOrderResponse>(
        `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paymentId)}/capture`,
        {},
        {
          timeout: this.timeoutMs,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }
      );

      const capture = response.data;
      const captureDetails = capture.purchase_units?.[0]?.payments?.captures?.[0];
      const currency = (captureDetails?.amount?.currency_code ?? 'USD').toUpperCase();
      const isCaptureCompleted =
        capture.status === 'COMPLETED' && (!captureDetails?.status || captureDetails.status === 'COMPLETED');

      const result: PaymentResult = {
        success: isCaptureCompleted,
        paymentId: captureDetails?.id ?? paymentId,
        amount: toMinorUnitAmount(captureDetails?.amount?.value, currency),
        currency,
        status: isCaptureCompleted ? 'captured' : 'failed',
        provider: 'paypal',
        raw: capture,
      };

      this.emitter.emit('payment.captured', result);
      return result;
    } catch (error: unknown) {
      const { message, raw } = extractSafeAxiosError(error, 'PayPal capture failed');
      this.emitter.emit('payment.failed', { provider: 'paypal', paymentId, error: message, raw });
      throw new PaymentFailedError(message, 'paypal', raw);
    }
  }

  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    validateRefundOptions(options, 'paypal');

    if (options.amount !== undefined && !options.currency) {
      throw new ValidationError('Currency is required for PayPal partial refunds', 'paypal');
    }

    try {
      const token = await this.getAccessToken();
      const payload: Record<string, unknown> = {};

      if (options.amount !== undefined && options.currency) {
        const currency = options.currency.toUpperCase();
        payload.amount = {
          value: toMajorUnitString(options.amount, currency),
          currency_code: currency,
        };
      }
      if (options.reason) {
        payload.note_to_payer = options.reason;
      }

      const headers: Record<string, string> = {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      };
      if (options.idempotencyKey) {
        headers['PayPal-Request-Id'] = options.idempotencyKey;
      }

      const response = await axios.post<PaypalRefundResponse>(
        `${this.baseUrl}/v2/payments/captures/${encodeURIComponent(options.paymentId)}/refund`,
        payload,
        {
          timeout: this.timeoutMs,
          headers,
        }
      );

      const refund = response.data;
      const currency = (refund.amount?.currency_code ?? options.currency ?? 'USD').toUpperCase();
      const success = refund.status === 'COMPLETED' || refund.status === 'PENDING';

      const result: PaymentResult = {
        success,
        paymentId: refund.id,
        amount: toMinorUnitAmount(refund.amount?.value, currency),
        currency,
        status: success ? 'refunded' : 'failed',
        provider: 'paypal',
        raw: refund,
      };

      this.emitter.emit('refund.created', result);
      return result;
    } catch (error: unknown) {
      const { message, raw } = extractSafeAxiosError(error, 'PayPal refund failed');
      throw new RefundError(message, 'paypal', raw);
    }
  }

  async getPayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'paypal');

    try {
      const token = await this.getAccessToken();
      const response = await axios.get<PaypalOrderResponse>(
        `${this.baseUrl}/v2/checkout/orders/${encodeURIComponent(paymentId)}`,
        {
          timeout: this.timeoutMs,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

      const order = response.data;
      const unitAmount = order.purchase_units?.[0]?.amount;
      const captureAmount = order.purchase_units?.[0]?.payments?.captures?.[0]?.amount;
      const amountInfo = captureAmount ?? unitAmount;
      const currency = (amountInfo?.currency_code ?? 'USD').toUpperCase();
      const status = mapPaypalStatus(order.status ?? 'CREATED');

      return {
        success: status !== 'failed',
        paymentId: order.id,
        orderId: order.id,
        amount: toMinorUnitAmount(amountInfo?.value, currency),
        currency,
        status,
        provider: 'paypal',
        raw: order,
      };
    } catch (error: unknown) {
      const { message, raw } = extractSafeAxiosError(error, 'Failed to fetch PayPal order');
      throw new PaymentFailedError(message, 'paypal', raw);
    }
  }

  verifyWebhook(_payload: string, _signature: string): WebhookEvent {
    throw new WebhookVerificationError(
      'PayPal webhook verification is asynchronous and requires calling verifyWebhookAsync(payload, signature, headers).',
      'paypal'
    );
  }

  async verifyWebhookAsync(
    payload: string,
    signature: string,
    headers?: WebhookHeaders
  ): Promise<WebhookEvent> {
    const webhookId = this.config.webhookSecret?.trim();
    if (!webhookId) {
      throw new InvalidConfigError('Webhook ID (webhookSecret) is required for PayPal webhook verification', 'paypal');
    }
    if (typeof payload !== 'string' || !payload) {
      throw new WebhookVerificationError('Webhook payload is required', 'paypal');
    }

    const authAlgo = getHeaderValue(headers, 'paypal-auth-algo');
    const certUrl = getHeaderValue(headers, 'paypal-cert-url');
    const transmissionId = getHeaderValue(headers, 'paypal-transmission-id');
    const headerSig = getHeaderValue(headers, 'paypal-transmission-sig');
    const transmissionTime = getHeaderValue(headers, 'paypal-transmission-time');

    if (signature && headerSig && signature !== headerSig) {
      throw new WebhookVerificationError('Conflicting PayPal webhook signature values', 'paypal');
    }

    const transmissionSig = signature || headerSig;

    if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) {
      throw new WebhookVerificationError(
        'Missing required PayPal webhook verification headers (paypal-auth-algo, paypal-cert-url, paypal-transmission-id, paypal-transmission-sig, paypal-transmission-time)',
        'paypal'
      );
    }

    if (!isValidPaypalCertUrl(certUrl)) {
      throw new WebhookVerificationError('Invalid PayPal certificate URL (must be an HTTPS PayPal API host)', 'paypal');
    }

    let webhookEvent: PaypalWebhookEventBody;
    try {
      const parsed: unknown = JSON.parse(payload);
      if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        throw new Error('Payload must be a JSON object');
      }
      webhookEvent = parsed as PaypalWebhookEventBody;
    } catch (error: unknown) {
      throw new WebhookVerificationError('Invalid JSON webhook payload', 'paypal', error);
    }

    if (typeof webhookEvent.event_type !== 'string' || webhookEvent.event_type.trim().length === 0) {
      throw new WebhookVerificationError('Missing event_type in PayPal webhook payload', 'paypal');
    }

    try {
      const token = await this.getAccessToken();
      const response = await axios.post<PaypalVerifySignatureResponse>(
        `${this.baseUrl}/v1/notifications/verify-webhook-signature`,
        {
          auth_algo: authAlgo,
          cert_url: certUrl,
          transmission_id: transmissionId,
          transmission_sig: transmissionSig,
          transmission_time: transmissionTime,
          webhook_id: webhookId,
          webhook_event: webhookEvent,
        },
        {
          timeout: this.timeoutMs,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
        }
      );

      if (response.data?.verification_status !== 'SUCCESS') {
        throw new WebhookVerificationError('PayPal webhook signature verification failed', 'paypal', response.data);
      }

      return {
        provider: 'paypal',
        event: webhookEvent.event_type,
        data: webhookEvent,
        verified: true,
      };
    } catch (error: unknown) {
      if (error instanceof WebhookVerificationError) {
        throw error;
      }
      const { message, raw } = extractSafeAxiosError(error, 'PayPal webhook verification request failed');
      throw new WebhookVerificationError(message, 'paypal', raw);
    }
  }
}
