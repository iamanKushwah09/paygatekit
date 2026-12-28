import axios from 'axios';
import {
  CircuitBreaker,
  CircuitOpenError,
  InMemoryIdempotencyStore,
  InvalidConfigError,
  isTransientError,
  PayGateKit,
  PayGateRouter,
  ProviderNotFoundError,
  RequestTelemetry,
  ValidationError,
  withRetry,
} from '../src';

jest.mock('axios');
const mockedAxios = axios as jest.Mocked<typeof axios>;

const mockStripeCreate = jest.fn();
const mockStripeRetrieve = jest.fn();
const mockStripeCapture = jest.fn();
const mockStripeRefund = jest.fn();
const mockStripeConstructEvent = jest.fn();

jest.mock('stripe', () => {
  return jest.fn().mockImplementation(() => ({
    paymentIntents: {
      create: mockStripeCreate,
      retrieve: mockStripeRetrieve,
      capture: mockStripeCapture,
    },
    refunds: { create: mockStripeRefund },
    webhooks: { constructEvent: mockStripeConstructEvent },
  }));
});

const mockRzpCreateOrder = jest.fn();
jest.mock('razorpay', () => {
  return jest.fn().mockImplementation(() => ({
    orders: { create: mockRzpCreateOrder },
    payments: { fetch: jest.fn(), capture: jest.fn(), refund: jest.fn() },
  }));
});

