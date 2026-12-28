import Stripe from 'stripe';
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
import { validatePaymentId, validatePaymentOptions, validateRefundOptions, validateTimeoutMs } from '../../utils/validators';

function mapStripeStatus(status: string): PaymentStatus {
  switch (status) {
    case 'succeeded':
      return 'captured';
    case 'requires_capture':
      return 'authorized';
    case 'canceled':
      return 'failed';
    default:
      return 'created';
  }
}

export class StripeProvider extends BaseProvider {
  private stripe: Stripe;

  constructor(config: ProviderConfig, emitter: EventEmitter) {
    super(config, emitter);
    const secretKey = this.config.secretKey?.trim();
    if (!secretKey) {
      throw new InvalidConfigError('Stripe requires a secretKey', 'stripe');
    }
    validateTimeoutMs(this.config.timeoutMs, 'stripe');
    const stripeConfig: NonNullable<ConstructorParameters<typeof Stripe>[1]> = {};
    if (this.config.apiVersion) {
      stripeConfig.apiVersion = this.config.apiVersion as NonNullable<ConstructorParameters<typeof Stripe>[1]>['apiVersion'];
    }
    if (this.config.timeoutMs !== undefined) {
      stripeConfig.timeout = this.config.timeoutMs;
    }
    this.stripe = new Stripe(secretKey, stripeConfig);
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    validatePaymentOptions(options, 'stripe');

    try {
      const requestOptions: Stripe.RequestOptions | undefined = options.idempotencyKey
        ? { idempotencyKey: options.idempotencyKey }
        : undefined;

      const paymentIntent = await this.stripe.paymentIntents.create(
        {
          amount: options.amount,
          currency: options.currency.toLowerCase(),
          metadata: options.metadata ?? {},
          description: options.description,
        },
        requestOptions
      );

      const result: PaymentResult = {
        success: true,
        paymentId: paymentIntent.id,
        amount: options.amount,
        currency: options.currency.toUpperCase(),
        status: mapStripeStatus(paymentIntent.status),
        provider: 'stripe',
        raw: paymentIntent,
      };

      this.emitter.emit('payment.created', result);
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Stripe payment creation failed');
      this.emitter.emit('payment.failed', { provider: 'stripe', error: message, raw: error });
      throw new PaymentFailedError(message, 'stripe', error);
    }
  }

  async capturePayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'stripe');

    try {
      const paymentIntent = await this.stripe.paymentIntents.capture(paymentId);
      const result: PaymentResult = {
        success: paymentIntent.status === 'succeeded',
        paymentId: paymentIntent.id,
        amount: paymentIntent.amount,
        currency: paymentIntent.currency.toUpperCase(),
        status: paymentIntent.status === 'succeeded' ? 'captured' : 'failed',
        provider: 'stripe',
        raw: paymentIntent,
      };
      this.emitter.emit('payment.captured', result);
      return result;
    } catch (error: unknown) {
      const message = getErrorMessage(error, 'Stripe capture failed');
      this.emitter.emit('payment.failed', { provider: 'stripe', paymentId, error: message, raw: error });
      throw new PaymentFailedError(message, 'stripe', error);
    }
  }

  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    validateRefundOptions(options, 'stripe');

    try {
      const requestOptions: Stripe.RequestOptions | undefined = options.idempotencyKey
        ? { idempotencyKey: options.idempotencyKey }
        : undefined;

      const refund = await this.stripe.refunds.create(
        {
          payment_intent: options.paymentId,
          amount: options.amount,
          reason: options.reason as Stripe.RefundCreateParams.Reason | undefined,
        },
        requestOptions
      );

      const success = refund.status === 'succeeded' || refund.status === 'pending';
      const result: PaymentResult = {
        success,
        paymentId: options.paymentId,
        amount: refund.amount,
        currency: refund.currency.toUpperCase(),
        status: success ? 'refunded' : 'failed',
        provider: 'stripe',
        raw: refund,
      };
      this.emitter.emit('refund.created', result);
      return result;
    } catch (error: unknown) {
      throw new RefundError(getErrorMessage(error, 'Stripe refund failed'), 'stripe', error);
    }
  }

  async getPayment(paymentId: string): Promise<PaymentResult> {
    validatePaymentId(paymentId, 'stripe');

    try {
      const paymentIntent = await this.stripe.paymentIntents.retrieve(paymentId);
      const status = mapStripeStatus(paymentIntent.status);
      return {
        success: status !== 'failed',
        paymentId: paymentIntent.id,
        amount: paymentIntent.amount,
        currency: paymentIntent.currency.toUpperCase(),
        status,
        provider: 'stripe',
        raw: paymentIntent,
      };
    } catch (error: unknown) {
      throw new PaymentFailedError(getErrorMessage(error, 'Failed to fetch Stripe payment'), 'stripe', error);
    }
  }

  verifyWebhook(payload: string, signature: string): WebhookEvent {
    const webhookSecret = this.config.webhookSecret?.trim();
    if (!webhookSecret) {
      throw new InvalidConfigError('Webhook secret is required for Stripe', 'stripe');
    }
    if (typeof payload !== 'string' || typeof signature !== 'string' || !payload || !signature) {
      throw new WebhookVerificationError('Webhook payload and signature are required', 'stripe');
    }

    try {
      const event = this.stripe.webhooks.constructEvent(payload, signature, webhookSecret);

      return {
        provider: 'stripe',
        event: event.type,
        data: event.data.object,
        verified: true,
      };
    } catch (error: unknown) {
      throw new WebhookVerificationError(
        getErrorMessage(error, 'Stripe webhook verification failed'),
        'stripe',
        error
      );
    }
  }
}
