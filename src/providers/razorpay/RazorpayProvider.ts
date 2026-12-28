import crypto from 'crypto';
import Razorpay from 'razorpay';
import { BaseProvider } from '../../core/BaseProvider';
import { EventEmitter } from '../../core/EventEmitter';
import {
  PaymentOptions,
  PaymentResult,
  PaymentStatus,
  ProviderConfig,
  RefundOptions,
  WebhookEvent,
} from '../../types';
import {
  getErrorMessage,
  InvalidConfigError,
  PaymentFailedError,
  RefundError,
  WebhookVerificationError,
} from '../../utils/errors';
import { verifyHmacSha256 } from '../../utils/crypto';
import { validatePaymentId, validatePaymentOptions, validateRefundOptions } from '../../utils/validators';

interface RazorpayOrderResponse {
  id: string;
  amount: number;
  currency: string;
  status?: string;
}

interface RazorpayPaymentResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

interface RazorpayRefundResponse {
  id: string;
  amount: number;
  currency: string;
  status: string;
}

interface RazorpayClient {
  orders: {
    create(params: Record<string, unknown>): Promise<RazorpayOrderResponse>;
  };
  payments: {
    fetch(paymentId: string): Promise<RazorpayPaymentResponse>;
    capture(paymentId: string, amount: number, currency: string): Promise<RazorpayPaymentResponse>;
    refund(paymentId: string, params: Record<string, unknown>): Promise<RazorpayRefundResponse>;
  };
}

interface RazorpayWebhookPayload {
  event?: string;
  payload?: unknown;
}

function mapRazorpayStatus(status: string): PaymentStatus {
  switch (status) {
    case 'authorized':
      return 'authorized';
    case 'captured':
      return 'captured';
    case 'refunded':
      return 'refunded';
    case 'failed':
      return 'failed';
    default:
      return 'created';
  }
}

const MAX_RAZORPAY_RECEIPT_LENGTH = 40;

function normalizeReceipt(rawReceipt: string): string {
  if (rawReceipt.length <= MAX_RAZORPAY_RECEIPT_LENGTH) {
    return rawReceipt;
  }
  return `rcpt_${crypto.createHash('sha256').update(rawReceipt).digest('hex').slice(0, 32)}`;
}

export class RazorpayProvider extends BaseProvider {
  private razorpay: RazorpayClient;

  constructor(config: ProviderConfig, emitter: EventEmitter) {
    super(config, emitter);
    const apiKey = this.config.apiKey?.trim();
    const secretKey = this.config.secretKey?.trim();
    if (!apiKey || !secretKey) {
      throw new InvalidConfigError('Razorpay requires apiKey and secretKey', 'razorpay');
    }
    this.razorpay = new Razorpay({
      key_id: apiKey,
      key_secret: secretKey,
    }) as unknown as RazorpayClient;
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    validatePaymentOptions(options, 'razorpay');

    try {
      const notes: Record<string, string> = { ...(options.metadata ?? {}) };
      if (options.idempotencyKey) {
        notes.idempotencyKey = options.idempotencyKey;
      }

      const receiptSource = options.orderId ?? options.idempotencyKey ?? `receipt_${Date.now()}`;
      const order = await this.razorpay.orders.create({
        amount: options.amount,
        currency: options.currency.toUpperCase(),
        receipt: normalizeReceipt(receiptSource),
        notes,
      });

      const result: PaymentResult = {
        success: true,
        paymentId: order.id,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency.toUpperCase(),
        status: 'created',
        provider: 'razorpay',
        raw: order,
      };

      this.emitter.emit('payment.created', result);
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Razorpay order creation failed');
      this.emitter.emit('payment.failed', { provider: 'razorpay', error: message, raw: error });
      throw new PaymentFailedError(message, 'razorpay', error);
    }
  }

