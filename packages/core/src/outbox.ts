import {
  MAX_PULL_LIMIT,
  MAX_SYNC_BATCH_SIZE,
  pullRequestSchema,
  syncBatchSchema,
  syncMutationSchema,
} from './schema.ts';
import {
  SYNC_PROTOCOL_VERSION,
  type PullRequest,
  type PullResponse,
  type SyncAck,
  type SyncBatch,
  type SyncConflict,
  type SyncEntity,
  type SyncError,
  type SyncMutation,
  type SyncOperation,
} from './sync.ts';
import { toDate, type DateInput } from './time.ts';

export type OutboxEntryStatus = 'pending' | 'acked' | 'conflict' | 'rejected';

export interface OutboxEntry {
  mutation: SyncMutation;
  status: OutboxEntryStatus;
  attempts: number;
  enqueuedAt: string;
  nextRetryAt: string | null;
  ackedAt: string | null;
  lastError?: SyncError;
  conflict?: SyncConflict;
}

export interface OutboxDraft<TPayload = Record<string, unknown>> {
  opId: string;
  branchId?: string;
  entity: SyncEntity;
  entityId: string;
  operation: SyncOperation;
  baseVersion: number | null;
  occurredAt: string;
  schemaVersion?: number;
  payload: TPayload;
}

export interface OutboxSnapshot {
  shopId: string;
  deviceId: string;
  lastSeq: number;
  lastAckAt: string | null;
  entries: readonly OutboxEntry[];
}

export interface SyncHealth {
  status: 'ok' | 'warning' | 'error';
  pendingCount: number;
  ackedCount: number;
  conflictCount: number;
  rejectedCount: number;
  oldestPendingMinutes: number | null;
  lastAckAt: string | null;
}

export interface OutboxOptions {
  shopId: string;
  deviceId: string;
  initialSeq?: number;
  baseRetryMs?: number;
  maxRetryMs?: number;
}

export function computeBackoffMs(
  attempts: number,
  baseRetryMs = 1_000,
  maxRetryMs = 60_000,
): number {
  const exp = Math.max(0, attempts - 1);
  return Math.min(maxRetryMs, baseRetryMs * 2 ** exp);
}

/**
 * Local transactional-style outbox model.
 * Keeps every mutation until acknowledged by the server, preserves monotonic
 * per-device clientSeq, and schedules exponential backoff for retryable errors.
 */
export class OutboxQueue {
  readonly shopId: string;
  readonly deviceId: string;
  private readonly baseRetryMs: number;
  private readonly maxRetryMs: number;
  private lastSeq: number;
  private lastAckAt: string | null;
  private readonly entries: OutboxEntry[];

  constructor(options: OutboxOptions) {
    if (!options.shopId.trim() || !options.deviceId.trim()) {
      throw new RangeError('shopId and deviceId must be non-empty strings');
    }
    this.shopId = options.shopId;
    this.deviceId = options.deviceId;
    this.lastSeq = options.initialSeq ?? 0;
    this.baseRetryMs = options.baseRetryMs ?? 1_000;
    this.maxRetryMs = options.maxRetryMs ?? 60_000;
    this.lastAckAt = null;
    this.entries = [];
  }

  static fromSnapshot(
    snapshot: OutboxSnapshot,
    options: Omit<OutboxOptions, 'shopId' | 'deviceId' | 'initialSeq'> = {},
  ): OutboxQueue {
    const queue = new OutboxQueue({
      shopId: snapshot.shopId,
      deviceId: snapshot.deviceId,
      initialSeq: snapshot.lastSeq,
      ...options,
    });
    queue.lastAckAt = snapshot.lastAckAt;
    for (const entry of snapshot.entries) {
      queue.entries.push({ ...entry });
    }
    return queue;
  }

