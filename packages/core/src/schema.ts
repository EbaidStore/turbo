import type { TenderMethod } from './shift.ts';
import {
  SYNC_ENTITIES,
  SYNC_OPERATIONS,
  SYNC_PROTOCOL_VERSION,
  type PullRequest,
  type SyncBatch,
  type SyncEntity,
  type SyncMutation,
  type SyncOperation,
  type ValidationIssue,
} from './sync.ts';

export type SafeParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; issues: ValidationIssue[] };

export class SchemaValidationError extends Error {
  readonly issues: readonly ValidationIssue[];

  constructor(issues: readonly ValidationIssue[], message?: string) {
    const summary = issues.map((i) => `${i.field}: ${i.message}`).join('; ');
    super(message ?? `Validation failed: ${summary}`);
    this.name = 'SchemaValidationError';
    this.issues = issues;
  }
}

export interface Schema<T> {
  safeParse(input: unknown): SafeParseResult<T>;
  parse(input: unknown): T;
}

export function createSchema<T>(
  validate: (input: unknown) => SafeParseResult<T>,
): Schema<T> {
  return {
    safeParse: validate,
    parse(input: unknown): T {
      const res = validate(input);
      if (!res.ok) {
        throw new SchemaValidationError(res.issues);
      }
      return res.data;
    },
  };
}

export const TENDER_METHODS: readonly TenderMethod[] = [
  'cash',
  'card',
  'wallet',
  'instapay',
  'debt',
];