  async capturePayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'razorpay');

    try {
      const payment = await this.razorpay.payments.fetch(paymentId);
      if (payment.status === 'captured') {
        return {
          success: true,
          paymentId: payment.id,
          amount: payment.amount,
          currency: payment.currency.toUpperCase(),
          status: 'captured',
          provider: 'razorpay',
          raw: payment,
        };
      }

      if (payment.status === 'failed' || payment.status === 'refunded') {
        return {
          success: false,
          paymentId: payment.id,
          amount: payment.amount,
          currency: payment.currency.toUpperCase(),
          status: mapRazorpayStatus(payment.status),
          provider: 'razorpay',
          raw: payment,
        };
      }

      const capture = await this.razorpay.payments.capture(paymentId, payment.amount, payment.currency);
      const result: PaymentResult = {
        success: capture.status === 'captured',
        paymentId: capture.id,
        amount: capture.amount,
        currency: capture.currency.toUpperCase(),
        status: capture.status === 'captured' ? 'captured' : 'failed',
        provider: 'razorpay',
        raw: capture,
      };
      this.emitter.emit('payment.captured', result);
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Razorpay capture failed');
      this.emitter.emit('payment.failed', { provider: 'razorpay', paymentId, error: message, raw: error });
      throw new PaymentFailedError(message, 'razorpay', error);
    }
  }

  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    validateRefundOptions(options, 'razorpay');

    try {
      const refundData: Record<string, unknown> = {};
      if (options.amount !== undefined) {
        refundData.amount = options.amount;
      }
      if (options.reason) {
        refundData.notes = { reason: options.reason };
      }

      const refund = await this.razorpay.payments.refund(options.paymentId, refundData);

      const success = refund.status === 'processed' || refund.status === 'pending';
      const result: PaymentResult = {
        success,
        paymentId: options.paymentId,
        amount: refund.amount,
        currency: refund.currency.toUpperCase(),
        status: success ? 'refunded' : 'failed',
        provider: 'razorpay',
        raw: refund,
      };
      this.emitter.emit('refund.created', result);
      return result;
    } catch (error: unknown) {
      throw new RefundError(getErrorMessage(error, 'Razorpay refund failed'), 'razorpay', error);
    }
  }

  async getPayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'razorpay');

    try {
      const payment = await this.razorpay.payments.fetch(paymentId);
      const status = mapRazorpayStatus(payment.status);
      return {
        success: status !== 'failed',
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency.toUpperCase(),
        status,
        provider: 'razorpay',
        raw: payment,
      };
    } catch (error: unknown) {
      throw new PaymentFailedError(getErrorMessage(error, 'Failed to fetch Razorpay payment'), 'razorpay', error);
    }
  }

  verifyWebhook(payload: string, signature: string): WebhookEvent {
    const webhookSecret = this.config.webhookSecret?.trim();
    if (!webhookSecret) {
      throw new InvalidConfigError('Webhook secret is required for Razorpay', 'razorpay');
    }
    if (typeof payload !== 'string' || typeof signature !== 'string' || !payload || !signature) {
      throw new WebhookVerificationError('Webhook payload and signature are required', 'razorpay');
    }

    try {
      const isValid = verifyHmacSha256(payload, signature, webhookSecret);

      if (!isValid) {
        throw new Error('Invalid signature');
      }

      const parsedRaw: unknown = JSON.parse(payload);
      if (typeof parsedRaw !== 'object' || parsedRaw === null || Array.isArray(parsedRaw)) {
        throw new Error('Invalid webhook payload structure');
      }
      const parsedData = parsedRaw as RazorpayWebhookPayload;
      if (typeof parsedData.event !== 'string' || parsedData.event.trim().length === 0) {
        throw new Error('Missing webhook event name');
      }

      return {
        provider: 'razorpay',
        event: parsedData.event,
        data: parsedData.payload,
        verified: true,
      };
    } catch (error: unknown) {
      throw new WebhookVerificationError(
        getErrorMessage(error, 'Razorpay webhook verification failed'),
        'razorpay',
        error
      );
    }
  }
}