  enqueue<TPayload extends Record<string, unknown>>(
    draft: OutboxDraft<TPayload>,
    now: DateInput = new Date(),
  ): OutboxEntry {
    const existing = this.entries.find((e) => e.mutation.opId === draft.opId);
    if (existing) {
      return existing;
    }

    const nextSeq = this.lastSeq + 1;
    const candidate: SyncMutation<TPayload> = {
      protocolVersion: SYNC_PROTOCOL_VERSION,
      opId: draft.opId,
      shopId: this.shopId,
      ...(draft.branchId !== undefined ? { branchId: draft.branchId } : {}),
      deviceId: this.deviceId,
      entity: draft.entity,
      entityId: draft.entityId,
      operation: draft.operation,
      clientSeq: nextSeq,
      baseVersion: draft.baseVersion,
      occurredAt: draft.occurredAt,
      schemaVersion: draft.schemaVersion ?? 1,
      payload: draft.payload,
    };

    const validated = syncMutationSchema.parse(candidate);
    this.lastSeq = nextSeq;

    const entry: OutboxEntry = {
      mutation: validated,
      status: 'pending',
      attempts: 0,
      enqueuedAt: toDate(now).toISOString(),
      nextRetryAt: null,
      ackedAt: null,
    };
    this.entries.push(entry);
    return entry;
  }

  /**
   * Returns a batch of pending mutations ready to send.
   * Preserves strict clientSeq ordering: if an earlier sequence is waiting on
   * backoff, later sequences are held back unless `force` is true to avoid gaps.
   */
  peekBatch(
    options: { limit?: number; now?: DateInput; force?: boolean } = {},
  ): SyncBatch | null {
    const limit = Math.min(options.limit ?? MAX_SYNC_BATCH_SIZE, MAX_SYNC_BATCH_SIZE);
    const nowMs = toDate(options.now ?? new Date()).getTime();
    const pending = this.entries
      .filter((e) => e.status === 'pending')
      .sort((a, b) => a.mutation.clientSeq - b.mutation.clientSeq);

    const ready: SyncMutation[] = [];
    for (const entry of pending) {
      if (ready.length >= limit) break;
      const due = entry.nextRetryAt === null || Date.parse(entry.nextRetryAt) <= nowMs;
      if (!due && !options.force) {
        break;
      }
      ready.push(entry.mutation);
    }

    if (ready.length === 0) return null;
    return {
      protocolVersion: SYNC_PROTOCOL_VERSION,
      deviceId: this.deviceId,
      shopId: this.shopId,
      mutations: ready,
    };
  }

  applyAcks(acks: readonly SyncAck[], now: DateInput = new Date()): void {
    const nowIso = toDate(now).toISOString();
    const nowMs = toDate(now).getTime();

    for (const ack of acks) {
      const entry = this.entries.find((e) => e.mutation.opId === ack.opId);
      if (!entry) continue;

      if (ack.status === 'applied' || ack.status === 'duplicate') {
        entry.status = 'acked';
        entry.ackedAt = ack.serverAt || nowIso;
        entry.nextRetryAt = null;
        delete entry.lastError;
        delete entry.conflict;
        this.lastAckAt = entry.ackedAt;
      } else if (ack.status === 'conflict') {
        entry.status = 'conflict';
        entry.attempts += 1;
        entry.nextRetryAt = null;
        if (ack.conflict) entry.conflict = ack.conflict;
      } else if (ack.status === 'rejected') {
        entry.attempts += 1;
        if (ack.error) entry.lastError = ack.error;
        if (ack.error?.retryable) {
          const delayMs = computeBackoffMs(entry.attempts, this.baseRetryMs, this.maxRetryMs);
          entry.status = 'pending';
          entry.nextRetryAt = new Date(nowMs + delayMs).toISOString();
        } else {
          entry.status = 'rejected';
          entry.nextRetryAt = null;
        }
      }
    }
  }