export const DEVICE_KINDS = ['ps4', 'ps5', 'pc', 'vr', 'billiards', 'table'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const OPERATION_ENTITY_MAP: Readonly<Record<SyncOperation, SyncEntity>> = {
  'device.create': 'device',
  'device.update': 'device',
  'device.delete': 'device',
  'device.maintenance': 'device',
  'session.open': 'session',
  'session.pause': 'session',
  'session.resume': 'session',
  'session.extend': 'session',
  'session.transfer': 'session',
  'session.end': 'session',
  'order.create': 'order',
  'order.update': 'order',
  'order.pay': 'order',
  'bill.create': 'bill',
  'payment.record': 'payment',
  'shift.open': 'shift',
  'shift.close': 'shift',
  'expense.create': 'expense',
  'customer.create': 'customer',
  'customer.settle': 'customer',
  'stock.adjust': 'stock',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isPosInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isIsoDate(value: unknown): value is string {
  return isNonEmptyString(value) && !Number.isNaN(Date.parse(value));
}

function pushNonEmpty(
  issues: ValidationIssue[],
  obj: Record<string, unknown>,
  field: string,
  prefix = '',
): void {
  if (!isNonEmptyString(obj[field])) {
    issues.push({ field: `${prefix}${field}`, message: 'must be a non-empty string' });
  }
}

function pushOptionalString(
  issues: ValidationIssue[],
  obj: Record<string, unknown>,
  field: string,
  prefix = '',
): void {
  if (obj[field] !== undefined && typeof obj[field] !== 'string') {
    issues.push({ field: `${prefix}${field}`, message: 'must be a string when provided' });
  }
}

function pushNonNegInt(
  issues: ValidationIssue[],
  obj: Record<string, unknown>,
  field: string,
  prefix = '',
): void {
  if (!isNonNegInt(obj[field])) {
    issues.push({ field: `${prefix}${field}`, message: 'must be a non-negative integer' });
  }
}

function pushPosInt(
  issues: ValidationIssue[],
  obj: Record<string, unknown>,
  field: string,
  prefix = '',
): void {
  if (!isPosInt(obj[field])) {
    issues.push({ field: `${prefix}${field}`, message: 'must be a positive integer' });
  }
}

function validateOrderItems(
  issues: ValidationIssue[],
  items: unknown,
  prefix: string,
): void {
  if (!Array.isArray(items) || items.length === 0) {
    issues.push({ field: `${prefix}items`, message: 'must be a non-empty array' });
    return;
  }
  items.forEach((item, index) => {
    const p = `${prefix}items[${index}].`;
    if (!isRecord(item)) {
      issues.push({ field: `${prefix}items[${index}]`, message: 'must be an object' });
      return;
    }
    pushNonEmpty(issues, item, 'itemId', p);
    pushPosInt(issues, item, 'qty', p);
    pushNonNegInt(issues, item, 'unitPriceMinor', p);
  });
}

/** Validates domain payload fields for a given sync operation. */
export function validateOperationPayload(
  operation: SyncOperation,
  payload: Record<string, unknown>,
  prefix = 'payload.',
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  switch (operation) {
    case 'device.create': {
      pushNonEmpty(issues, payload, 'name', prefix);
      if (!DEVICE_KINDS.includes(payload.kind as DeviceKind)) {
        issues.push({ field: `${prefix}kind`, message: `expected one of ${DEVICE_KINDS.join(', ')}` });
      }
      pushNonNegInt(issues, payload, 'ratePerHourMinor', prefix);
      pushOptionalString(issues, payload, 'zone', prefix);
      break;
    }
    case 'device.update': {
      if (payload.name !== undefined) pushNonEmpty(issues, payload, 'name', prefix);
      if (payload.kind !== undefined && !DEVICE_KINDS.includes(payload.kind as DeviceKind)) {
        issues.push({ field: `${prefix}kind`, message: `expected one of ${DEVICE_KINDS.join(', ')}` });
      }
      if (payload.ratePerHourMinor !== undefined) pushNonNegInt(issues, payload, 'ratePerHourMinor', prefix);
      pushOptionalString(issues, payload, 'zone', prefix);
      break;
    }
    case 'device.delete': {
      pushOptionalString(issues, payload, 'reason', prefix);
      break;
    }
    case 'device.maintenance': {
      if (typeof payload.inMaintenance !== 'boolean') {
        issues.push({ field: `${prefix}inMaintenance`, message: 'must be a boolean' });
      }
      pushOptionalString(issues, payload, 'reason', prefix);
      break;
    }
    case 'session.open': {
      pushNonEmpty(issues, payload, 'deviceId', prefix);
      if (payload.mode !== 'open' && payload.mode !== 'package') {
        issues.push({ field: `${prefix}mode`, message: 'must be "open" or "package"' });
      }
      pushNonNegInt(issues, payload, 'ratePerHourMinor', prefix);
      if (payload.mode === 'package') {
        pushPosInt(issues, payload, 'plannedMinutes', prefix);
        pushNonNegInt(issues, payload, 'packagePriceMinor', prefix);
      }
      if (payload.players !== undefined) pushPosInt(issues, payload, 'players', prefix);
      break;
    }
    case 'session.pause':
    case 'session.resume': {
      pushOptionalString(issues, payload, 'reason', prefix);
      break;
    }
    case 'session.extend': {
      pushPosInt(issues, payload, 'addedMinutes', prefix);
      if (payload.extraPriceMinor !== undefined) pushNonNegInt(issues, payload, 'extraPriceMinor', prefix);
      break;
    }
    case 'session.transfer': {
      pushNonEmpty(issues, payload, 'fromDeviceId', prefix);
      pushNonEmpty(issues, payload, 'toDeviceId', prefix);
      if (isNonEmptyString(payload.fromDeviceId) && payload.fromDeviceId === payload.toDeviceId) {
        issues.push({ field: `${prefix}toDeviceId`, message: 'must differ from fromDeviceId' });
      }
      break;
    }
    case 'session.end': {
      if (payload.endedAt !== undefined && !isIsoDate(payload.endedAt)) {
        issues.push({ field: `${prefix}endedAt`, message: 'must be an ISO date string' });
      }
      if (payload.void === true) {
        pushNonEmpty(issues, payload, 'reason', prefix);
      }
      break;
    }
    case 'order.create': {
      validateOrderItems(issues, payload.items, prefix);
      if (payload.sessionId !== undefined && payload.sessionId !== null) {
        pushNonEmpty(issues, payload, 'sessionId', prefix);
      }
      break;
    }
    case 'order.update': {
      if (payload.items !== undefined) {
        validateOrderItems(issues, payload.items, prefix);
      }
      pushOptionalString(issues, payload, 'note', prefix);
      break;
    }
    case 'order.pay': {
      if (!TENDER_METHODS.includes(payload.method as TenderMethod)) {
        issues.push({ field: `${prefix}method`, message: `expected one of ${TENDER_METHODS.join(', ')}` });
      }
      pushPosInt(issues, payload, 'amountMinor', prefix);
      break;
    }
    case 'bill.create': {
      pushNonEmpty(issues, payload, 'billNumber', prefix);
      pushNonNegInt(issues, payload, 'timeMinor', prefix);
      pushNonNegInt(issues, payload, 'ordersMinor', prefix);
      if (payload.discountMinor !== undefined) pushNonNegInt(issues, payload, 'discountMinor', prefix);
      pushNonNegInt(issues, payload, 'totalMinor', prefix);
      break;
    }
    case 'payment.record': {
      pushNonEmpty(issues, payload, 'billId', prefix);
      if (!TENDER_METHODS.includes(payload.method as TenderMethod)) {
        issues.push({ field: `${prefix}method`, message: `expected one of ${TENDER_METHODS.join(', ')}` });
      }
      pushPosInt(issues, payload, 'amountMinor', prefix);
      if (payload.method === 'debt') {
        pushNonEmpty(issues, payload, 'customerId', prefix);
      }
      break;
    }
    case 'shift.open': {
      pushNonEmpty(issues, payload, 'cashierId', prefix);
      pushNonNegInt(issues, payload, 'openingFloatMinor', prefix);
      break;
    }
    case 'shift.close': {
      pushNonNegInt(issues, payload, 'countedCashMinor', prefix);
      pushNonNegInt(issues, payload, 'expectedCashMinor', prefix);
      pushOptionalString(issues, payload, 'note', prefix);
      break;
    }
    case 'expense.create': {
      pushNonEmpty(issues, payload, 'shiftId', prefix);
      pushPosInt(issues, payload, 'amountMinor', prefix);
      pushNonEmpty(issues, payload, 'description', prefix);
      break;
    }
    case 'customer.create': {
      pushNonEmpty(issues, payload, 'name', prefix);
      pushOptionalString(issues, payload, 'phone', prefix);
      if (payload.creditLimitMinor !== undefined) pushNonNegInt(issues, payload, 'creditLimitMinor', prefix);
      break;
    }
    case 'customer.settle': {
      pushPosInt(issues, payload, 'amountMinor', prefix);
      if (!TENDER_METHODS.includes(payload.method as TenderMethod) || payload.method === 'debt') {
        issues.push({ field: `${prefix}method`, message: 'must be a non-debt tender method' });
      }
      break;
    }
    case 'stock.adjust': {
      pushNonEmpty(issues, payload, 'itemId', prefix);
      if (typeof payload.delta !== 'number' || !Number.isInteger(payload.delta) || payload.delta === 0) {
        issues.push({ field: `${prefix}delta`, message: 'must be a non-zero integer' });
      }
      pushNonEmpty(issues, payload, 'reason', prefix);
      break;
    }
  }

  return issues;
}

/** Full validation of a SyncMutation including envelope, entity/operation match, and payload. */
export const syncMutationSchema: Schema<SyncMutation> = createSchema<SyncMutation>((input) => {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ field: '$', message: 'mutation must be an object' }] };
  }

  if (input.protocolVersion !== SYNC_PROTOCOL_VERSION) {
    issues.push({ field: 'protocolVersion', message: `expected ${SYNC_PROTOCOL_VERSION}` });
  }
  for (const field of ['opId', 'shopId', 'deviceId', 'entityId'] as const) {
    pushNonEmpty(issues, input, field);
  }
  if (input.branchId !== undefined && !isNonEmptyString(input.branchId)) {
    issues.push({ field: 'branchId', message: 'must be a non-empty string when provided' });
  }
  if (!SYNC_ENTITIES.includes(input.entity as SyncEntity)) {
    issues.push({ field: 'entity', message: 'unknown entity' });
  }
  if (!SYNC_OPERATIONS.includes(input.operation as SyncOperation)) {
    issues.push({ field: 'operation', message: 'unknown operation' });
  } else if (
    SYNC_ENTITIES.includes(input.entity as SyncEntity) &&
    OPERATION_ENTITY_MAP[input.operation as SyncOperation] !== input.entity
  ) {
    issues.push({
      field: 'entity',
      message: `operation "${String(input.operation)}" requires entity "${OPERATION_ENTITY_MAP[input.operation as SyncOperation]}"`,
    });
  }

  if (!isPosInt(input.clientSeq)) {
    issues.push({ field: 'clientSeq', message: 'must be a positive integer' });
  }
  if (input.baseVersion !== null && !isNonNegInt(input.baseVersion)) {
    issues.push({ field: 'baseVersion', message: 'must be null or a non-negative integer' });
  }
  if (!isIsoDate(input.occurredAt)) {
    issues.push({ field: 'occurredAt', message: 'must be an ISO date string' });
  }
  if (!isPosInt(input.schemaVersion)) {
    issues.push({ field: 'schemaVersion', message: 'must be a positive integer' });
  }
  if (!isRecord(input.payload)) {
    issues.push({ field: 'payload', message: 'must be an object' });
  } else if (SYNC_OPERATIONS.includes(input.operation as SyncOperation)) {
    issues.push(...validateOperationPayload(input.operation as SyncOperation, input.payload));
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, data: input as unknown as SyncMutation };
});

