export interface RetryConfig {
  /** Maximum number of retry attempts after the initial call. Default: 0 (opt-in) */
  maxRetries?: number;
  /** Initial backoff delay in milliseconds. Default: 250 */
  initialDelayMs?: number;
  /** Maximum backoff delay in milliseconds. Default: 5000 */
  maxDelayMs?: number;
  /** Apply randomized full jitter to prevent synchronized retries. Default: true */
  jitter?: boolean;
  /** Custom predicate to decide if an error is retryable. */
  shouldRetry?: (error: unknown) => boolean;
}

const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ETIMEDOUT',
  'ECONNABORTED',
  'EAI_AGAIN',
  'ENOTFOUND',
  'EPIPE',
]);

function extractStatusCode(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const obj = error as Record<string, unknown>;
  if (typeof obj.statusCode === 'number') {
    return obj.statusCode;
  }
  if (typeof obj.status === 'number') {
    return obj.status;
  }
  if (typeof obj.response === 'object' && obj.response !== null) {
    const resp = obj.response as Record<string, unknown>;
    if (typeof resp.status === 'number') {
      return resp.status;
    }
  }
  if (typeof obj.raw === 'object' && obj.raw !== null) {
    const raw = obj.raw as Record<string, unknown>;
    if (typeof raw.statusCode === 'number') {
      return raw.statusCode;
    }
    if (typeof raw.status === 'number') {
      return raw.status;
    }
  }
  return undefined;
}

function extractRetryAfterMs(error: unknown): number | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const response = (error as { response?: { headers?: Record<string, unknown> } }).response;
  const header = response?.headers?.['retry-after'] ?? response?.headers?.['Retry-After'];
  if (typeof header === 'string' || typeof header === 'number') {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds > 0) {
      return Math.round(seconds * 1000);
    }
  }
  return undefined;
}

export function isTransientError(error: unknown): boolean {
  const status = extractStatusCode(error);
  if (status !== undefined) {
    return status === 408 || status === 429 || (status >= 500 && status <= 504);
  }
  if (typeof error === 'object' && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && TRANSIENT_NETWORK_CODES.has(code)) {
      return true;
    }
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface RetryResult<T> {
  value: T;
  attempts: number;
}

/**
 * Executes an async operation with exponential backoff, optional jitter,
 * and Retry-After header awareness.
 */
export async function withRetry<T>(
  operation: () => Promise<T>,
  config?: RetryConfig
): Promise<RetryResult<T>> {
  const maxRetries = Math.max(0, Math.floor(config?.maxRetries ?? 0));
  const initialDelayMs = config?.initialDelayMs ?? 250;
  const maxDelayMs = config?.maxDelayMs ?? 5000;
  const useJitter = config?.jitter ?? true;
  const shouldRetry = config?.shouldRetry ?? isTransientError;

  let attempt = 0;

  while (attempt <= maxRetries) {
    attempt += 1;
    try {
      const value = await operation();
      return { value, attempts: attempt };
    } catch (error) {
      if (attempt > maxRetries || !shouldRetry(error)) {
        throw error;
      }

      const retryAfter = extractRetryAfterMs(error);
      const exponential = Math.min(maxDelayMs, initialDelayMs * Math.pow(2, attempt - 1));
      const delay = retryAfter !== undefined ? Math.min(maxDelayMs, retryAfter) : useJitter ? Math.floor(Math.random() * exponential) : exponential;

      if (delay > 0) {
        await sleep(delay);
      }
    }
  }

  throw new Error('Retry loop exited unexpectedly');
}