  /** Removes acked entries older than the retention cutoff (never deletes pending/conflict). */
  pruneAcked(olderThan: DateInput): number {
    const cutoffMs = toDate(olderThan).getTime();
    let removed = 0;
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const entry = this.entries[i];
      if (entry && entry.status === 'acked' && entry.ackedAt !== null) {
        if (Date.parse(entry.ackedAt) < cutoffMs) {
          this.entries.splice(i, 1);
          removed += 1;
        }
      }
    }
    return removed;
  }

  getEntries(status?: OutboxEntryStatus): readonly OutboxEntry[] {
    if (!status) return [...this.entries];
    return this.entries.filter((e) => e.status === status);
  }

  getHealth(now: DateInput = new Date()): SyncHealth {
    const nowMs = toDate(now).getTime();
    let pendingCount = 0;
    let ackedCount = 0;
    let conflictCount = 0;
    let rejectedCount = 0;
    let oldestPendingMs: number | null = null;

    for (const entry of this.entries) {
      switch (entry.status) {
        case 'pending': {
          pendingCount += 1;
          const enqueuedMs = Date.parse(entry.enqueuedAt);
          if (oldestPendingMs === null || enqueuedMs < oldestPendingMs) {
            oldestPendingMs = enqueuedMs;
          }
          break;
        }
        case 'acked': ackedCount += 1; break;
        case 'conflict': conflictCount += 1; break;
        case 'rejected': rejectedCount += 1; break;
      }
    }

    const oldestPendingMinutes = oldestPendingMs === null
      ? null
      : Math.max(0, Math.floor((nowMs - oldestPendingMs) / 60_000));

    let status: SyncHealth['status'] = 'ok';
    if (
      conflictCount > 0
      || rejectedCount > 0
      || (oldestPendingMinutes !== null && oldestPendingMinutes >= 30)
    ) {
      status = 'error';
    } else if (
      pendingCount > 0
      && (oldestPendingMinutes !== null && oldestPendingMinutes >= 10)
    ) {
      status = 'warning';
    }

    return {
      status,
      pendingCount,
      ackedCount,
      conflictCount,
      rejectedCount,
      oldestPendingMinutes,
      lastAckAt: this.lastAckAt,
    };
  }

  exportSnapshot(): OutboxSnapshot {
    return {
      shopId: this.shopId,
      deviceId: this.deviceId,
      lastSeq: this.lastSeq,
      lastAckAt: this.lastAckAt,
      entries: this.entries.map((e) => ({ ...e })),
    };
  }
}

export interface ClockSkewAssessment {
  skewMinutes: number;
  severity: 'ok' | 'warning' | 'block_new_sessions';
}

/**
 * Evaluates device vs server clock drift (docs/04-architecture.md §4.7):
 * - > 10 min: warn staff
 * - > 120 min: require sync/time check before opening new sessions
 */
export function evaluateClockSkew(
  clientNow: DateInput,
  serverNow: DateInput,
): ClockSkewAssessment {
  const diffMs = Math.abs(toDate(clientNow).getTime() - toDate(serverNow).getTime());
  const skewMinutes = Math.round(diffMs / 60_000);
  if (diffMs > 120 * 60_000) {
    return { skewMinutes, severity: 'block_new_sessions' };
  }
  if (diffMs > 10 * 60_000) {
    return { skewMinutes, severity: 'warning' };
  }
  return { skewMinutes, severity: 'ok' };
}

export interface SyncEntityRecord {
  entity: SyncEntity;
  entityId: string;
  shopId: string;
  version: number;
  deleted: boolean;
  data: Record<string, unknown>;
}

export interface SyncChangeRecord {
  serverSeq: number;
  shopId: string;
  branchId?: string;
  entity: SyncEntity;
  entityId: string;
  op: 'upsert' | 'delete';
  version: number;
  payload: Record<string, unknown>;
  changedAt: string;
}

/**
 * Reference in-memory sync processor implementing idempotency, sequence gap
 * checks, conflict detection, and change-log pull cursors.
 */
export class InMemorySyncProcessor {
  private serverSeq = 0;
  private readonly processedOps = new Map<string, SyncAck>();
  private readonly deviceLastSeq = new Map<string, number>();
  private readonly entities = new Map<string, SyncEntityRecord>();
  private readonly activeDeviceSessions = new Map<string, string>();
  private readonly changes: SyncChangeRecord[] = [];

  private entityKey(shopId: string, entity: SyncEntity, entityId: string): string {
    return `${shopId}:${entity}:${entityId}`;
  }

  private deviceKey(shopId: string, deviceId: string): string {
    return `${shopId}:${deviceId}`;
  }

  pushBatch(rawBatch: unknown, serverNow: DateInput = new Date()): SyncAck[] {
    const batch = syncBatchSchema.parse(rawBatch);
    const serverAt = toDate(serverNow).toISOString();
    const acks: SyncAck[] = [];

    for (const mutation of batch.mutations) {
      acks.push(this.processMutation(mutation, serverAt));
    }
    return acks;
  }

