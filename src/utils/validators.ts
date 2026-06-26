import { PaymentOptions, RefundOptions } from '../types';

export function validatePaymentOptions(options: PaymentOptions): void {
  if (!options) throw new Error('Payment options are required');
  if (typeof options.amount !== 'number' || options.amount <= 0) {
    throw new Error('Amount must be a positive number');
  }
  if (!options.currency || typeof options.currency !== 'string') {
    throw new Error('Currency is required and must be a string');
  }
}

export function validateRefundOptions(options: RefundOptions): void {
  if (!options) throw new Error('Refund options are required');
  if (!options.paymentId) {
    throw new Error('Payment ID is required for refund');
  }
  if (options.amount !== undefined && (typeof options.amount !== 'number' || options.amount <= 0)) {
    throw new Error('Refund amount must be a positive number');
  }
}
