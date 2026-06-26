import Stripe from 'stripe';
import { BaseProvider } from '../../core/BaseProvider';
import { PaymentOptions, PaymentResult, RefundOptions, WebhookEvent } from '../../types';
import { InvalidConfigError, PaymentFailedError, RefundError, WebhookVerificationError } from '../../utils/errors';

export class StripeProvider extends BaseProvider {
  private stripe: Stripe;

  constructor(config: any, emitter: any) {
    super(config, emitter);
    if (!config.secretKey) {
      throw new InvalidConfigError('Stripe requires a secretKey', 'stripe');
    }
    this.stripe = new Stripe(config.secretKey, {
      apiVersion: '2023-10-16', // using a standard version
    });
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    try {
      const paymentIntent = await this.stripe.paymentIntents.create({
        amount: options.amount,
        currency: options.currency,
        metadata: options.metadata || {},
        description: options.description,
      });

      const result: PaymentResult = {
        success: true,
        paymentId: paymentIntent.id,
        amount: options.amount,
        currency: options.currency,
        status: 'created',
        provider: 'stripe',
        raw: paymentIntent,
      };
      
      this.emitter.emit('payment.created', result);
      return result;
    } catch (error: any) {
      throw new PaymentFailedError(error.message, 'stripe', error);
    }
  }

  async capturePayment(paymentId: string): Promise<PaymentResult> {
    try {
      const paymentIntent = await this.stripe.paymentIntents.capture(paymentId);
      const result: PaymentResult = {
        success: paymentIntent.status === 'succeeded',
        paymentId: paymentIntent.id,
        amount: paymentIntent.amount,
        currency: paymentIntent.currency,
        status: paymentIntent.status === 'succeeded' ? 'captured' : 'failed',
        provider: 'stripe',
        raw: paymentIntent,
      };
      this.emitter.emit('payment.captured', result);
      return result;
    } catch (error: any) {
      throw new PaymentFailedError(error.message, 'stripe', error);
    }
  }

  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    try {
      const refund = await this.stripe.refunds.create({
        payment_intent: options.paymentId,
        amount: options.amount,
        reason: (options.reason as Stripe.RefundCreateParams.Reason) || undefined,
      });

      const result: PaymentResult = {
        success: refund.status === 'succeeded' || refund.status === 'pending',
        paymentId: options.paymentId,
        amount: refund.amount,
        currency: refund.currency,
        status: 'refunded',
        provider: 'stripe',
        raw: refund,
      };
      this.emitter.emit('refund.created', result);
      return result;
    } catch (error: any) {
      throw new RefundError(error.message, 'stripe', error);
    }
  }

  async getPayment(paymentId: string): Promise<PaymentResult> {
    try {
      const paymentIntent = await this.stripe.paymentIntents.retrieve(paymentId);
      return {
        success: true,
        paymentId: paymentIntent.id,
        amount: paymentIntent.amount,
        currency: paymentIntent.currency,
        status: paymentIntent.status as any,
        provider: 'stripe',
        raw: paymentIntent,
      };
    } catch (error: any) {
      throw new PaymentFailedError(error.message, 'stripe', error);
    }
  }

  verifyWebhook(payload: string, signature: string): WebhookEvent {
    if (!this.config.webhookSecret) {
      throw new InvalidConfigError('Webhook secret is required for Stripe', 'stripe');
    }
    
    try {
      const event = this.stripe.webhooks.constructEvent(
        payload,
        signature,
        this.config.webhookSecret
      );
      
      return {
        provider: 'stripe',
        event: event.type,
        data: event.data.object,
        verified: true,
      };
    } catch (error: any) {
      throw new WebhookVerificationError(error.message, 'stripe', error);
    }
  }
}