  private processMutation(mutation: SyncMutation, serverAt: string): SyncAck {
    const opKey = `${mutation.shopId}:${mutation.opId}`;
    const existingAck = this.processedOps.get(opKey);
    if (existingAck) {
      return {
        ...existingAck,
        status: 'duplicate',
        serverAt,
      };
    }

    const dKey = this.deviceKey(mutation.shopId, mutation.deviceId);
    const lastSeq = this.deviceLastSeq.get(dKey) ?? 0;

    if (mutation.clientSeq > lastSeq + 1) {
      return {
        opId: mutation.opId,
        status: 'rejected',
        serverAt,
        error: {
          code: 'seq_gap',
          message: `Expected clientSeq ${lastSeq + 1}, got ${mutation.clientSeq}`,
          retryable: true,
        },
      };
    }

    if (mutation.clientSeq <= lastSeq) {
      return {
        opId: mutation.opId,
        status: 'rejected',
        serverAt,
        error: {
          code: 'stale_seq',
          message: `clientSeq ${mutation.clientSeq} already processed (lastSeq=${lastSeq})`,
          retryable: false,
        },
      };
    }

    const eKey = this.entityKey(mutation.shopId, mutation.entity, mutation.entityId);
    const current = this.entities.get(eKey);

    const conflict = this.detectConflict(mutation, current);
    if (conflict) {
      // Advance device seq even on domain conflict so subsequent ops aren't stuck in a gap.
      this.deviceLastSeq.set(dKey, mutation.clientSeq);
      const ack: SyncAck = {
        opId: mutation.opId,
        status: 'conflict',
        serverAt,
        ...(current ? { serverVersion: current.version } : {}),
        conflict,
      };
      this.processedOps.set(opKey, ack);
      return ack;
    }

    // Second session.end on an already ended session is idempotent duplicate.
    if (mutation.operation === 'session.end' && current?.data.status === 'ended') {
      this.deviceLastSeq.set(dKey, mutation.clientSeq);
      const ack: SyncAck = {
        opId: mutation.opId,
        status: 'duplicate',
        serverAt,
        serverVersion: current.version,
      };
      this.processedOps.set(opKey, ack);
      return ack;
    }

    const nextVersion = (current?.version ?? 0) + 1;
    const isDelete = mutation.operation === 'device.delete';
    const nextData = this.mergeEntityData(mutation, current?.data ?? {});

    const updated: SyncEntityRecord = {
      entity: mutation.entity,
      entityId: mutation.entityId,
      shopId: mutation.shopId,
      version: nextVersion,
      deleted: isDelete,
      data: nextData,
    };
    this.entities.set(eKey, updated);
    this.updateSessionDeviceLock(mutation, current?.data);

    this.serverSeq += 1;
    this.changes.push({
      serverSeq: this.serverSeq,
      shopId: mutation.shopId,
      ...(mutation.branchId !== undefined ? { branchId: mutation.branchId } : {}),
      entity: mutation.entity,
      entityId: mutation.entityId,
      op: isDelete ? 'delete' : 'upsert',
      version: nextVersion,
      payload: nextData,
      changedAt: serverAt,
    });

    this.deviceLastSeq.set(dKey, mutation.clientSeq);
    const ack: SyncAck = {
      opId: mutation.opId,
      status: 'applied',
      serverAt,
      serverVersion: nextVersion,
    };
    this.processedOps.set(opKey, ack);
    return ack;
  }

