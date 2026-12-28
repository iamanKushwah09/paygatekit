import { RetryConfig } from '../utils/retry';
import { CircuitBreakerConfig } from '../utils/circuitBreaker';
import { IdempotencyStore } from '../utils/idempotency';

export * from './payment.types';
export * from './webhook.types';

export interface RequestTelemetry {
  provider: string;
  operation: 'createPayment' | 'capturePayment' | 'refundPayment' | 'getPayment' | 'verifyWebhookAsync';
  durationMs: number;
  success: boolean;
  attempts: number;
  errorCode?: string;
}

export interface Logger {
  debug?(message: string, meta?: Record<string, unknown>): void;
  info?(message: string, meta?: Record<string, unknown>): void;
  warn?(message: string, meta?: Record<string, unknown>): void;
  error?(message: string, meta?: Record<string, unknown>): void;
}

export interface ProviderConfig {
  apiKey?: string;
  secretKey?: string;
  webhookSecret?: string;
  sandbox?: boolean;
  timeoutMs?: number;
  apiVersion?: string;
  /** Optional retry policy with exponential backoff & jitter. */
  retry?: RetryConfig;
  /** Optional circuit breaker to fail fast during provider outages. */
  circuitBreaker?: CircuitBreakerConfig;
  /** Optional webhook deduplication store (use Redis-backed store in multi-instance prod). */
  webhookIdempotencyStore?: IdempotencyStore;
  /** Optional telemetry callback invoked after every provider operation (no secrets included). */
  onRequest?: (telemetry: RequestTelemetry) => void;
  /** Optional structured logger (compatible with Winston, Pino, console, etc.). */
  logger?: Logger;
}
