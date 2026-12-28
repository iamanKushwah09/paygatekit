import { PaymentOptions, PaymentResult, ProviderConfig, RefundOptions, WebhookEvent, WebhookHeaders } from '../types';
import { EventEmitter } from './EventEmitter';

export abstract class BaseProvider {
  protected readonly config: Readonly<ProviderConfig>;
  protected readonly emitter: EventEmitter;

  constructor(config: ProviderConfig, emitter: EventEmitter) {
    // Freeze a shallow copy so external mutation of the caller's config object
    // cannot tamper with live keys, webhook secrets, or sandbox flags.
    this.config = Object.freeze({ ...(config ?? {}) });
    this.emitter = emitter;
  }

  abstract createPayment(options: PaymentOptions): Promise<PaymentResult>;
  abstract capturePayment(paymentId: string): Promise<PaymentResult>;
  abstract refundPayment(options: RefundOptions): Promise<PaymentResult>;
  abstract verifyWebhook(payload: string, signature: string): WebhookEvent;
  abstract getPayment(paymentId: string): Promise<PaymentResult>;

  async verifyWebhookAsync(
    payload: string,
    signature: string,
    _headers?: WebhookHeaders
  ): Promise<WebhookEvent> {
    return this.verifyWebhook(payload, signature);
  }
}
