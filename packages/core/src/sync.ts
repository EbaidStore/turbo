/**
 * Wire types shared by the phone, Windows POS, and server. The protocol is
 * intentionally small: each mutation is idempotent by opId and carries the
 * entity version the client edited (baseVersion) for conflict detection.
 */
export const SYNC_PROTOCOL_VERSION = 1 as const;

export type SyncProtocolVersion = typeof SYNC_PROTOCOL_VERSION;

export type SyncEntity =
  | 'device'
  | 'session'
  | 'order'
  | 'bill'
  | 'payment'
  | 'shift'
  | 'expense'
  | 'customer'
  | 'stock';

export type SyncOperation =
  | 'device.create'
  | 'device.update'
  | 'device.delete'
  | 'device.maintenance'
  | 'session.open'
  | 'session.pause'
  | 'session.resume'
  | 'session.extend'
  | 'session.transfer'
  | 'session.end'
  | 'order.create'
  | 'order.update'
  | 'order.pay'
  | 'bill.create'
  | 'payment.record'
  | 'shift.open'
  | 'shift.close'
  | 'expense.create'
  | 'customer.create'
  | 'customer.settle'
  | 'stock.adjust';

export const SYNC_ENTITIES: readonly SyncEntity[] = [
  'device', 'session', 'order', 'bill', 'payment', 'shift', 'expense', 'customer', 'stock',
];

export const SYNC_OPERATIONS: readonly SyncOperation[] = [
  'device.create', 'device.update', 'device.delete', 'device.maintenance',
  'session.open', 'session.pause', 'session.resume', 'session.extend', 'session.transfer', 'session.end',
  'order.create', 'order.update', 'order.pay', 'bill.create', 'payment.record',
  'shift.open', 'shift.close', 'expense.create', 'customer.create', 'customer.settle', 'stock.adjust',
];

export interface SyncMutation<TPayload = Record<string, unknown>> {
  protocolVersion: SyncProtocolVersion;
  /** Client-generated UUID; the server returns the same opId in the ack. */
  opId: string;
  shopId: string;
  branchId?: string;
  /** Stable installation id, not a phone number. */
  deviceId: string;
  entity: SyncEntity;
  entityId: string;
  operation: SyncOperation;
  /** Monotonic per deviceId; used to detect gaps and order replays. */
  clientSeq: number;
  /** Entity version the client edited; null for creates. */
  baseVersion: number | null;
  occurredAt: string;
  schemaVersion: number;
  payload: TPayload;
}

export type SyncAckStatus = 'applied' | 'duplicate' | 'conflict' | 'rejected';

export type SyncConflictReason =
  | 'version_mismatch'
  | 'already_ended'
  | 'device_busy'
  | 'shift_closed'
  | 'insufficient_stock'
  | 'validation';

export interface SyncConflict {
  entity: SyncEntity;
  entityId: string;
  reason: SyncConflictReason;
  clientBaseVersion: number | null;
  serverVersion: number;
  serverSnapshot?: Record<string, unknown>;
}

export interface SyncError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface SyncAck {
  opId: string;
  status: SyncAckStatus;
  serverAt: string;
  /** Present for applied, duplicate, and conflict responses when known. */
  serverVersion?: number;
  conflict?: SyncConflict;
  error?: SyncError;
}

export interface SyncBatch {
  protocolVersion: SyncProtocolVersion;
  deviceId: string;
  shopId: string;
  mutations: readonly SyncMutation[];
}

export interface PullRequest {
  shopId: string;
  branchId?: string;
  /** Opaque cursor from the previous PullResponse; omit for a full snapshot. */
  cursor?: string;
  limit?: number;
}

export interface PullResponse<TChange = Record<string, unknown>> {
  protocolVersion: SyncProtocolVersion;
  changes: readonly TChange[];
  nextCursor: string | null;
  hasMore: boolean;
  serverAt: string;
}

export interface ValidationIssue {
  field: string;
  message: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validates the sync envelope, not the domain payload. */
export function validateMutation(input: unknown): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  if (!isRecord(input)) {
    return [{ field: '$', message: 'mutation must be an object' }];
  }

  if (input.protocolVersion !== SYNC_PROTOCOL_VERSION) {
    issues.push({ field: 'protocolVersion', message: `expected ${SYNC_PROTOCOL_VERSION}` });
  }
  for (const field of ['opId', 'shopId', 'deviceId', 'entityId'] as const) {
    if (!isNonEmptyString(input[field])) {
      issues.push({ field, message: 'must be a non-empty string' });
    }
  }
  if (input.branchId !== undefined && !isNonEmptyString(input.branchId)) {
    issues.push({ field: 'branchId', message: 'must be a non-empty string when provided' });
  }
  if (!SYNC_ENTITIES.includes(input.entity as SyncEntity)) {
    issues.push({ field: 'entity', message: 'unknown entity' });
  }
  if (!SYNC_OPERATIONS.includes(input.operation as SyncOperation)) {
    issues.push({ field: 'operation', message: 'unknown operation' });
  }
  if (!Number.isInteger(input.clientSeq) || (input.clientSeq as number) < 1) {
    issues.push({ field: 'clientSeq', message: 'must be a positive integer' });
  }
  if (input.baseVersion !== null
    && (!Number.isInteger(input.baseVersion) || (input.baseVersion as number) < 0)) {
    issues.push({ field: 'baseVersion', message: 'must be null or a non-negative integer' });
  }
  if (!isNonEmptyString(input.occurredAt) || Number.isNaN(Date.parse(input.occurredAt))) {
    issues.push({ field: 'occurredAt', message: 'must be an ISO date string' });
  }
  if (!Number.isInteger(input.schemaVersion) || (input.schemaVersion as number) < 1) {
    issues.push({ field: 'schemaVersion', message: 'must be a positive integer' });
  }
  if (!isRecord(input.payload)) {
    issues.push({ field: 'payload', message: 'must be an object' });
  }

  return issues;
}

export function isSyncMutation(input: unknown): input is SyncMutation {
  return validateMutation(input).length === 0;
}