  private detectConflict(
    mutation: SyncMutation,
    current: SyncEntityRecord | undefined,
  ): SyncConflict | null {
    if (mutation.operation === 'session.open') {
      const targetDevice = String(mutation.payload.deviceId);
      const activeKey = `${mutation.shopId}:${targetDevice}`;
      const existingSessionId = this.activeDeviceSessions.get(activeKey);
      if (existingSessionId && existingSessionId !== mutation.entityId) {
        return {
          entity: 'session',
          entityId: mutation.entityId,
          reason: 'device_busy',
          clientBaseVersion: mutation.baseVersion,
          serverVersion: current?.version ?? 0,
          serverSnapshot: { activeSessionId: existingSessionId, deviceId: targetDevice },
        };
      }
    }

    if (mutation.operation === 'session.end' && current?.data.status === 'ended') {
      return null;
    }

    if (
      mutation.entity === 'session'
      && mutation.operation !== 'session.open'
      && mutation.operation !== 'session.end'
      && current?.data.status === 'ended'
    ) {
      return {
        entity: 'session',
        entityId: mutation.entityId,
        reason: 'already_ended',
        clientBaseVersion: mutation.baseVersion,
        serverVersion: current.version,
        serverSnapshot: { ...current.data },
      };
    }

    if (mutation.operation === 'shift.close' && current?.data.status === 'closed') {
      return {
        entity: 'shift',
        entityId: mutation.entityId,
        reason: 'shift_closed',
        clientBaseVersion: mutation.baseVersion,
        serverVersion: current.version,
        serverSnapshot: { ...current.data },
      };
    }

    const currentVersion = current?.version ?? null;
    if (mutation.baseVersion === null) {
      if (current !== undefined) {
        return {
          entity: mutation.entity,
          entityId: mutation.entityId,
          reason: 'version_mismatch',
          clientBaseVersion: null,
          serverVersion: current.version,
          serverSnapshot: { ...current.data },
        };
      }
      return null;
    }

    if (currentVersion === null || mutation.baseVersion !== currentVersion) {
      return {
        entity: mutation.entity,
        entityId: mutation.entityId,
        reason: 'version_mismatch',
        clientBaseVersion: mutation.baseVersion,
        serverVersion: currentVersion ?? 0,
        ...(current ? { serverSnapshot: { ...current.data } } : {}),
      };
    }

    return null;
  }

  private mergeEntityData(
    mutation: SyncMutation,
    previous: Record<string, unknown>,
  ): Record<string, unknown> {
    const merged: Record<string, unknown> = {
      ...previous,
      ...mutation.payload,
      lastOperation: mutation.operation,
      updatedAt: mutation.occurredAt,
    };

    if (mutation.operation === 'session.open' || mutation.operation === 'session.resume') {
      merged.status = 'active';
    } else if (mutation.operation === 'session.pause') {
      merged.status = 'paused';
    } else if (mutation.operation === 'session.end') {
      merged.status = 'ended';
    } else if (mutation.operation === 'shift.open') {
      merged.status = 'open';
    } else if (mutation.operation === 'shift.close') {
      merged.status = 'closed';
    }

    return merged;
  }

  private updateSessionDeviceLock(
    mutation: SyncMutation,
    previousData?: Record<string, unknown>,
  ): void {
    if (mutation.operation === 'session.open') {
      const deviceId = String(mutation.payload.deviceId);
      this.activeDeviceSessions.set(`${mutation.shopId}:${deviceId}`, mutation.entityId);
    } else if (mutation.operation === 'session.transfer') {
      const fromDeviceId = String(mutation.payload.fromDeviceId);
      const toDeviceId = String(mutation.payload.toDeviceId);
      this.activeDeviceSessions.delete(`${mutation.shopId}:${fromDeviceId}`);
      this.activeDeviceSessions.set(`${mutation.shopId}:${toDeviceId}`, mutation.entityId);
    } else if (mutation.operation === 'session.end') {
      const deviceId = previousData?.deviceId;
      if (typeof deviceId === 'string') {
        this.activeDeviceSessions.delete(`${mutation.shopId}:${deviceId}`);
      }
    }
  }

  pull(
    rawRequest: PullRequest,
    serverNow: DateInput = new Date(),
  ): PullResponse<SyncChangeRecord> {
    const req = pullRequestSchema.parse(rawRequest);
    const cursorSeq = req.cursor ? Number.parseInt(req.cursor, 10) : 0;
    if (!Number.isInteger(cursorSeq) || cursorSeq < 0) {
      throw new RangeError('cursor must be a non-negative integer string');
    }
    const limit = Math.min(req.limit ?? MAX_PULL_LIMIT, MAX_PULL_LIMIT);

    const matching = this.changes.filter((c) => {
      if (c.shopId !== req.shopId) return false;
      if (req.branchId !== undefined && c.branchId !== req.branchId) return false;
      return c.serverSeq > cursorSeq;
    });

    const page = matching.slice(0, limit);
    const last = page.at(-1);
    return {
      protocolVersion: SYNC_PROTOCOL_VERSION,
      changes: page,
      nextCursor: last ? String(last.serverSeq) : (req.cursor ?? null),
      hasMore: matching.length > page.length,
      serverAt: toDate(serverNow).toISOString(),
    };
  }

  getEntity(
    shopId: string,
    entity: SyncEntity,
    entityId: string,
  ): SyncEntityRecord | undefined {
    return this.entities.get(this.entityKey(shopId, entity, entityId));
  }
}
