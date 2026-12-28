const ZERO_DECIMAL_CURRENCIES = new Set([
  'BIF',
  'CLP',
  'DJF',
  'GNF',
  'ISK',
  'JPY',
  'KMF',
  'KRW',
  'PYG',
  'RWF',
  'UGX',
  'VND',
  'VUV',
  'XAF',
  'XOF',
  'XPF',
]);

export function isZeroDecimalCurrency(currency: string): boolean {
  return ZERO_DECIMAL_CURRENCIES.has(currency.toUpperCase());
}

/**
 * Converts a minor-unit integer amount (e.g. cents) to a decimal string
 * suitable for APIs like PayPal Orders v2.
 */
export function toMajorUnitString(amountMinor: number, currency: string): string {
  if (isZeroDecimalCurrency(currency)) {
    return Math.round(amountMinor).toString();
  }
  return (amountMinor / 100).toFixed(2);
}

/**
 * Converts a major-unit string/number amount (e.g. "10.50") back to minor units (1050).
 */
export function toMinorUnitAmount(amountMajor: string | number | undefined, currency: string): number {
  const numeric = typeof amountMajor === 'string' ? parseFloat(amountMajor) : amountMajor ?? 0;
  if (!Number.isFinite(numeric)) {
    return 0;
  }
  if (isZeroDecimalCurrency(currency)) {
    return Math.round(numeric);
  }
  return Math.round(numeric * 100);
}
