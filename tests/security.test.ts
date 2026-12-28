import crypto from 'crypto';
import axios from 'axios';
import { PayGateKit } from '../src/core/PayGateKit';
import { EventEmitter } from '../src/core/EventEmitter';
import {
  InvalidConfigError,
  PaymentFailedError,
  ValidationError,
  WebhookVerificationError,
} from '../src/utils/errors';
import { validatePaymentId, validatePaymentOptions, validateTimeoutMs } from '../src/utils/validators';
import { PaymentOptions } from '../src/types';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const mockStripeCreate = jest.fn();
const mockStripeRetrieve = jest.fn();
const mockStripeRefund = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    paymentIntents: {
      create: mockStripeCreate,
      capture: jest.fn(),
      retrieve: mockStripeRetrieve,
    },
    refunds: { create: mockStripeRefund },
    webhooks: { constructEvent: jest.fn() },
  }));
});

const mockRzpCreateOrder = jest.fn();
const mockRzpFetchPayment = jest.fn();
const mockRzpRefund = jest.fn();

jest.mock('razorpay', () => {
  return jest.fn().mockImplementation(() => ({
    orders: { create: mockRzpCreateOrder },
    payments: {
      fetch: mockRzpFetchPayment,
      capture: jest.fn(),
      refund: mockRzpRefund,
    },
  }));
});

