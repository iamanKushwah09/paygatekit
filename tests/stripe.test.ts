import { PayGateKit } from '../src/core/PayGateKit';
import { InvalidConfigError, PaymentFailedError, RefundError, WebhookVerificationError } from '../src/utils/errors';

const mockCreate = jest.fn();
const mockCapture = jest.fn();
const mockRefund = jest.fn();
const mockConstructEvent = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => {
    return {
      paymentIntents: {
        create: mockCreate,
        capture: mockCapture,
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
    paygate = new PayGateKit('stripe', { apiKey: 'pk_test_123', secretKey: 'sk_test_123', webhookSecret: 'whsec_123' });
  });

  test('throws InvalidConfigError if secretKey is missing', () => {
    expect(() => new PayGateKit('stripe', {} as any)).toThrow(InvalidConfigError);
  });

  test('createPayment success', async () => {
    mockCreate.mockResolvedValue({ id: 'pi_123', status: 'requires_payment_method', amount: 1000, currency: 'usd' });

    const result = await paygate.createPayment({ amount: 1000, currency: 'usd' });
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('pi_123');
    expect(mockCreate).toHaveBeenCalledWith({
      amount: 1000,
      currency: 'usd',
      metadata: {},
      description: undefined,
    });
  });

  test('createPayment failure throws PaymentFailedError', async () => {
    mockCreate.mockRejectedValue(new Error('Card declined'));

    await expect(paygate.createPayment({ amount: 1000, currency: 'usd' })).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment with partial amount', async () => {
    mockRefund.mockResolvedValue({ id: 're_123', status: 'succeeded', amount: 500, currency: 'usd' });

    const result = await paygate.refundPayment({ paymentId: 'pi_123', amount: 500 });
    expect(result.success).toBe(true);
    expect(mockRefund).toHaveBeenCalledWith({
      payment_intent: 'pi_123',
      amount: 500,
      reason: undefined,
    });
  });

  test('verifyWebhook with valid signature', () => {
    mockConstructEvent.mockReturnValue({ type: 'payment_intent.succeeded', data: { object: { id: 'pi_123' } } });

    const result = paygate.verifyWebhook('{}', 'sig_123');
    expect(result.verified).toBe(true);
    expect(result.event).toBe('payment_intent.succeeded');
  });

  test('verifyWebhook with invalid signature throws WebhookVerificationError', () => {
    mockConstructEvent.mockImplementation(() => {
      throw new Error('Invalid signature');
    });

    expect(() => paygate.verifyWebhook('{}', 'bad_sig')).toThrow(WebhookVerificationError);
  });
});
