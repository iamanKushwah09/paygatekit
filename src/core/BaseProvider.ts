import { PaymentOptions, PaymentResult, ProviderConfig, RefundOptions, WebhookEvent } from '../types';
import { EventEmitter } from './EventEmitter';

export abstract class BaseProvider {
  protected config: ProviderConfig;
  protected emitter: EventEmitter;

  constructor(config: ProviderConfig, emitter: EventEmitter) {
    this.config = config;
    this.emitter = emitter;
  }

  abstract createPayment(options: PaymentOptions): Promise<PaymentResult>;
  abstract capturePayment(paymentId: string): Promise<PaymentResult>;
  abstract refundPayment(options: RefundOptions): Promise<PaymentResult>;
  abstract verifyWebhook(payload: string, signature: string): WebhookEvent;
  abstract getPayment(paymentId: string): Promise<PaymentResult>;
}
