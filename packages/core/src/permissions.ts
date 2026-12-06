import { assertMinor } from './money.ts';

export const ROLES = ['cashier', 'manager', 'owner'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = [
  'session.manage',
  'session.void',
  'order.manage',
  'order.void_sent',
  'bill.discount_standard',
  'bill.discount_override',
  'bill.refund',
  'shift.open_close',
  'shift.close_variance_override',
  'device.manage',
  'pricing.edit',
  'reports.profit',
  'users.manage',
  'shop.admin',
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  cashier: [
    'session.manage',
    'order.manage',
    'bill.discount_standard',
    'shift.open_close',
  ],
  manager: [
    'session.manage',
    'session.void',
    'order.manage',
    'order.void_sent',
    'bill.discount_standard',
    'bill.discount_override',
    'bill.refund',
    'shift.open_close',
    'shift.close_variance_override',
    'device.manage',
    'pricing.edit',
    'reports.profit',
  ],
  owner: PERMISSIONS,
};

export class PermissionError extends Error {
  readonly role: Role;
  readonly permission: Permission;

  constructor(role: Role, permission: Permission, message?: string) {
    super(message ?? `Role "${role}" lacks permission "${permission}"`);
    this.name = 'PermissionError';
    this.role = role;
    this.permission = permission;
  }
}

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && ROLES.includes(value as Role);
}

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role].includes(permission);
}

export function assertPermission(role: Role, permission: Permission): void {
  if (!hasPermission(role, permission)) {
    throw new PermissionError(role, permission);
  }
}

export interface DiscountPolicy {
  /** Cashier discount cap in basis points: 1000 = 10%. */
  cashierMaxPercentBps: number;
  /** Cashier absolute cap in minor units: 5000 = 50.00 EGP. */
  cashierMaxAmountMinor: number;
}

export const DEFAULT_DISCOUNT_POLICY: DiscountPolicy = {
  cashierMaxPercentBps: 1000,
  cashierMaxAmountMinor: 5000,
};

export interface DiscountAuthInput {
  role: Role;
  subtotalMinor: number;
  discountMinor: number;
  reason?: string;
  policy?: DiscountPolicy;
}

export interface AuthDecision {
  allowed: boolean;
  requiresApproval: boolean;
  requiredPermission: Permission;
  reasonRequired: boolean;
  code:
    | 'ok'
    | 'reason_required'
    | 'approval_required'
    | 'permission_denied';
}

function nonNegativeMinor(value: number, label: string): number {
  assertMinor(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be non-negative`);
  }
  return value;
}

/**
 * Computes the cashier's maximum allowed discount:
 * min(floor(subtotal * maxPercentBps / 10_000), maxAmountMinor).
 */
export function cashierMaxDiscountMinor(
  subtotalMinor: number,
  policy: DiscountPolicy = DEFAULT_DISCOUNT_POLICY,
): number {
  const subtotal = nonNegativeMinor(subtotalMinor, 'subtotalMinor');
  if (!Number.isInteger(policy.cashierMaxPercentBps) || policy.cashierMaxPercentBps < 0) {
    throw new RangeError('cashierMaxPercentBps must be a non-negative integer');
  }
  const maxAmount = nonNegativeMinor(policy.cashierMaxAmountMinor, 'cashierMaxAmountMinor');
  const percentCap = Math.floor((subtotal * policy.cashierMaxPercentBps) / 10_000);
  return Math.min(percentCap, maxAmount);
}

/**
 * Evaluates whether a role can apply a bill discount.
 * Any discount > 0 requires a non-empty reason; exceeding the cashier cap
 * requires manager/owner override (`bill.discount_override`).
 */
export function evaluateDiscountAuth(input: DiscountAuthInput): AuthDecision {
  const subtotal = nonNegativeMinor(input.subtotalMinor, 'subtotalMinor');
  const discount = nonNegativeMinor(input.discountMinor, 'discountMinor');
  const policy = input.policy ?? DEFAULT_DISCOUNT_POLICY;

  if (discount === 0) {
    const canStandard = hasPermission(input.role, 'bill.discount_standard');
    return {
      allowed: canStandard,
      requiresApproval: false,
      requiredPermission: 'bill.discount_standard',
      reasonRequired: false,
      code: canStandard ? 'ok' : 'permission_denied',
    };
  }

  const cashierCap = cashierMaxDiscountMinor(subtotal, policy);
  const needsOverride = discount > cashierCap;
  const requiredPermission: Permission = needsOverride
    ? 'bill.discount_override'
    : 'bill.discount_standard';

  if (!input.reason || input.reason.trim().length === 0) {
    return {
      allowed: false,
      requiresApproval: needsOverride && !hasPermission(input.role, 'bill.discount_override'),
      requiredPermission,
      reasonRequired: true,
      code: 'reason_required',
    };
  }

  if (hasPermission(input.role, requiredPermission)) {
    return {
      allowed: true,
      requiresApproval: false,
      requiredPermission,
      reasonRequired: true,
      code: 'ok',
    };
  }

  return {
    allowed: false,
    requiresApproval: needsOverride,
    requiredPermission,
    reasonRequired: true,
    code: needsOverride ? 'approval_required' : 'permission_denied',
  };
}

/** Default allowed cash drawer variance before manager approval (20.00 EGP). */
export const DEFAULT_VARIANCE_THRESHOLD_MINOR = 2000;

export interface ShiftCloseAuthInput {
  role: Role;
  varianceMinor: number;
  reason?: string;
  thresholdMinor?: number;
}

/**
 * Closing a shift with |variance| > threshold requires a reason and
 * `shift.close_variance_override` (manager or owner).
 */
export function evaluateShiftCloseAuth(input: ShiftCloseAuthInput): AuthDecision {
  const variance = assertMinor(input.varianceMinor, 'varianceMinor');
  const threshold = nonNegativeMinor(
    input.thresholdMinor ?? DEFAULT_VARIANCE_THRESHOLD_MINOR,
    'thresholdMinor',
  );

  const needsOverride = Math.abs(variance) > threshold;
  const requiredPermission: Permission = needsOverride
    ? 'shift.close_variance_override'
    : 'shift.open_close';

  if (needsOverride && (!input.reason || input.reason.trim().length === 0)) {
    return {
      allowed: false,
      requiresApproval: !hasPermission(input.role, 'shift.close_variance_override'),
      requiredPermission,
      reasonRequired: true,
      code: 'reason_required',
    };
  }

  if (hasPermission(input.role, requiredPermission)) {
    return {
      allowed: true,
      requiresApproval: false,
      requiredPermission,
      reasonRequired: needsOverride,
      code: 'ok',
    };
  }

  return {
    allowed: false,
    requiresApproval: needsOverride,
    requiredPermission,
    reasonRequired: needsOverride,
    code: needsOverride ? 'approval_required' : 'permission_denied',
  };
}
