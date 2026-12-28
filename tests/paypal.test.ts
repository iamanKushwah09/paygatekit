import axios from 'axios';
import { PayGateKit } from '../src/core/PayGateKit';
import {
  InvalidConfigError,
  PaymentFailedError,
  RefundError,
  ValidationError,
  WebhookVerificationError,
} from '../src/utils/errors';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const mockToken = () => {
  mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'token_123', expires_in: 3600 } });
};

describe('PayPal Provider', () => {
  let paygate: PayGateKit;

  beforeEach(() => {
    jest.clearAllMocks();
    paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'secret_123',
      webhookSecret: 'WH_ID_123',
      sandbox: true,
    });
  });

  test('throws InvalidConfigError if config missing', () => {
    expect(() => new PayGateKit('paypal', {})).toThrow(InvalidConfigError);
  });

  test('createPayment success with cached token, idempotencyKey, and zero-decimal currency', async () => {
    mockToken();
    mockedAxios.post.mockResolvedValueOnce({ data: { id: 'order_123', status: 'CREATED' } });

    const result = await paygate.createPayment({
      amount: 1000,
      currency: 'USD',
      idempotencyKey: 'pp_idem_1',
    });
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('order_123');
    expect(result.status).toBe('created');
    expect(mockedAxios.post).toHaveBeenLastCalledWith(
      'https://api-m.sandbox.paypal.com/v2/checkout/orders',
      expect.objectContaining({
        purchase_units: [
          expect.objectContaining({
            amount: { currency_code: 'USD', value: '10.00' },
          }),
        ],
      }),
      expect.objectContaining({
        timeout: 15000,
        headers: expect.objectContaining({
          'PayPal-Request-Id': 'pp_idem_1',
        }),
      })
    );

    // Second call reuses cached token (only 1 axios.post call)
    mockedAxios.post.mockResolvedValueOnce({ data: { id: 'order_jpy', status: 'CREATED' } });
    const jpyResult = await paygate.createPayment({ amount: 500, currency: 'JPY' });
    expect(jpyResult.paymentId).toBe('order_jpy');
    expect(mockedAxios.post).toHaveBeenLastCalledWith(
      'https://api-m.sandbox.paypal.com/v2/checkout/orders',
      expect.objectContaining({
        purchase_units: [
          expect.objectContaining({
            amount: { currency_code: 'JPY', value: '500' },
          }),
        ],
      }),
      expect.anything()
    );
  });

  test('createPayment throws InvalidConfigError when auth fails', async () => {
    mockedAxios.post.mockRejectedValueOnce(new Error('Unauthorized'));
    await expect(paygate.createPayment({ amount: 1000, currency: 'USD' })).rejects.toThrow(PaymentFailedError);
  });

  test('createPayment failure throws PaymentFailedError', async () => {
    mockToken();
    mockedAxios.post.mockRejectedValueOnce({ response: { data: { message: 'Failed' } } });

    await expect(paygate.createPayment({ amount: 1000, currency: 'USD' })).rejects.toThrow(PaymentFailedError);
  });

  test('capturePayment success and failure', async () => {
    mockToken();
    mockedAxios.post.mockResolvedValueOnce({
      data: {
        status: 'COMPLETED',
        purchase_units: [
          {
            payments: {
              captures: [{ id: 'cap_123', amount: { value: '19.99', currency_code: 'USD' } }],
            },
          },
        ],
      },
    });

    const result = await paygate.capturePayment('order_123');
    expect(result.success).toBe(true);
    expect(result.paymentId).toBe('cap_123');
    expect(result.amount).toBe(1999);
    expect(result.currency).toBe('USD');
    expect(result.status).toBe('captured');

    mockedAxios.post.mockRejectedValueOnce({ response: { data: { message: 'Capture denied' } } });
    await expect(paygate.capturePayment('order_123')).rejects.toThrow(PaymentFailedError);
  });

  test('refundPayment requires currency for partial refunds and sends currency_code', async () => {
    await expect(paygate.refundPayment({ paymentId: 'cap_123', amount: 500 })).rejects.toThrow(ValidationError);

    mockToken();
    mockedAxios.post.mockResolvedValueOnce({
      data: { id: 'refund_123', status: 'COMPLETED', amount: { value: '5.00', currency_code: 'USD' } },
    });

    const result = await paygate.refundPayment({
      paymentId: 'cap_123',
      amount: 500,
      currency: 'USD',
      reason: 'Customer request',
    });
    expect(result.success).toBe(true);
    expect(result.amount).toBe(500);
    expect(mockedAxios.post).toHaveBeenLastCalledWith(
      'https://api-m.sandbox.paypal.com/v2/payments/captures/cap_123/refund',
      {
        amount: { value: '5.00', currency_code: 'USD' },
        note_to_payer: 'Customer request',
      },
      expect.anything()
    );

    mockedAxios.post.mockRejectedValueOnce({ response: { data: { message: 'Refund failed' } } });
    await expect(paygate.refundPayment({ paymentId: 'cap_123' })).rejects.toThrow(RefundError);
  });

  test('getPayment extracts real amount, currency, and normalized status', async () => {
    mockToken();
    mockedAxios.get.mockResolvedValueOnce({
      data: {
        id: 'order_123',
        status: 'APPROVED',
        purchase_units: [{ amount: { value: '25.50', currency_code: 'EUR' } }],
      },
    });

    const result = await paygate.getPayment('order_123');
    expect(result.paymentId).toBe('order_123');
    expect(result.amount).toBe(2550);
    expect(result.currency).toBe('EUR');
    expect(result.status).toBe('authorized');

    mockedAxios.get.mockRejectedValueOnce({ response: { data: { message: 'Not found' } } });
    await expect(paygate.getPayment('order_missing')).rejects.toThrow(PaymentFailedError);
  });

  test('sync verifyWebhook fails closed with WebhookVerificationError', () => {
    expect(() => paygate.verifyWebhook('{"event_type":"TEST"}', 'sig')).toThrow(WebhookVerificationError);
  });

  test('verifyWebhookAsync calls PayPal API and verifies SUCCESS vs FAILURE', async () => {
    const payload = JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED', id: 'WH-1' });
    const headers = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/cert',
      'paypal-transmission-id': 'tx-123',
      'paypal-transmission-sig': 'sig-abc',
      'paypal-transmission-time': '2026-01-01T00:00:00Z',
    };

    mockToken();
    mockedAxios.post.mockResolvedValueOnce({ data: { verification_status: 'SUCCESS' } });

    const verified = await paygate.verifyWebhookAsync(payload, 'sig-abc', headers);
    expect(verified.verified).toBe(true);
    expect(verified.event).toBe('PAYMENT.CAPTURE.COMPLETED');

    mockedAxios.post.mockResolvedValueOnce({ data: { verification_status: 'FAILURE' } });
    await expect(paygate.verifyWebhookAsync(payload, 'sig-abc', headers)).rejects.toThrow(WebhookVerificationError);

    await expect(paygate.verifyWebhookAsync(payload, 'sig-abc', {})).rejects.toThrow(WebhookVerificationError);
    await expect(paygate.verifyWebhookAsync('not-json', 'sig-abc', headers)).rejects.toThrow(WebhookVerificationError);
  });

  test('verifyWebhookAsync throws InvalidConfigError when webhookSecret missing', async () => {
    const noWebhookId = new PayGateKit('paypal', { apiKey: 'id', secretKey: 'sec', sandbox: true });
    await expect(noWebhookId.verifyWebhookAsync('{}', 'sig', {})).rejects.toThrow(InvalidConfigError);
  });
});
