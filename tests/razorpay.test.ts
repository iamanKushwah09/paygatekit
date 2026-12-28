import crypto from 'crypto';
import { PayGateKit } from '../src/core/PayGateKit';
import {
  InvalidConfigError,
  PaymentFailedError,
  RefundError,
  ValidationError,
  WebhookVerificationError,
} from '../src/utils/errors';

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
    paygate = new PayGateKit('razorpay', {
      apiKey: 'key_123',
      secretKey: 'secret_123',
      webhookSecret: 'whsec_123',
    });
  });

  test('throws InvalidConfigError if config missing', () => {
    expect(() => new PayGateKit('razorpay', {})).toThrow(InvalidConfigError);
  });

  test('createPayment success with idempotencyKey', async () => {
    mockCreateOrder.mockResolvedValue({ id: 'order_123', amount: 1000, currency: 'inr' });

    const result = await paygate.createPayment({
      amount: 1000,
      currency: 'INR',
      idempotencyKey: 'idem_rzp_1',
    });
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('order_123');
    expect(result.currency).toBe('INR');
    expect(mockCreateOrder).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 1000,
        currency: 'INR',
        receipt: 'idem_rzp_1',
        notes: { idempotencyKey: 'idem_rzp_1' },
      })
    );
  });

  test('createPayment validates input', async () => {
    await expect(paygate.createPayment({ amount: 0, currency: 'INR' })).rejects.toThrow(ValidationError);
    expect(mockCreateOrder).not.toHaveBeenCalled();
  });

  test('createPayment failure emits event and throws PaymentFailedError', async () => {
    mockCreateOrder.mockRejectedValue(new Error('API Error'));
    const failedListener = jest.fn();
    paygate.on('payment.failed', failedListener);

    await expect(paygate.createPayment({ amount: 1000, currency: 'INR' })).rejects.toThrow(PaymentFailedError);
    expect(failedListener).toHaveBeenCalledTimes(1);
  });

  test('capturePayment handles already captured, failed, authorized, and error', async () => {
    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_1', amount: 1000, currency: 'INR', status: 'captured' });
    expect((await paygate.capturePayment('pay_1')).status).toBe('captured');
    expect(mockCapturePayment).not.toHaveBeenCalled();

    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_2', amount: 1000, currency: 'INR', status: 'failed' });
    const failedRes = await paygate.capturePayment('pay_2');
    expect(failedRes.success).toBe(false);
    expect(failedRes.status).toBe('failed');

    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_3', amount: 1000, currency: 'INR', status: 'authorized' });
    mockCapturePayment.mockResolvedValueOnce({ id: 'pay_3', amount: 1000, currency: 'INR', status: 'captured' });
    const captured = await paygate.capturePayment('pay_3');
    expect(captured.success).toBe(true);
    expect(captured.status).toBe('captured');

    mockFetchPayment.mockRejectedValueOnce(new Error('Network down'));
    await expect(paygate.capturePayment('pay_4')).rejects.toThrow(PaymentFailedError);
  });

  test('getPayment maps statuses accurately', async () => {
    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_1', amount: 500, currency: 'INR', status: 'authorized' });
    expect((await paygate.getPayment('pay_1')).status).toBe('authorized');

    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_2', amount: 500, currency: 'INR', status: 'refunded' });
    expect((await paygate.getPayment('pay_2')).status).toBe('refunded');

    mockFetchPayment.mockResolvedValueOnce({ id: 'pay_3', amount: 500, currency: 'INR', status: 'created' });
    expect((await paygate.getPayment('pay_3')).status).toBe('created');

    mockFetchPayment.mockRejectedValueOnce(new Error('Not found'));
    await expect(paygate.getPayment('pay_4')).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment with partial amount and reason', async () => {
    mockRefundPayment.mockResolvedValue({ id: 'rfnd_123', status: 'processed', amount: 500, currency: 'INR' });

    const result = await paygate.refundPayment({ paymentId: 'pay_123', amount: 500, reason: 'requested_by_customer' });
    expect(result.success).toBe(true);
    expect(mockRefundPayment).toHaveBeenCalledWith('pay_123', {
      amount: 500,
      notes: { reason: 'requested_by_customer' },
    });
  });

  test('refundPayment failure throws RefundError', async () => {
    mockRefundPayment.mockRejectedValue(new Error('Refund error'));
    await expect(paygate.refundPayment({ paymentId: 'pay_123' })).rejects.toThrow(RefundError);
  });

  test('verifyWebhook with valid, missing, and invalid signatures', () => {
    const payload = JSON.stringify({ event: 'payment.captured', payload: { payment: { entity: { id: 'pay_123' } } } });
    const signature = crypto.createHmac('sha256', 'whsec_123').update(payload).digest('hex');

    const result = paygate.verifyWebhook(payload, signature);
    expect(result.verified).toBe(true);
    expect(result.event).toBe('payment.captured');

    expect(() => paygate.verifyWebhook(payload, 'bad_sig')).toThrow(WebhookVerificationError);
    expect(() => paygate.verifyWebhook('', signature)).toThrow(WebhookVerificationError);
  });

  test('verifyWebhook throws InvalidConfigError when webhookSecret missing', () => {
    const noSecret = new PayGateKit('razorpay', { apiKey: 'key', secretKey: 'sec' });
    expect(() => noSecret.verifyWebhook('{}', 'sig')).toThrow(InvalidConfigError);
  });
});
