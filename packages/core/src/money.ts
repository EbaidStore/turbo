/**
 * Money is stored as integer minor units (piastres for EGP) to avoid
 * floating-point drift. Never store 12.30 as a float.
 */
export type Minor = number;

export const MINOR_PER_MAJOR = 100;

export const CURRENCIES = {
  EGP: 'ج.م',
  SAR: 'ر.س',
  AED: 'د.إ',
  USD: '$',
} as const;

export type CurrencyCode = keyof typeof CURRENCIES;

export function assertMinor(value: number, label = 'amount'): Minor {
  if (!Number.isFinite(value)) {
    throw new TypeError(`${label} must be a finite number`);
  }
  if (!Number.isInteger(value)) {
    throw new RangeError(`${label} must be an integer number of minor units, got ${value}`);
  }
  return value;
}

export function toMinor(major: number, minorPerMajor = MINOR_PER_MAJOR): Minor {
  if (!Number.isFinite(major)) {
    throw new TypeError('major amount must be finite');
  }
  if (!Number.isInteger(minorPerMajor) || minorPerMajor <= 0) {
    throw new RangeError('minorPerMajor must be a positive integer');
  }
  return Math.round(major * minorPerMajor);
}

export function toMajor(minor: Minor, minorPerMajor = MINOR_PER_MAJOR): number {
  return assertMinor(minor) / minorPerMajor;
}

export function roundMinor(value: number): Minor {
  if (!Number.isFinite(value)) {
    throw new TypeError('value must be finite');
  }
  return Math.round(value);
}

export function clampNonNegative(value: number): Minor {
  return Math.max(0, roundMinor(value));
}

export function sumMinor(amounts: readonly number[]): Minor {
  let total = 0;
  for (const amount of amounts) {
    total += assertMinor(amount, 'amount');
  }
  return total;
}

export interface FormatMoneyOptions {
  currency?: CurrencyCode;
  /** Keep Latin digits for cashier readability. Default: true. */
  latinDigits?: boolean;
  /** Hide ".00" when the amount is whole. Default: true. */
  trimZeroFraction?: boolean;
}

/**
 * Formats integer minor units for the UI. EGP 124550 -> "1,245.50 ج.م".
 * Arabic locale is available but Latin digits are the default because they
 * scan faster at the counter.
 */
export function formatMoney(minor: Minor, options: FormatMoneyOptions = {}): string {
  assertMinor(minor, 'minor');
  const {
    currency = 'EGP',
    latinDigits = true,
    trimZeroFraction = true,
  } = options;

  const negative = minor < 0;
  const absolute = Math.abs(minor);
  const fraction = absolute % MINOR_PER_MAJOR;
  const showFraction = !trimZeroFraction || fraction !== 0;

  const formatter = new Intl.NumberFormat(latinDigits ? 'en-US' : 'ar-EG', {
    minimumFractionDigits: showFraction ? 2 : 0,
    maximumFractionDigits: 2,
    useGrouping: true,
  });

  const amount = formatter.format(absolute / MINOR_PER_MAJOR);
  return `${negative ? '-' : ''}${amount} ${CURRENCIES[currency]}`;
}