describe('Advanced Production Features', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('withRetry retries transient errors and stops on non-transient errors', async () => {
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls += 1;
        if (calls < 3) {
          const err = Object.assign(new Error('Service Unavailable'), { status: 503 });
          throw err;
        }
        return 'ok';
      },
      { maxRetries: 3, initialDelayMs: 1, maxDelayMs: 5, jitter: false }
    );

    expect(result.value).toBe('ok');
    expect(result.attempts).toBe(3);

    let nonTransientCalls = 0;
    await expect(
      withRetry(
        async () => {
          nonTransientCalls += 1;
          throw Object.assign(new Error('Bad Request'), { status: 400 });
        },
        { maxRetries: 3, initialDelayMs: 1 }
      )
    ).rejects.toThrow('Bad Request');
    expect(nonTransientCalls).toBe(1);
  });

  test('isTransientError identifies HTTP 429/5xx and network codes', () => {
    expect(isTransientError({ status: 429 })).toBe(true);
    expect(isTransientError({ response: { status: 502 } })).toBe(true);
    expect(isTransientError({ raw: { statusCode: 504 } })).toBe(true);
    expect(isTransientError({ code: 'ECONNRESET' })).toBe(true);
    expect(isTransientError({ status: 400 })).toBe(false);
    expect(isTransientError(null)).toBe(false);
  });

  test('CircuitBreaker transitions closed -> open -> half_open -> closed and supports reset', async () => {
    const transitions: string[] = [];
    const cb = new CircuitBreaker({
      failureThreshold: 2,
      resetTimeoutMs: 100,
      onStateChange: (from, to) => transitions.push(`${from}->${to}`),
    });

    expect(cb.canExecute()).toBe(true);
    cb.recordFailure();
    expect(cb.getState()).toBe('closed');
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    expect(cb.canExecute()).toBe(false);

    await new Promise((r) => setTimeout(r, 120));
    expect(cb.getState()).toBe('half_open');
    expect(cb.canExecute()).toBe(true);

    cb.recordSuccess();
    expect(cb.getState()).toBe('closed');
    expect(transitions).toEqual(['closed->open', 'open->half_open', 'half_open->closed']);

    cb.recordFailure();
    cb.recordFailure();
    expect(cb.getState()).toBe('open');
    cb.reset();
    expect(cb.getState()).toBe('closed');
  });

  test('InMemoryIdempotencyStore handles TTL expiry and maxEntries eviction', async () => {
    const store = new InMemoryIdempotencyStore({ defaultTtlMs: 40, maxEntries: 2 });
    store.set('k1');
    store.set('k2');
    expect(store.has('k1')).toBe(true);
    expect(store.size()).toBe(2);

    store.set('k3');
    expect(store.size()).toBe(2);
    expect(store.has('k1')).toBe(false);

    await new Promise((r) => setTimeout(r, 60));
    expect(store.has('k2')).toBe(false);
    expect(store.size()).toBe(0);
  });

  test('PayGateKit integrates circuit breaker, telemetry, and does not trip on ValidationError', async () => {
    const telemetry: RequestTelemetry[] = [];
    const logger = { debug: jest.fn(), warn: jest.fn(), info: jest.fn() };
    const paygate = new PayGateKit('stripe', {
      secretKey: 'sk_test_123',
      sandbox: true,
      circuitBreaker: { failureThreshold: 2, resetTimeoutMs: 5000 },
      retry: { maxRetries: 1, initialDelayMs: 1, jitter: false },
      onRequest: (t) => telemetry.push(t),
      logger,
    });

    expect(paygate.getProviderName()).toBe('stripe');
    expect(paygate.isSandbox()).toBe(true);
    expect(paygate.getCircuitState()).toBe('closed');

    // Validation errors should NOT trip circuit breaker
    await expect(paygate.createPayment({ amount: -5, currency: 'USD' })).rejects.toThrow(ValidationError);
    await expect(paygate.createPayment({ amount: -5, currency: 'USD' })).rejects.toThrow(ValidationError);
    expect(paygate.getCircuitState()).toBe('closed');

    // Two real provider failures trip the circuit open
    mockStripeCreate.mockRejectedValue(new Error('Provider down'));
    await expect(paygate.createPayment({ amount: 100, currency: 'USD' })).rejects.toThrow('Provider down');
    await expect(paygate.createPayment({ amount: 100, currency: 'USD' })).rejects.toThrow('Provider down');
    expect(paygate.getCircuitState()).toBe('open');

    // Next call fails fast with CircuitOpenError without hitting Stripe
    mockStripeCreate.mockClear();
    await expect(paygate.createPayment({ amount: 100, currency: 'USD' })).rejects.toThrow(CircuitOpenError);
    expect(mockStripeCreate).not.toHaveBeenCalled();

    paygate.resetCircuit();
    expect(paygate.getCircuitState()).toBe('closed');
    expect(telemetry.some((t) => t.errorCode === 'CIRCUIT_OPEN')).toBe(true);
    expect(logger.warn).toHaveBeenCalled();
  });

  test('PayGateKit.handleWebhook dispatches event/wildcard handlers and deduplicates replays', async () => {
    const store = new InMemoryIdempotencyStore();
    const paygate = new PayGateKit('stripe', {
      secretKey: 'sk_test_123',
      webhookSecret: 'whsec_123',
      webhookIdempotencyStore: store,
    });

    mockStripeConstructEvent.mockReturnValue({
      type: 'payment_intent.succeeded',
      data: { object: { id: 'pi_1' } },
    });

    const specificHandler = jest.fn();
    const wildcardHandler = jest.fn();
    paygate.onWebhook('payment_intent.succeeded', specificHandler);
    paygate.onWebhook('*', wildcardHandler);

    const first = await paygate.handleWebhook('{"id":"evt_1"}', 'sig_1');
    expect(first.duplicate).toBe(false);
    expect(first.handlersInvoked).toBe(2);
    expect(specificHandler).toHaveBeenCalledTimes(1);
    expect(wildcardHandler).toHaveBeenCalledTimes(1);

    // Replay of identical webhook is ignored
    const replay = await paygate.handleWebhook('{"id":"evt_1"}', 'sig_1');
    expect(replay.duplicate).toBe(true);
    expect(replay.handlersInvoked).toBe(0);
    expect(specificHandler).toHaveBeenCalledTimes(1);

    paygate.offWebhook('payment_intent.succeeded', specificHandler);
    paygate.offWebhook('missing', specificHandler);
  });

  test('PayGateRouter routes by currency and fails over safely on CircuitOpenError', async () => {
    const stripe = new PayGateKit('stripe', {
      secretKey: 'sk_test_123',
      circuitBreaker: { failureThreshold: 1, resetTimeoutMs: 5000 },
    });
    const razorpay = new PayGateKit('razorpay', { apiKey: 'k', secretKey: 's' });
    const paypal = new PayGateKit('paypal', { apiKey: 'id', secretKey: 'sec', sandbox: true });

    const router = new PayGateRouter({
      providers: { stripe, razorpay, paypal },
      currencyRoutes: { INR: 'razorpay', USD: 'stripe' },
      defaultProvider: 'stripe',
      fallbackOrder: ['stripe', 'paypal'],
    });

    expect(() => new PayGateRouter({ providers: {} })).toThrow(InvalidConfigError);
    expect(() => router.getProvider('unknown' as 'stripe')).toThrow(ProviderNotFoundError);

    // INR routes to Razorpay
    mockRzpCreateOrder.mockResolvedValueOnce({ id: 'order_inr', amount: 5000, currency: 'INR' });
    const inrRes = await router.createPayment({ amount: 5000, currency: 'INR' });
    expect(inrRes.provider).toBe('razorpay');

    // Trip Stripe's circuit open
    mockStripeCreate.mockRejectedValueOnce(new Error('Stripe outage'));
    await expect(stripe.createPayment({ amount: 1000, currency: 'USD' })).rejects.toThrow();
    expect(stripe.getCircuitState()).toBe('open');

    // USD routes to Stripe (circuit open) -> automatically fails over to PayPal
    mockedAxios.post.mockResolvedValueOnce({ data: { access_token: 'tok', expires_in: 3600 } });
    mockedAxios.post.mockResolvedValueOnce({ data: { id: 'pp_order_fallback', status: 'CREATED' } });
    const usdRes = await router.createPayment({ amount: 1000, currency: 'USD' });
    expect(usdRes.provider).toBe('paypal');
    expect(usdRes.paymentId).toBe('pp_order_fallback');

    // Validation errors do NOT fail over
    await expect(router.createPayment({ amount: -1, currency: 'INR' })).rejects.toThrow(ValidationError);
  });
});
