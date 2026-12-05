import { assertMinor, clampNonNegative } from './money.ts';

export interface OpenSessionBilling {
  mode: 'open';
  elapsedMinutes: number;
  ratePerHourMinor: number;
}

export interface PackageSessionBilling {
  mode: 'package';
  elapsedMinutes: number;
  ratePerHourMinor: number;
  plannedMinutes: number;
  packagePriceMinor: number;
  extraPriceMinor?: number;
}

export type SessionBillingInput = OpenSessionBilling | PackageSessionBilling;

export interface SessionCharge {
  timeMinor: number;
  /** Package base + extras, or 0 for open time. */
  baseMinor: number;
  /** Only for packages: minutes beyond the package allowance. */
  overtimeMinutes: number;
  overtimeMinor: number;
  /** Raw elapsed minutes, kept for receipts and audits. */
  elapsedMinutes: number;
}

function assertNonNegative(value: number, label: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${label} must be a non-negative finite number`);
  }
  return value;
}

function assertRate(ratePerHourMinor: number): void {
  assertMinor(ratePerHourMinor, 'ratePerHourMinor');
  if (ratePerHourMinor < 0) {
    throw new RangeError('ratePerHourMinor must be non-negative');
  }
}

/**
 * Session time charge:
 * - open: nearest piastre for the elapsed minutes.
 * - package: fixed package price, then overtime rounded up to a full piastre
 *   (never give away a started overtime minute).
 */
export function calculateSessionCharge(input: SessionBillingInput): SessionCharge {
  const elapsedMinutes = assertNonNegative(input.elapsedMinutes, 'elapsedMinutes');
  assertRate(input.ratePerHourMinor);

  if (input.mode === 'open') {
    const timeMinor = Math.round((elapsedMinutes * input.ratePerHourMinor) / 60);
    return {
      timeMinor,
      baseMinor: 0,
      overtimeMinutes: 0,
      overtimeMinor: 0,
      elapsedMinutes,
    };
  }

  const plannedMinutes = assertNonNegative(input.plannedMinutes, 'plannedMinutes');
  assertMinor(input.packagePriceMinor, 'packagePriceMinor');
  if (input.packagePriceMinor < 0) {
    throw new RangeError('packagePriceMinor must be non-negative');
  }

  const extraPriceMinor = input.extraPriceMinor ?? 0;
  assertMinor(extraPriceMinor, 'extraPriceMinor');
  if (extraPriceMinor < 0) {
    throw new RangeError('extraPriceMinor must be non-negative');
  }

  const overtimeMinutes = Math.max(0, elapsedMinutes - plannedMinutes);
  const overtimeMinor = overtimeMinutes > 0
    ? Math.ceil((overtimeMinutes * input.ratePerHourMinor) / 60)
    : 0;
  const baseMinor = input.packagePriceMinor + extraPriceMinor;

  return {
    timeMinor: baseMinor + overtimeMinor,
    baseMinor,
    overtimeMinutes,
    overtimeMinor,
    elapsedMinutes,
  };
}

export interface BillInput {
  timeMinor?: number;
  ordersMinor?: number;
  discountMinor?: number;
  serviceMinor?: number;
  /** Tax in basis points: 1400 = 14%. Default: 0. */
  taxRateBps?: number;
  /** When true, tax is already inside the net amount. Default: false. */
  taxInclusive?: boolean;
}

export interface BillTotals {
  timeMinor: number;
  ordersMinor: number;
  subtotalMinor: number;
  discountMinor: number;
  serviceMinor: number;
  netMinor: number;
  taxMinor: number;
  totalMinor: number;
}

export function calculateBill(input: BillInput = {}): BillTotals {
  const timeMinor = clampNonNegative(input.timeMinor ?? 0);
  const ordersMinor = clampNonNegative(input.ordersMinor ?? 0);
  const serviceMinor = clampNonNegative(input.serviceMinor ?? 0);
  const requestedDiscount = clampNonNegative(input.discountMinor ?? 0);
  const taxRateBps = input.taxRateBps ?? 0;

  if (!Number.isFinite(taxRateBps) || taxRateBps < 0) {
    throw new RangeError('taxRateBps must be a non-negative finite number');
  }

  const subtotalMinor = timeMinor + ordersMinor;
  const discountMinor = Math.min(requestedDiscount, subtotalMinor);
  const netMinor = subtotalMinor - discountMinor + serviceMinor;

  const taxMinor = input.taxInclusive
    ? Math.round((netMinor * taxRateBps) / (10_000 + taxRateBps))
    : Math.round((netMinor * taxRateBps) / 10_000);
  const totalMinor = input.taxInclusive ? netMinor : netMinor + taxMinor;

  return {
    timeMinor,
    ordersMinor,
    subtotalMinor,
    discountMinor,
    serviceMinor,
    netMinor,
    taxMinor,
    totalMinor,
  };
}

/** Amount still owed after payments and approved credit. Never negative. */
export function dueMinor(totalMinor: number, paidMinor = 0, approvedCreditMinor = 0): number {
  assertMinor(totalMinor, 'totalMinor');
  assertMinor(paidMinor, 'paidMinor');
  assertMinor(approvedCreditMinor, 'approvedCreditMinor');
  return Math.max(0, totalMinor - paidMinor - approvedCreditMinor);
}
