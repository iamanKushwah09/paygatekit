export class PayGateError extends Error {
  code: string;
  provider: string;
  raw?: unknown;

  constructor(message: string, code: string, provider: string, raw?: unknown) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.provider = provider;
    this.raw = raw;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export class PaymentFailedError extends PayGateError {
  constructor(message: string, provider: string, raw?: unknown) {
    super(message, 'PAYMENT_FAILED', provider, raw);
  }
}

export class InvalidConfigError extends PayGateError {
  constructor(message: string, provider: string) {
    super(message, 'INVALID_CONFIG', provider);
  }
}

export class ValidationError extends PayGateError {
  constructor(message: string, provider: string) {
    super(message, 'VALIDATION_ERROR', provider);
  }
}

export class WebhookVerificationError extends PayGateError {
  constructor(message: string, provider: string, raw?: unknown) {
    super(message, 'WEBHOOK_VERIFICATION_FAILED', provider, raw);
  }
}

export class RefundError extends PayGateError {
  constructor(message: string, provider: string, raw?: unknown) {
    super(message, 'REFUND_FAILED', provider, raw);
  }
}

export class ProviderNotFoundError extends PayGateError {
  constructor(provider: string) {
    super(`Provider '${provider}' is not supported or not found.`, 'PROVIDER_NOT_FOUND', provider);
  }
}

export class CircuitOpenError extends PayGateError {
  constructor(provider: string) {
    super(`Circuit breaker is open for provider '${provider}'. Failing fast to protect checkout.`, 'CIRCUIT_OPEN', provider);
  }
}

export function getErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error.trim().length > 0) {
    return error;
  }
  return fallback;
}