export const MAX_SYNC_BATCH_SIZE = 100;

export const syncBatchSchema: Schema<SyncBatch> = createSchema<SyncBatch>((input) => {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ field: '$', message: 'batch must be an object' }] };
  }
  if (input.protocolVersion !== SYNC_PROTOCOL_VERSION) {
    issues.push({ field: 'protocolVersion', message: `expected ${SYNC_PROTOCOL_VERSION}` });
  }
  pushNonEmpty(issues, input, 'deviceId');
  pushNonEmpty(issues, input, 'shopId');

  if (!Array.isArray(input.mutations)) {
    issues.push({ field: 'mutations', message: 'must be an array' });
  } else {
    if (input.mutations.length === 0) {
      issues.push({ field: 'mutations', message: 'must contain at least 1 mutation' });
    }
    if (input.mutations.length > MAX_SYNC_BATCH_SIZE) {
      issues.push({ field: 'mutations', message: `cannot exceed ${MAX_SYNC_BATCH_SIZE} mutations` });
    }
    input.mutations.forEach((mut, idx) => {
      const res = syncMutationSchema.safeParse(mut);
      if (!res.ok) {
        for (const issue of res.issues) {
          issues.push({ field: `mutations[${idx}].${issue.field}`, message: issue.message });
        }
      } else {
        if (isNonEmptyString(input.shopId) && res.data.shopId !== input.shopId) {
          issues.push({ field: `mutations[${idx}].shopId`, message: 'must match batch shopId' });
        }
        if (isNonEmptyString(input.deviceId) && res.data.deviceId !== input.deviceId) {
          issues.push({ field: `mutations[${idx}].deviceId`, message: 'must match batch deviceId' });
        }
      }
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, data: input as unknown as SyncBatch };
});

export const MAX_PULL_LIMIT = 500;

export const pullRequestSchema: Schema<PullRequest> = createSchema<PullRequest>((input) => {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return { ok: false, issues: [{ field: '$', message: 'pull request must be an object' }] };
  }
  pushNonEmpty(issues, input, 'shopId');
  if (input.branchId !== undefined && !isNonEmptyString(input.branchId)) {
    issues.push({ field: 'branchId', message: 'must be a non-empty string when provided' });
  }
  if (input.cursor !== undefined && !isNonEmptyString(input.cursor)) {
    issues.push({ field: 'cursor', message: 'must be a non-empty string when provided' });
  }
  if (input.limit !== undefined) {
    if (!isPosInt(input.limit) || input.limit > MAX_PULL_LIMIT) {
      issues.push({ field: 'limit', message: `must be an integer between 1 and ${MAX_PULL_LIMIT}` });
    }
  }
  if (issues.length > 0) {
    return { ok: false, issues };
  }
  return { ok: true, data: input as unknown as PullRequest };
});