describe('Security & Production Hardening', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('PayPal blocks SSRF / untrusted cert_url hosts and protocol downgrade', async () => {
    const paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'secret_123',
      webhookSecret: 'WH_123',
      sandbox: true,
    });
    const payload = JSON.stringify({ event_type: 'PAYMENT.CAPTURE.COMPLETED' });
    const baseHeaders = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-transmission-id': 'tx-1',
      'paypal-transmission-sig': 'sig-1',
      'paypal-transmission-time': '2026-01-01T00:00:00Z',
    };

    const badUrls = [
      'http://api.sandbox.paypal.com/cert',
      'https://evil.com/cert',
      'https://api.paypal.com.evil.com/cert',
      'not-a-url',
    ];

    for (const badUrl of badUrls) {
      await expect(
        paygate.verifyWebhookAsync(payload, 'sig-1', { ...baseHeaders, 'paypal-cert-url': badUrl })
      ).rejects.toThrow(WebhookVerificationError);
    }
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  test('PayPal rejects conflicting signature param vs header', async () => {
    const paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'secret_123',
      webhookSecret: 'WH_123',
      sandbox: true,
    });
    await expect(
      paygate.verifyWebhookAsync(JSON.stringify({ event_type: 'TEST' }), 'sig-param', {
        'paypal-auth-algo': 'SHA256withRSA',
        'paypal-cert-url': 'https://api.sandbox.paypal.com/cert',
        'paypal-transmission-id': 'tx-1',
        'paypal-transmission-sig': 'sig-header',
        'paypal-transmission-time': '2026-01-01T00:00:00Z',
      })
    ).rejects.toThrow(WebhookVerificationError);
  });

  test('PayPal rejects array payload and missing event_type', async () => {
    const paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'secret_123',
      webhookSecret: 'WH_123',
      sandbox: true,
    });
    const headers = {
      'paypal-auth-algo': 'SHA256withRSA',
      'paypal-cert-url': 'https://api.sandbox.paypal.com/cert',
      'paypal-transmission-id': 'tx-1',
      'paypal-transmission-sig': 'sig-1',
      'paypal-transmission-time': '2026-01-01T00:00:00Z',
    };

    await expect(paygate.verifyWebhookAsync('[]', 'sig-1', headers)).rejects.toThrow(WebhookVerificationError);
    await expect(paygate.verifyWebhookAsync('{}', 'sig-1', headers)).rejects.toThrow(WebhookVerificationError);
  });

  test('PayPal does not leak Axios auth headers inside thrown raw errors', async () => {
    const paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'SUPER_SECRET_KEY',
      sandbox: true,
    });

    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'LIVE_BEARER_TOKEN', expires_in: 3600 } });
    mockedAxios.post.mockRejectedValueOnce({
      message: 'Network Error',
      config: { headers: { Authorization: 'Bearer LIVE_BEARER_TOKEN' } },
      response: undefined,
    });

    try {
      await paygate.createPayment({ amount: 1000, currency: 'USD' });
      fail('Expected PaymentFailedError');
    } catch (err) {
      expect(err).toBeInstanceOf(PaymentFailedError);
      const serialized = JSON.stringify((err as PaymentFailedError).raw);
      expect(serialized).not.toContain('LIVE_BEARER_TOKEN');
      expect(serialized).not.toContain('SUPER_SECRET_KEY');
    }
  });

  test('PayPal deduplicates concurrent OAuth token requests', async () => {
    const paygate = new PayGateKit('paypal', {
      apiKey: 'client_id',
      secretKey: 'secret_123',
      sandbox: true,
    });

    mockedAxios.post.mockImplementation(async (url) => {
      if (url.endsWith('/v1/oauth2/token')) {
        await new Promise((r) => setTimeout(r, 20));
        return { data: { access_token: 'shared_tok', expires_in: 3600 } };
      }
      return { data: { id: 'order_x', status: 'CREATED' } };
    });

    const [a, b, c] = await Promise.all([
      paygate.createPayment({ amount: 100, currency: 'USD' }),
      paygate.createPayment({ amount: 200, currency: 'USD' }),
      paygate.createPayment({ amount: 300, currency: 'USD' }),
    ]);

    expect(a.paymentId).toBe('order_x');
    expect(b.paymentId).toBe('order_x');
    expect(c.paymentId).toBe('order_x');

    const tokenCalls = mockedAxios.post.mock.calls.filter(([url]) => String(url).endsWith('/v1/oauth2/token'));
    expect(tokenCalls).toHaveLength(1);
  });

  test('Razorpay hashes long receipt/idempotencyKey to fit 40-char API limit', async () => {
    const paygate = new PayGateKit('razorpay', { apiKey: 'key', secretKey: 'secret' });
    const longKey = 'very_long_idempotency_key_that_exceeds_forty_characters_easily_1234567890';
    mockRzpCreateOrder.mockResolvedValue({ id: 'order_1', amount: 500, currency: 'INR' });

    await paygate.createPayment({ amount: 500, currency: 'INR', idempotencyKey: longKey });
    const passedReceipt = mockRzpCreateOrder.mock.calls[0][0].receipt as string;
    expect(passedReceipt.length).toBeLessThanOrEqual(40);
  });

  test('Razorpay rejects non-object or missing-event webhook JSON', () => {
    const secret = 'whsec_test';
    const paygate = new PayGateKit('razorpay', { apiKey: 'key', secretKey: 'secret', webhookSecret: secret });

    for (const badPayload of ['[]', '{}', '"string"']) {
      const sig = crypto.createHmac('sha256', secret).update(badPayload).digest('hex');
      expect(() => paygate.verifyWebhook(badPayload, sig)).toThrow(WebhookVerificationError);
    }
  });

  test('Mutating caller config after construction cannot tamper with webhookSecret', () => {
    const config = { apiKey: 'key', secretKey: 'secret', webhookSecret: 'real_secret' };
    const paygate = new PayGateKit('razorpay', config);
    config.webhookSecret = 'attacker_secret';

    const payload = JSON.stringify({ event: 'payment.captured', payload: {} });
    const attackerSig = crypto.createHmac('sha256', 'attacker_secret').update(payload).digest('hex');
    const realSig = crypto.createHmac('sha256', 'real_secret').update(payload).digest('hex');

    expect(() => paygate.verifyWebhook(payload, attackerSig)).toThrow(WebhookVerificationError);
    expect(paygate.verifyWebhook(payload, realSig).verified).toBe(true);
  });

  test('Stripe & Razorpay report success=false and status=failed on failed refunds and payments', async () => {
    const stripe = new PayGateKit('stripe', { secretKey: 'sk_test_123' });
    mockStripeRefund.mockResolvedValueOnce({ id: 're_1', status: 'failed', amount: 100, currency: 'usd' });
    const sRef = await stripe.refundPayment({ paymentId: 'pi_1' });
    expect(sRef.success).toBe(false);
    expect(sRef.status).toBe('failed');

    mockStripeRetrieve.mockResolvedValueOnce({ id: 'pi_2', status: 'canceled', amount: 100, currency: 'usd' });
    const sGet = await stripe.getPayment('pi_2');
    expect(sGet.success).toBe(false);
    expect(sGet.status).toBe('failed');

    const rzp = new PayGateKit('razorpay', { apiKey: 'k', secretKey: 's' });
    mockRzpRefund.mockResolvedValueOnce({ id: 'rf_1', status: 'failed', amount: 100, currency: 'INR' });
    const rRef = await rzp.refundPayment({ paymentId: 'pay_1' });
    expect(rRef.success).toBe(false);
    expect(rRef.status).toBe('failed');

    mockRzpFetchPayment.mockResolvedValueOnce({ id: 'pay_2', status: 'failed', amount: 100, currency: 'INR' });
    const rGet = await rzp.getPayment('pay_2');
    expect(rGet.success).toBe(false);
    expect(rGet.status).toBe('failed');
  });

  test('EventEmitter isolates throwing listeners and handles prototype-named events safely', () => {
    const emitter = new EventEmitter();
    const healthy = jest.fn();

    emitter.on('payment.created', () => {
      throw new Error('listener boom');
    });
    emitter.on('payment.created', healthy);

    expect(() => emitter.emit('payment.created', { ok: true })).not.toThrow();
    expect(healthy).toHaveBeenCalledTimes(1);

    const protoHandler = jest.fn();
    emitter.on('__proto__', protoHandler);
    emitter.emit('__proto__', 'safe');
    expect(protoHandler).toHaveBeenCalledWith('safe');
  });

  test('Rejects whitespace credentials, invalid timeoutMs, control chars in IDs, and bad metadata', () => {
    expect(() => new PayGateKit('stripe', { secretKey: '   ' })).toThrow(InvalidConfigError);
    expect(() => new PayGateKit('razorpay', { apiKey: '  ', secretKey: 's' })).toThrow(InvalidConfigError);
    expect(() => new PayGateKit('paypal', { apiKey: 'a', secretKey: '   ' })).toThrow(InvalidConfigError);

    expect(() => validateTimeoutMs(-1)).toThrow(ValidationError);
    expect(() => validateTimeoutMs(Number.NaN)).toThrow(ValidationError);
    expect(() => validatePaymentId('pi_123\r\nInjected')).toThrow(ValidationError);
    expect(() =>
      validatePaymentOptions({ amount: Number.MAX_SAFE_INTEGER + 1, currency: 'USD' })
    ).toThrow(ValidationError);
    expect(() =>
      validatePaymentOptions({ amount: 100, currency: 'USD', idempotencyKey: '   ' })
    ).toThrow(ValidationError);
    expect(() =>
      validatePaymentOptions({
        amount: 100,
        currency: 'USD',
        metadata: { bad: 123 } as unknown as PaymentOptions['metadata'],
      })
    ).toThrow(ValidationError);
  });
});
