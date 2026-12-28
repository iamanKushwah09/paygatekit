import crypto from 'crypto';
import { PayGateKit } from '../src/core/PayGateKit';
import { EventEmitter } from '../src/core/EventEmitter';
import { verifyHmacSha256 } from '../src/utils/crypto';
import { isZeroDecimalCurrency, toMajorUnitString, toMinorUnitAmount } from '../src/utils/currency';
import { getErrorMessage, ProviderNotFoundError, ValidationError } from '../src/utils/errors';
import { validatePaymentId, validatePaymentOptions, validateRefundOptions } from '../src/utils/validators';
import { PaymentOptions, ProviderName, RefundOptions } from '../src/types';

describe('Core & Utilities', () => {
  test('PayGateKit throws ProviderNotFoundError for unsupported provider', () => {
    expect(() => new PayGateKit('unknown' as ProviderName, {})).toThrow(ProviderNotFoundError);
  });

  test('PayGateKit.create factory works and supports on/off listeners', () => {
    const instance = PayGateKit.create('stripe', { secretKey: 'sk_test_123' });
    expect(instance).toBeInstanceOf(PayGateKit);
    const handler = jest.fn();
    instance.on('payment.created', handler);
    instance.off('payment.created', handler);
  });

  test('EventEmitter handles on, emit, and off cleanly', () => {
    const emitter = new EventEmitter();
    const fn = jest.fn();

    emitter.emit('payment.created', { ok: true });
    emitter.off('payment.created', fn);

    emitter.on('payment.created', fn);
    emitter.emit('payment.created', 1, 2);
    expect(fn).toHaveBeenCalledWith(1, 2);

    emitter.off('payment.created', fn);
    emitter.emit('payment.created', 3);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  test('verifyHmacSha256 performs constant-time validation safely', () => {
    const secret = 'my_secret';
    const payload = '{"event":"paid"}';
    const validSig = crypto.createHmac('sha256', secret).update(payload).digest('hex');

    expect(verifyHmacSha256(payload, validSig, secret)).toBe(true);
    expect(verifyHmacSha256(payload, validSig.slice(0, -1) + (validSig.endsWith('0') ? '1' : '0'), secret)).toBe(false);
    expect(verifyHmacSha256(payload, 'short', secret)).toBe(false);
    expect(verifyHmacSha256(payload, 'z'.repeat(validSig.length), secret)).toBe(false);
    expect(verifyHmacSha256('', validSig, secret)).toBe(false);
  });

  test('currency helpers handle decimal and zero-decimal currencies', () => {
    expect(isZeroDecimalCurrency('JPY')).toBe(true);
    expect(isZeroDecimalCurrency('usd')).toBe(false);
    expect(toMajorUnitString(1999, 'USD')).toBe('19.99');
    expect(toMajorUnitString(500, 'JPY')).toBe('500');
    expect(toMinorUnitAmount('19.99', 'USD')).toBe(1999);
    expect(toMinorUnitAmount('500', 'JPY')).toBe(500);
    expect(toMinorUnitAmount(undefined, 'USD')).toBe(0);
    expect(toMinorUnitAmount('not-a-number', 'USD')).toBe(0);
  });

  test('validators enforce positive integers, ISO currencies, and non-empty IDs', () => {
    expect(() => validatePaymentOptions(null as unknown as PaymentOptions)).toThrow(ValidationError);
    expect(() => validatePaymentOptions({ amount: 0, currency: 'USD' })).toThrow(ValidationError);
    expect(() => validatePaymentOptions({ amount: 12.34, currency: 'USD' })).toThrow(ValidationError);
    expect(() => validatePaymentOptions({ amount: 100, currency: 'US' })).toThrow(ValidationError);
    expect(() => validatePaymentOptions({ amount: 100, currency: 'USD' })).not.toThrow();

    expect(() => validateRefundOptions(null as unknown as RefundOptions)).toThrow(ValidationError);
    expect(() => validateRefundOptions({ paymentId: '   ' })).toThrow(ValidationError);
    expect(() => validateRefundOptions({ paymentId: 'pay_1', amount: -5 })).toThrow(ValidationError);
    expect(() => validateRefundOptions({ paymentId: 'pay_1', amount: 5.5 })).toThrow(ValidationError);
    expect(() => validateRefundOptions({ paymentId: 'pay_1', currency: '12' })).toThrow(ValidationError);
    expect(() => validateRefundOptions({ paymentId: 'pay_1', amount: 500, currency: 'USD' })).not.toThrow();

    expect(() => validatePaymentId('')).toThrow(ValidationError);
    expect(() => validatePaymentId('pi_123')).not.toThrow();
  });

  test('getErrorMessage extracts messages safely', () => {
    expect(getErrorMessage(new Error('boom'), 'fallback')).toBe('boom');
    expect(getErrorMessage('string error', 'fallback')).toBe('string error');
    expect(getErrorMessage({}, 'fallback')).toBe('fallback');
  });
});
