import { PayGateKit } from '../src/core/PayGateKit';
import {
  InvalidConfigError,
  PaymentFailedError,
  RefundError,
  ValidationError,
  WebhookVerificationError,
} from '../src/utils/errors';

const mockCreate = jest.fn();
const mockCapture = jest.fn();
const mockRetrieve = jest.fn();
const mockRefund = jest.fn();
const mockConstructEvent = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => {
    return {
      paymentIntents: {
        create: mockCreate,
        capture: mockCapture,
        retrieve: mockRetrieve,
      },
      refunds: {
        create: mockRefund,
      },
      webhooks: {
        constructEvent: mockConstructEvent,
      },
    };
  });
});

describe('Stripe Provider', () => {
  let paygate: PayGateKit;

  beforeEach(() => {
    jest.clearAllMocks();
    paygate = new PayGateKit('stripe', {
      apiKey: 'pk_test_123',
      secretKey: 'sk_test_123',
      webhookSecret: 'whsec_123',
      apiVersion: '2023-10-16',
      timeoutMs: 10000,
    });
  });

  test('throws InvalidConfigError if secretKey is missing', () => {
    expect(() => new PayGateKit('stripe', {})).toThrow(InvalidConfigError);
  });

  test('createPayment success with idempotencyKey and emits event', async () => {
    mockCreate.mockResolvedValue({ id: 'pi_123', status: 'requires_payment_method', amount: 1000, currency: 'usd' });
    const listener = jest.fn();
    paygate.on('payment.created', listener);

    const result = await paygate.createPayment({
      amount: 1000,
      currency: 'USD',
      description: 'Order #1',
      idempotencyKey: 'idem_1',
    });

    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('pi_123');
    expect(result.currency).toBe('USD');
    expect(result.status).toBe('created');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(mockCreate).toHaveBeenCalledWith(
      {
        amount: 1000,
        currency: 'usd',
        metadata: {},
        description: 'Order #1',
      },
      { idempotencyKey: 'idem_1' }
    );
  });

  test('createPayment validates input before calling Stripe', async () => {
    await expect(paygate.createPayment({ amount: -100, currency: 'USD' })).rejects.toThrow(ValidationError);
    await expect(paygate.createPayment({ amount: 10.5, currency: 'USD' })).rejects.toThrow(ValidationError);
    await expect(paygate.createPayment({ amount: 100, currency: 'INVALID' })).rejects.toThrow(ValidationError);
    expect(mockCreate).not.toHaveBeenCalled();
  });

  test('createPayment failure emits payment.failed and throws PaymentFailedError', async () => {
    mockCreate.mockRejectedValue(new Error('Card declined'));
    const failedListener = jest.fn();
    paygate.on('payment.failed', failedListener);

    await expect(paygate.createPayment({ amount: 1000, currency: 'usd' })).rejects.toThrow(PaymentFailedError);
    expect(failedListener).toHaveBeenCalledTimes(1);
  });

  test('capturePayment success and failure', async () => {
    mockCapture.mockResolvedValueOnce({ id: 'pi_123', status: 'succeeded', amount: 1000, currency: 'usd' });
    const result = await paygate.capturePayment('pi_123');
    expect(result.success).toBe(true);
    expect(result.status).toBe('captured');

    mockCapture.mockResolvedValueOnce({ id: 'pi_123', status: 'requires_capture', amount: 1000, currency: 'usd' });
    const failed = await paygate.capturePayment('pi_123');
    expect(failed.success).toBe(false);
    expect(failed.status).toBe('failed');

    mockCapture.mockRejectedValueOnce(new Error('Capture error'));
    await expect(paygate.capturePayment('pi_123')).rejects.toThrow(PaymentFailedError);
  });

  test('getPayment maps statuses accurately', async () => {
    mockRetrieve.mockResolvedValueOnce({ id: 'pi_1', status: 'succeeded', amount: 500, currency: 'usd' });
    expect((await paygate.getPayment('pi_1')).status).toBe('captured');

    mockRetrieve.mockResolvedValueOnce({ id: 'pi_2', status: 'requires_capture', amount: 500, currency: 'usd' });
    expect((await paygate.getPayment('pi_2')).status).toBe('authorized');

    mockRetrieve.mockResolvedValueOnce({ id: 'pi_3', status: 'canceled', amount: 500, currency: 'usd' });
    expect((await paygate.getPayment('pi_3')).status).toBe('failed');

    mockRetrieve.mockRejectedValueOnce(new Error('Not found'));
    await expect(paygate.getPayment('pi_4')).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment with partial amount and idempotencyKey', async () => {
    mockRefund.mockResolvedValue({ id: 're_123', status: 'succeeded', amount: 500, currency: 'usd' });

    const result = await paygate.refundPayment({
      paymentId: 'pi_123',
      amount: 500,
      idempotencyKey: 'ref_idem_1',
    });
    expect(result.success).toBe(true);
    expect(result.currency).toBe('USD');
    expect(mockRefund).toHaveBeenCalledWith(
      {
        payment_intent: 'pi_123',
        amount: 500,
        reason: undefined,
      },
      { idempotencyKey: 'ref_idem_1' }
    );
  });

  test('refundPayment failure throws RefundError', async () => {
    mockRefund.mockRejectedValue(new Error('Refund failed'));
    await expect(paygate.refundPayment({ paymentId: 'pi_123' })).rejects.toThrow(RefundError);
  });

  test('verifyWebhook with valid and invalid inputs', () => {
    mockConstructEvent.mockReturnValue({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_123' } } });

    const result = paygate.verifyWebhook('{}', 'sig_123');
    expect(result.verified).toBe(true);
    expect(result.event).toBe('payment_intent.succeeded');

    expect(() => paygate.verifyWebhook('', 'sig_123')).toThrow(WebhookVerificationError);

    mockConstructEvent.mockImplementation(() => {
      throw new Error('Invalid signature');
    });
    expect(() => paygate.verifyWebhook('{}', 'bad_sig')).toThrow(WebhookVerificationError);
  });

  test('verifyWebhook throws InvalidConfigError when webhookSecret missing', () => {
    const noSecret = new PayGateKit('stripe', { secretKey: 'sk_test_123' });
    expect(() => noSecret.verifyWebhook('{}', 'sig')).toThrow(InvalidConfigError);
  });

  test('verifyWebhookAsync delegates to verifyWebhook', async () => {
    mockConstructEvent.mockReturnValue({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_123' } } });
    const result = await paygate.verifyWebhookAsync('{}', 'sig_123');
    expect(result.verified).toBe(true);
  });
});
