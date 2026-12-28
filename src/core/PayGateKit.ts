import crypto from 'crypto';
import {
  Logger,
  PayGateEvent,
  PaymentOptions,
  PaymentResult,
  ProviderConfig,
  ProviderName,
  RefundOptions,
  RequestTelemetry,
  WebhookEvent,
  WebhookHandler,
  WebhookHandleResult,
  WebhookHeaders,
} from '../types';
import { BaseProvider } from './BaseProvider';
import { EventEmitter, EventCallback } from './EventEmitter';
import { StripeProvider } from '../providers/stripe/StripeProvider';
import { RazorpayProvider } from '../providers/razorpay/RazorpayProvider';
import { PaypalProvider } from '../providers/paypal/PaypalProvider';
import {
  CircuitOpenError,
  InvalidConfigError,
  PayGateError,
  ProviderNotFoundError,
  ValidationError,
} from '../utils/errors';
import { CircuitBreaker, CircuitState } from '../utils/circuitBreaker';
import { RetryConfig, withRetry } from '../utils/retry';
import { IdempotencyStore } from '../utils/idempotency';

export class PayGateKit {
  private readonly providerName: ProviderName;
  private readonly providerInstance: BaseProvider;
  private readonly emitter: EventEmitter;
  private readonly sandbox: boolean;
  private readonly retryConfig?: RetryConfig;
  private readonly circuitBreaker?: CircuitBreaker;
  private readonly webhookIdempotencyStore?: IdempotencyStore;
  private readonly onRequest?: (telemetry: RequestTelemetry) => void;
  private readonly logger?: Logger;
  private readonly webhookHandlers: Map<string, WebhookHandler[]> = new Map();

  /**
   * Initialize a new PayGateKit instance
   * @param provider The payment provider to use ("stripe", "razorpay", or "paypal")
   * @param config Configuration for the selected provider
   */
  constructor(provider: ProviderName, config: ProviderConfig) {
    this.providerName = provider;
    this.sandbox = Boolean(config?.sandbox);
    this.retryConfig = config?.retry;
    this.circuitBreaker = config?.circuitBreaker ? new CircuitBreaker(config.circuitBreaker) : undefined;
    this.webhookIdempotencyStore = config?.webhookIdempotencyStore;
    this.onRequest = config?.onRequest;
    this.logger = config?.logger;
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
   */
  static create(provider: ProviderName, config: ProviderConfig): PayGateKit {
    return new PayGateKit(provider, config);
  }

  getProviderName(): ProviderName {
    return this.providerName;
  }

  isSandbox(): boolean {
    return this.sandbox;
  }

  getCircuitState(): CircuitState {
    return this.circuitBreaker?.getState() ?? 'closed';
  }

  resetCircuit(): void {
    this.circuitBreaker?.reset();
  }

  /**
   * Create a new payment/order.
   * Only retries on transient errors when `options.idempotencyKey` is provided.
   */
  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    return this.executeWithResilience(
      'createPayment',
      () => this.providerInstance.createPayment(options),
      Boolean(options?.idempotencyKey)
    );
  }

  /**
   * Capture an authorized payment.
   */
  async capturePayment(paymentId: string): Promise<PaymentResult> {
    return this.executeWithResilience('capturePayment', () => this.providerInstance.capturePayment(paymentId), false);
  }

  /**
   * Refund a payment.
   * Only retries on transient errors when `options.idempotencyKey` is provided.
   */
  async refundPayment(options: RefundOptions): Promise<PaymentResult> {
    return this.executeWithResilience(
      'refundPayment',
      () => this.providerInstance.refundPayment(options),
      Boolean(options?.idempotencyKey)
    );
  }

  /**
   * Get payment details by ID.
   * Safe to retry on transient errors (read-only/idempotent).
   */
  async getPayment(paymentId: string): Promise<PaymentResult> {
    return this.executeWithResilience('getPayment', () => this.providerInstance.getPayment(paymentId), true);
  }

  /**
   * Synchronously verify an incoming webhook from the payment provider.
   * Supported for Stripe and Razorpay. For PayPal, use `verifyWebhookAsync` or `handleWebhook`.
   */
  verifyWebhook(payload: string, signature: string): WebhookEvent {
    return this.providerInstance.verifyWebhook(payload, signature);
  }

  /**
   * Asynchronously verify an incoming webhook from the payment provider.
   * Required for PayPal (which verifies signatures via PayPal's REST API).
   */
  async verifyWebhookAsync(
    payload: string,
    signature: string,
    headers?: WebhookHeaders
  ): Promise<WebhookEvent> {
    return this.executeWithResilience(
      'verifyWebhookAsync',
      () => this.providerInstance.verifyWebhookAsync(payload, signature, headers),
      true
    );
  }

