export interface PaymentOptions {
  amount: number;
  currency: string;
  orderId?: string;
  customerId?: string;
  metadata?: Record<string, string>;
  description?: string;
}

export interface PaymentResult {
  success: boolean;
  paymentId: string;
  orderId?: string;
  amount: number;
  currency: string;
  status: 'created' | 'authorized' | 'captured' | 'failed' | 'refunded';
  provider: string;
  raw?: unknown;
}

export interface RefundOptions {
  paymentId: string;
  amount?: number;
  reason?: string;
}
