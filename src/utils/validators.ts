import { PaymentOptions, RefundOptions } from '../types';
import { ValidationError } from './errors';

const ISO_CURRENCY_REGEX = /^[A-Za-z]{3}$/;
const UNSAFE_ID_REGEX = /[\r\n\0]/;

export function validateTimeoutMs(timeoutMs: number | undefined, provider = 'paygatekit'): void {
  if (timeoutMs !== undefined && (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs <= 0)) {
    throw new ValidationError('timeoutMs must be a positive finite number', provider);
  }
}

export function validatePaymentOptions(options: PaymentOptions, provider = 'paygatekit'): void {
  if (!options || typeof options !== 'object') {
    throw new ValidationError('Payment options are required', provider);
  }
  if (typeof options.amount !== 'number' || !Number.isFinite(options.amount) || options.amount <= 0) {
    throw new ValidationError('Amount must be a positive finite number', provider);
  }
  if (!Number.isSafeInteger(options.amount)) {
    throw new ValidationError('Amount must be a safe integer in minor currency units (e.g. cents/paise)', provider);
  }
  if (!options.currency || typeof options.currency !== 'string' || !ISO_CURRENCY_REGEX.test(options.currency.trim())) {
    throw new ValidationError('Currency must be a valid 3-letter ISO currency code', provider);
  }
  if (options.idempotencyKey !== undefined && (typeof options.idempotencyKey !== 'string' || options.idempotencyKey.trim().length === 0)) {
    throw new ValidationError('idempotencyKey must be a non-empty string', provider);
  }
  if (options.metadata !== undefined) {
    if (typeof options.metadata !== 'object' || options.metadata === null || Array.isArray(options.metadata)) {
      throw new ValidationError('metadata must be a plain object with string values', provider);
    }
    for (const [key, value] of Object.entries(options.metadata)) {
      if (typeof key !== 'string' || typeof value !== 'string') {
        throw new ValidationError('metadata keys and values must be strings', provider);
      }
    }
  }
}

export function validateRefundOptions(options: RefundOptions, provider = 'paygatekit'): void {
  if (!options || typeof options !== 'object') {
    throw new ValidationError('Refund options are required', provider);
  }
  validatePaymentId(options.paymentId, provider);
  if (options.amount !== undefined) {
    if (typeof options.amount !== 'number' || !Number.isFinite(options.amount) || options.amount <= 0) {
      throw new ValidationError('Refund amount must be a positive finite number', provider);
    }
    if (!Number.isSafeInteger(options.amount)) {
      throw new ValidationError('Refund amount must be a safe integer in minor currency units', provider);
    }
  }
  if (
    options.currency !== undefined &&
    (typeof options.currency !== 'string' || !ISO_CURRENCY_REGEX.test(options.currency.trim()))
  ) {
    throw new ValidationError('Currency must be a valid 3-letter ISO currency code', provider);
  }
  if (options.idempotencyKey !== undefined && (typeof options.idempotencyKey !== 'string' || options.idempotencyKey.trim().length === 0)) {
    throw new ValidationError('idempotencyKey must be a non-empty string', provider);
  }
}

export function validatePaymentId(paymentId: string, provider = 'paygatekit'): void {
  if (
    !paymentId ||
    typeof paymentId !== 'string' ||
    paymentId.trim().length === 0 ||
    UNSAFE_ID_REGEX.test(paymentId)
  ) {
    throw new ValidationError('Payment ID is required and must not contain control characters', provider);
  }
}
