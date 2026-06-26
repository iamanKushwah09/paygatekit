import { PayGateKit } from '../src/core/PayGateKit';
import { InvalidConfigError, PaymentFailedError, RefundError, WebhookVerificationError } from '../src/utils/errors';
import crypto from 'crypto';

const mockCreateOrder = jest.fn();
const mockCapturePayment = jest.fn();
const mockFetchPayment = jest.fn();
const mockRefundPayment = jest.fn();

jest.mock('razorpay', () => {
  return jest.fn().mockImplementation(() => {
    return {
      orders: {
        create: mockCreateOrder,
      },
      payments: {
        fetch: mockFetchPayment,
        capture: mockCapturePayment,
        refund: mockRefundPayment,
      },
    };
  });
});

describe('Razorpay Provider', () => {
  let paygate: PayGateKit;

  beforeEach(() => {
    jest.clearAllMocks();
    paygate = new PayGateKit('razorpay', { apiKey: 'key_123', secretKey: 'secret_123', webhookSecret: 'whsec_123' });
  });

  test('throws InvalidConfigError if config missing', () => {
    expect(() => new PayGateKit('razorpay', {} as any)).toThrow(InvalidConfigError);
  });

  test('createPayment success', async () => {
    mockCreateOrder.mockResolvedValue({ id: 'order_123', amount: 1000, currency: 'INR' });

    const result = await paygate.createPayment({ amount: 1000, currency: 'INR' });
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('order_123');
  });

  test('createPayment failure throws PaymentFailedError', async () => {
    mockCreateOrder.mockRejectedValue(new Error('API Error'));

    await expect(paygate.createPayment({ amount: 1000, currency: 'INR' })).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment with partial amount', async () => {
    mockRefundPayment.mockResolvedValue({ id: 'rfnd_123', status: 'processed', amount: 500, currency: 'INR' });

    const result = await paygate.refundPayment({ paymentId: 'pay_123', amount: 500 });
    expect(result.success).toBe(true);
    expect(mockRefundPayment).toHaveBeenCalledWith('pay_123', { amount: 500 });
  });

  test('verifyWebhook with valid signature', () => {
    const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_123' } } } });
    const signature = crypto.createHmac('sha256', 'whsec_123').update(payload).digest('hex');

    const result = paygate.verifyWebhook(payload, signature);
    expect(result.verified).toBe(true);
    expect(result.event).toBe('payment.captured');
  });

  test('verifyWebhook with invalid signature throws WebhookVerificationError', () => {
    const payload = JSON.stringify({ event: 'payment.captured' });
    
    expect(() => paygate.verifyWebhook(payload, 'bad_sig')).toThrow(WebhookVerificationError);
  });
});
