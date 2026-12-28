export type ProviderName = 'stripe' | 'razorpay' | 'paypal';

export type PaymentStatus = 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';

export type PayGateEvent = 'payment.created' | 'payment.captured' | 'payment.failed' | 'refund.created';

export interface PaymentOptions {
  amount: number;
  currency: string;
  orderId?: string;
  customerId?: string;
  metadata?: Record<string, string>;
  description?: string;
  idempotencyKey?: string;
}

export interface PaymentResult {
  success: boolean;
  paymentId: string;
  orderId?: string;
  amount: number;
  currency: string;
  status: PaymentStatus;
  provider: ProviderName;
  raw?: unknown;
}

export interface RefundOptions {
  paymentId: string;
  amount?: number;
  currency?: string;
  reason?: string;
  idempotencyKey?: string;
}
