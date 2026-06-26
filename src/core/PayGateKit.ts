import { PaymentOptions, PaymentResult, ProviderConfig, RefundOptions, WebhookEvent } from '../types';
import { BaseProvider } from './BaseProvider';
import { EventEmitter, EventCallback } from './EventEmitter';
import { StripeProvider } from '../providers/stripe/StripeProvider';
import { RazorpayProvider } from '../providers/razorpay/RazorpayProvider';
import { PaypalProvider } from '../providers/paypal/PaypalProvider';
import { ProviderNotFoundError } from '../utils/errors';

export class PayGateKit {
  private providerInstance: BaseProvider;
  private emitter: EventEmitter;

  /**
   * Initialize a new PayGateKit instance
   * @param provider The payment provider to use ("stripe", "razorpay", or "paypal")
   * @param config Configuration for the selected provider
   */
  constructor(provider: 'stripe' | 'razorpay' | 'paypal', config: ProviderConfig) {
    this.emitter = new EventEmitter();
    
    switch (provider) {
      case 'stripe':
        this.providerInstance = new StripeProvider(config, this.emitter);
        break;
      case 'razorpay':
        this.providerInstance = new RazorpayProvider(config, this.emitter);
        break;
      case 'paypal':
        this.providerInstance = new PaypalProvider(config, this.emitter);
        break;
      default:
        throw new ProviderNotFoundError(provider);
    }
  }

  /**
   * Static factory method to create a PayGateKit instance
   * @param provider The payment provider
   * @param config The provider configuration
   * @returns A new PayGateKit instance
   */
  static create(provider: 'stripe' | 'razorpay' | 'paypal', config: ProviderConfig): PayGateKit {
    return new PayGateKit(provider, config);
  }

  /**
   * Create a new payment/order
   * @param options Payment creation options
   * @returns The created payment result
   */
  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    return this.providerInstance.createPayment(options);
  }

  /**
   * Capture an authorized payment
   * @param paymentId The ID of the payment to capture
   * @returns The captured payment result
   */
  async capturePayment(paymentId: string): Promise<PaymentResult> {
    return this.providerInstance.capturePayment(paymentId);
  }

  /**
   * Refund a payment
   * @param options Refund options
   * @returns The refund result
   */
  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    return this.providerInstance.refundPayment(options);
  }

  /**
   * Get payment details by ID
   * @param paymentId The ID of the payment
   * @returns The payment details
   */
  async getPayment(paymentId: string): Promise<PaymentResult> {
    return this.providerInstance.getPayment(paymentId);
  }

  /**
   * Verify an incoming webhook from the payment provider
   * @param payload The raw request body
   * @param signature The signature from the headers
   * @returns The verified webhook event
   */
  verifyWebhook(payload: string, signature: string): WebhookEvent {
    return this.providerInstance.verifyWebhook(payload, signature);
  }

  /**
   * Register an event listener for payment lifecycle events
   * @param event The event to listen for
   * @param handler The callback function
   */
  on(event: 'payment.created' | 'payment.captured' | 'payment.failed' | 'refund.created', handler: EventCallback): void {
    this.emitter.on(event, handler);
  }
}
