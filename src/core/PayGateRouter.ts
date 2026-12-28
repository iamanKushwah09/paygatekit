import {
  PaymentOptions,
  PaymentResult,
  ProviderName,
  RefundOptions,
  WebhookHandleResult,
  WebhookHeaders,
} from '../types';
import { PayGateKit } from './PayGateKit';
import { CircuitOpenError, InvalidConfigError, ProviderNotFoundError } from '../utils/errors';
import { isTransientError } from '../utils/retry';

export interface PayGateRouterConfig {
  /** Configured PayGateKit instances keyed by provider name. */
  providers: Partial<Record<ProviderName, PayGateKit>>;
  /** Currency-to-provider routing map (e.g. `{ INR: 'razorpay', USD: 'stripe' }`). */
  currencyRoutes?: Record<string, ProviderName>;
  /** Default provider when no currency route matches. */
  defaultProvider?: ProviderName;
  /** Optional failover order when the primary provider is unavailable (circuit open or transient failure). */
  fallbackOrder?: ProviderName[];
}

/**
 * Multi-provider payment router supporting currency-based routing and safe failover.
 * Failover only triggers on circuit-open or transient network/5xx errors — never on
 * validation errors or card declines, preventing accidental double charges.
 */
export class PayGateRouter {
  private readonly providers: Map<ProviderName, PayGateKit> = new Map();
  private readonly currencyRoutes: Map<string, ProviderName> = new Map();
  private readonly defaultProvider: ProviderName;
  private readonly fallbackOrder: ProviderName[];

  constructor(config: PayGateRouterConfig) {
    const entries = Object.entries(config?.providers ?? {}) as [ProviderName, PayGateKit | undefined][];
    for (const [name, instance] of entries) {
      if (instance) {
        this.providers.set(name, instance);
      }
    }

    if (this.providers.size === 0) {
      throw new InvalidConfigError('PayGateRouter requires at least one configured provider', 'router');
    }

    if (config.currencyRoutes) {
      for (const [currency, provider] of Object.entries(config.currencyRoutes)) {
        if (!this.providers.has(provider)) {
          throw new ProviderNotFoundError(provider);
        }
        this.currencyRoutes.set(currency.toUpperCase(), provider);
      }
    }

    const firstConfigured = this.providers.keys().next().value as ProviderName;
    this.defaultProvider = config.defaultProvider ?? firstConfigured;
    if (!this.providers.has(this.defaultProvider)) {
      throw new ProviderNotFoundError(this.defaultProvider);
    }

    this.fallbackOrder = (config.fallbackOrder ?? []).filter((name) => this.providers.has(name));
  }

  getProvider(provider: ProviderName): PayGateKit {
    const instance = this.providers.get(provider);
    if (!instance) {
      throw new ProviderNotFoundError(provider);
    }
    return instance;
  }

  resolveProviderName(currency: string): ProviderName {
    return this.currencyRoutes.get(currency.toUpperCase()) ?? this.defaultProvider;
  }

  async createPayment(options: PaymentOptions): Promise<PaymentResult> {
    const primary = this.resolveProviderName(options.currency);
    const candidates = [primary, ...this.fallbackOrder.filter((name) => name !== primary)];

    let lastError: unknown;
    for (let i = 0; i < candidates.length; i += 1) {
      const providerName = candidates[i];
      const instance = this.getProvider(providerName);
      try {
        return await instance.createPayment(options);
      } catch (error) {
        lastError = error;
        const canFailover =
          i < candidates.length - 1 && (error instanceof CircuitOpenError || isTransientError(error));
        if (!canFailover) {
          throw error;
        }
      }
    }

    throw lastError;
  }

  async capturePayment(provider: ProviderName, paymentId: string): Promise<PaymentResult> {
    return this.getProvider(provider).capturePayment(paymentId);
  }

  async refundPayment(provider: ProviderName, options: RefundOptions): Promise<PaymentResult> {
    return this.getProvider(provider).refundPayment(options);
  }

  async getPayment(provider: ProviderName, paymentId: string): Promise<PaymentResult> {
    return this.getProvider(provider).getPayment(paymentId);
  }

  async handleWebhook(
    provider: ProviderName,
    payload: string,
    signature: string,
    headers?: WebhookHeaders
  ): Promise<WebhookHandleResult> {
    return this.getProvider(provider).handleWebhook(payload, signature, headers);
  }
}
