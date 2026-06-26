import Razorpay from 'razorpay';
import { BaseProvider } from '../../core/BaseProvider';
import { PaymentOptions, PaymentResult, RefundOptions, WebhookEvent } from '../../types';
import { InvalidConfigError, PaymentFailedError, RefundError, WebhookVerificationError } from '../../utils/errors';
import { verifyHmacSha256 } from '../../utils/crypto';

export class RazorpayProvider extends BaseProvider {
  private razorpay: any;

  constructor(config: any, emitter: any) {
    super(config, emitter);
    if (!config.apiKey || !config.secretKey) {
      throw new InvalidConfigError('Razorpay requires apiKey and secretKey', 'razorpay');
    }
    this.razorpay = new Razorpay({
      key_id: config.apiKey,
      key_secret: config.secretKey,
    });
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    try {
      const order = await this.razorpay.orders.create({
        amount: options.amount,
        currency: options.currency,
        receipt: options.orderId || `receipt_${Date.now()}`,
        notes: options.metadata || {},
      });

      const result: PaymentResult = {
        success: true,
        paymentId: order.id,
        orderId: order.id,
        amount: order.amount,
        currency: order.currency,
        status: 'created',
        provider: 'razorpay',
        raw: order,
      };
      
      this.emitter.emit('payment.created', result);
      return result;
    } catch (error: any) {
      throw new PaymentFailedError(error.message || 'Razorpay order creation failed', 'razorpay', error);
    }
  }

  async capturePayment(paymentId: string): Promise<PaymentResult> {
    // Razorpay payments are usually captured from frontend or automatically
    // but if manual capture is needed, you need the amount.
    // In many cases, we fetch the payment first.
    try {
      const payment = await this.razorpay.payments.fetch(paymentId);
      if (payment.status === 'captured') {
        return {
          success: true,
          paymentId: payment.id,
          amount: payment.amount,
          currency: payment.currency,
          status: 'captured',
          provider: 'razorpay',
          raw: payment,
        };
      }
      
      const capture = await this.razorpay.payments.capture(paymentId, payment.amount, payment.currency);
      const result: PaymentResult = {
        success: capture.status === 'captured',
        paymentId: capture.id,
        amount: capture.amount,
        currency: capture.currency,
        status: capture.status === 'captured' ? 'captured' : 'failed',
        provider: 'razorpay',
        raw: capture,
      };
      this.emitter.emit('payment.captured', result);
      return result;
    } catch (error: any) {
      throw new PaymentFailedError(error.message || 'Razorpay capture failed', 'razorpay', error);
    }
  }

  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    try {
      const refundData: any = {};
      if (options.amount) refundData.amount = options.amount;
      if (options.reason) refundData.notes = { reason: options.reason };

      const refund = await this.razorpay.payments.refund(options.paymentId, refundData);
      
      const result: PaymentResult = {
        success: refund.status === 'processed',
        paymentId: options.paymentId,
        amount: refund.amount,
        currency: refund.currency,
        status: 'refunded',
        provider: 'razorpay',
        raw: refund,
      };
      this.emitter.emit('refund.created', result);
      return result;
    } catch (error: any) {
      throw new RefundError(error.message || 'Razorpay refund failed', 'razorpay', error);
    }
  }

  async getPayment(paymentId: string): Promise<PaymentResult> {
    try {
      const payment = await this.razorpay.payments.fetch(paymentId);
      return {
        success: true,
        paymentId: payment.id,
        amount: payment.amount,
        currency: payment.currency,
        status: payment.status,
        provider: 'razorpay',
        raw: payment,
      };
    } catch (error: any) {
      throw new PaymentFailedError(error.message || 'Failed to fetch Razorpay payment', 'razorpay', error);
    }
  }

  verifyWebhook(payload: string, signature: string): WebhookEvent {
    if (!this.config.webhookSecret) {
      throw new InvalidConfigError('Webhook secret is required for Razorpay', 'razorpay');
    }
    
    try {
      const isValid = verifyHmacSha256(payload, signature, this.config.webhookSecret);
      
      if (!isValid) {
        throw new Error('Invalid signature');
      }

      const parsedData = JSON.parse(payload);
      
      return {
        provider: 'razorpay',
        event: parsedData.event,
        data: parsedData.payload,
        verified: true,
      };
    } catch (error: any) {
      throw new WebhookVerificationError(error.message, 'razorpay', error);
    }
  }
}