  /**
   * Register a typed handler for a specific webhook event name (or '*' for all verified events).
   */
  onWebhook(eventName: string, handler: WebhookHandler): void {
    const list = this.webhookHandlers.get(eventName) ?? [];
    list.push(handler);
    this.webhookHandlers.set(eventName, list);
  }

  /**
   * Remove a previously registered webhook handler.
   */
  offWebhook(eventName: string, handler: WebhookHandler): void {
    const list = this.webhookHandlers.get(eventName);
    if (!list) {
      return;
    }
    const filtered = list.filter((fn) => fn !== handler);
    if (filtered.length === 0) {
      this.webhookHandlers.delete(eventName);
    } else {
      this.webhookHandlers.set(eventName, filtered);
    }
  }

  /**
   * Verifies an incoming webhook (automatically using async verification for PayPal),
   * deduplicates replays if `webhookIdempotencyStore` is configured, and dispatches
   * to matching `onWebhook` handlers.
   */
  async handleWebhook(
    payload: string,
    signature: string,
    headers?: WebhookHeaders
  ): Promise<WebhookHandleResult> {
    const event =
      this.providerName === 'paypal'
        ? await this.verifyWebhookAsync(payload, signature, headers)
        : this.verifyWebhook(payload, signature);

    if (this.webhookIdempotencyStore) {
      const dedupeKey = crypto
        .createHash('sha256')
        .update(`${this.providerName}:${event.event}:${payload}`)
        .digest('hex');

      const seen = await this.webhookIdempotencyStore.has(dedupeKey);
      if (seen) {
        this.logger?.info?.('Duplicate webhook ignored', { provider: this.providerName, event: event.event });
        return { event, duplicate: true, handlersInvoked: 0 };
      }

      await this.webhookIdempotencyStore.set(dedupeKey);
    }

    const specific = this.webhookHandlers.get(event.event) ?? [];
    const wildcard = this.webhookHandlers.get('*') ?? [];
    const handlers = [...specific, ...wildcard];

    for (const handler of handlers) {
      await handler(event);
    }

    return { event, duplicate: false, handlersInvoked: handlers.length };
  }

  /**
   * Register an event listener for payment lifecycle events
   */
  on(event: PayGateEvent, handler: EventCallback): void {
    this.emitter.on(event, handler);
  }

  /**
   * Remove a previously registered event listener
   */
  off(event: PayGateEvent, handler: EventCallback): void {
    this.emitter.off(event, handler);
  }

  private async executeWithResilience<T>(
    operation: RequestTelemetry['operation'],
    fn: () => Promise<T>,
    allowRetry: boolean
  ): Promise<T> {
    if (this.circuitBreaker && !this.circuitBreaker.canExecute()) {
      const err = new CircuitOpenError(this.providerName);
      this.emitTelemetry({
        provider: this.providerName,
        operation,
        durationMs: 0,
        success: false,
        attempts: 0,
        errorCode: err.code,
      });
      throw err;
    }

    const start = Date.now();
    try {
      const effectiveRetry = allowRetry ? this.retryConfig : undefined;
      const { value, attempts } = await withRetry(fn, effectiveRetry);
      this.circuitBreaker?.recordSuccess();
      this.emitTelemetry({
        provider: this.providerName,
        operation,
        durationMs: Date.now() - start,
        success: true,
        attempts,
      });
      return value;
    } catch (error) {
      // Do not trip the circuit breaker on caller input/configuration errors.
      const isClientError = error instanceof ValidationError || error instanceof InvalidConfigError;
      if (!isClientError) {
        this.circuitBreaker?.recordFailure();
      }
      const errorCode = error instanceof PayGateError ? error.code : undefined;
      this.emitTelemetry({
        provider: this.providerName,
        operation,
        durationMs: Date.now() - start,
        success: false,
        attempts: 1,
        errorCode,
      });
      throw error;
    }
  }

  private emitTelemetry(telemetry: RequestTelemetry): void {
    try {
      this.onRequest?.(telemetry);
      if (telemetry.success) {
        this.logger?.debug?.('paygatekit.request.completed', { ...telemetry });
      } else {
        this.logger?.warn?.('paygatekit.request.failed', { ...telemetry });
      }
    } catch {
      // Telemetry/logging failures must never disrupt payment execution.
    }
  }
}
