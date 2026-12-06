import { createHash, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import {
  MAX_PULL_LIMIT,
  SYNC_PROTOCOL_VERSION,
  activeMinutes,
  calculateBill,
  calculateExpectedCash,
  calculateSessionCharge,
  dueMinor,
  pullRequestSchema,
  reconcileShift,
  syncBatchSchema,
  toDate,
  type BillTotals,
  type CurrencyCode,
  type DateInput,
  type PullRequest,
  type PullResponse,
  type Role,
  type SessionCharge,
  type ShiftCashSummary,
  type ShiftPayment,
  type ShiftReconciliation,
  type SyncAck,
  type SyncConflict,
  type SyncEntity,
  type SyncMutation,
  type TenderMethod,
} from '../../../packages/core/src/index.ts';
import { hashPin, verifyPin } from './auth.ts';

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface ShopRecord {
  id: string;
  name: string;
  currency: CurrencyCode;
  timezone: string;
  trialEndsAt: string;
  createdAt: string;
}

export interface UserRecord {
  id: string;
  shopId: string;
  name: string;
  phone: string;
  role: Role;
  createdAt: string;
}

export interface SyncChangeRow {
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

export interface DeviceSnapshot {
  id: string;
  name: string;
  kind: string;
  ratePerHourMinor: number;
  zone: string;
  inMaintenance: boolean;
  version: number;
}

export interface ActiveSessionSnapshot {
  id: string;
  deviceId: string;
  mode: 'open' | 'package';
  status: 'active' | 'paused';
  startedAt: string;
  pausedAt: string | null;
  pausedMs: number;
  elapsedMinutes: number;
  estimatedCharge: SessionCharge;
  version: number;
}

export interface ShopOverview {
  shop: ShopRecord;
  asOf: string;
  devices: DeviceSnapshot[];
  activeSessions: ActiveSessionSnapshot[];
  openShiftsCount: number;
  recentBillsCount: number;
}

export interface SessionBillCalculation {
  sessionId: string;
  charge: SessionCharge;
  bill: BillTotals;
  paidMinor: number;
  dueMinor: number;
}

const SCHEMA_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS shops (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'EGP',
  timezone TEXT NOT NULL DEFAULT 'Africa/Cairo',
  trial_ends_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  name TEXT NOT NULL,
  phone TEXT NOT NULL,
  role TEXT NOT NULL,
  pin_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(shop_id, phone)
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  branch_id TEXT,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  rate_per_hour_minor INTEGER NOT NULL,
  zone TEXT NOT NULL DEFAULT '',
  in_maintenance INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, id)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  branch_id TEXT,
  device_id TEXT NOT NULL,
  mode TEXT NOT NULL,
  status TEXT NOT NULL,
  rate_per_hour_minor INTEGER NOT NULL,
  planned_minutes INTEGER,
  package_price_minor INTEGER,
  extra_price_minor INTEGER NOT NULL DEFAULT 0,
  players INTEGER NOT NULL DEFAULT 1,
  started_at TEXT NOT NULL,
  paused_at TEXT,
  paused_ms INTEGER NOT NULL DEFAULT 0,
  ended_at TEXT,
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_active_device
  ON sessions(shop_id, device_id, status);

CREATE TABLE IF NOT EXISTS bills (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  branch_id TEXT,
  session_id TEXT,
  bill_number TEXT NOT NULL,
  time_minor INTEGER NOT NULL,
  orders_minor INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  service_minor INTEGER NOT NULL DEFAULT 0,
  tax_minor INTEGER NOT NULL DEFAULT 0,
  total_minor INTEGER NOT NULL,
  paid_minor INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'open',
  version INTEGER NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, id),
  UNIQUE (shop_id, bill_number)
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  bill_id TEXT NOT NULL,
  shift_id TEXT,
  method TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  customer_id TEXT,
  paid_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, id)
);

CREATE TABLE IF NOT EXISTS shifts (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  branch_id TEXT,
  cashier_id TEXT NOT NULL,
  status TEXT NOT NULL,
  opening_float_minor INTEGER NOT NULL,
  expected_cash_minor INTEGER,
  counted_cash_minor INTEGER,
  variance_minor INTEGER,
  note TEXT,
  opened_at TEXT NOT NULL,
  closed_at TEXT,
  version INTEGER NOT NULL,
  PRIMARY KEY (shop_id, id)
);

CREATE TABLE IF NOT EXISTS expenses (
  id TEXT NOT NULL,
  shop_id TEXT NOT NULL REFERENCES shops(id),
  shift_id TEXT NOT NULL,
  amount_minor INTEGER NOT NULL,
  description TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, id)
);

CREATE TABLE IF NOT EXISTS sync_events (
  shop_id TEXT NOT NULL,
  op_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  client_seq INTEGER NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  operation TEXT NOT NULL,
  ack_json TEXT NOT NULL,
  received_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, op_id),
  UNIQUE (shop_id, device_id, client_seq)
);

CREATE TABLE IF NOT EXISTS sync_device_cursors (
  shop_id TEXT NOT NULL,
  device_id TEXT NOT NULL,
  last_seq INTEGER NOT NULL,
  PRIMARY KEY (shop_id, device_id)
);

CREATE TABLE IF NOT EXISTS sync_changes (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  shop_id TEXT NOT NULL,
  branch_id TEXT,
  entity TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  op TEXT NOT NULL,
  version INTEGER NOT NULL,
  payload_json TEXT NOT NULL,
  changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_changes_shop_seq
  ON sync_changes(shop_id, seq);

CREATE TABLE IF NOT EXISTS idempotency_batches (
  shop_id TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  request_hash TEXT NOT NULL,
  response_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (shop_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  shop_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT NOT NULL,
  reason TEXT,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
`;

function sha256Json(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function asStr(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asOptStr(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asNum(value: unknown, fallback = 0): number {
  return typeof value === 'number' ? value : fallback;
}

function asOptNum(value: unknown): number | null {
  return typeof value === 'number' ? value : null;
}

/**
 * Persistent SQLite store for the Shift backend spike.
 * Enforces shop-level tenant isolation, idempotent sync, and @shifter/core rules.
 */
export class ShifterSqliteStore {
  readonly db: DatabaseSync;

  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.db.exec(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  private runInTx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback failure if connection closed
      }
      throw err;
    }
  }

  registerShop(input: {
    shopName: string;
    ownerName: string;
    phone: string;
    pin: string;
    currency?: CurrencyCode;
    timezone?: string;
    now?: DateInput;
  }): { shop: ShopRecord; owner: UserRecord } {
    if (!input.shopName.trim() || !input.ownerName.trim() || !input.phone.trim() || input.pin.trim().length < 4) {
      throw new ApiError(400, 'validation_error', 'shopName, ownerName, phone and pin (>=4 chars) are required');
    }

    const nowDate = toDate(input.now ?? new Date());
    const createdAt = nowDate.toISOString();
    const trialEndsAt = new Date(nowDate.getTime() + 14 * 86_400_000).toISOString();
    const shopId = randomUUID();
    const ownerId = randomUUID();
    const currency: CurrencyCode = input.currency ?? 'EGP';
    const timezone = input.timezone ?? 'Africa/Cairo';
    const pinHash = hashPin(input.pin);

    return this.runInTx(() => {
      this.db.prepare(
        `INSERT INTO shops (id, name, currency, timezone, trial_ends_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(shopId, input.shopName.trim(), currency, timezone, trialEndsAt, createdAt);

      this.db.prepare(
        `INSERT INTO users (id, shop_id, name, phone, role, pin_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(ownerId, shopId, input.ownerName.trim(), input.phone.trim(), 'owner', pinHash, createdAt);

      this.recordAudit(shopId, ownerId, 'shop.registered', 'shop', shopId, null, {
        name: input.shopName.trim(),
        currency,
      }, createdAt);

      return {
        shop: { id: shopId, name: input.shopName.trim(), currency, timezone, trialEndsAt, createdAt },
        owner: { id: ownerId, shopId, name: input.ownerName.trim(), phone: input.phone.trim(), role: 'owner', createdAt },
      };
    });
  }

  createUser(input: {
    shopId: string;
    actorId: string;
    name: string;
    phone: string;
    role: Role;
    pin: string;
    now?: DateInput;
  }): UserRecord {
    if (!input.name.trim() || !input.phone.trim() || input.pin.trim().length < 4) {
      throw new ApiError(400, 'validation_error', 'name, phone and pin (>=4 chars) are required');
    }
    const existing = this.db
      .prepare('SELECT id FROM users WHERE shop_id = ? AND phone = ?')
      .get(input.shopId, input.phone.trim());
    if (existing) {
      throw new ApiError(409, 'duplicate_phone', 'Phone already registered in this shop');
    }

    const userId = randomUUID();
    const createdAt = toDate(input.now ?? new Date()).toISOString();
    const pinHash = hashPin(input.pin);

    return this.runInTx(() => {
      this.db.prepare(
        `INSERT INTO users (id, shop_id, name, phone, role, pin_hash, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).run(userId, input.shopId, input.name.trim(), input.phone.trim(), input.role, pinHash, createdAt);

      this.recordAudit(input.shopId, input.actorId, 'user.created', 'user', userId, null, {
        role: input.role,
        phone: input.phone.trim(),
      }, createdAt);

      return {
        id: userId,
        shopId: input.shopId,
        name: input.name.trim(),
        phone: input.phone.trim(),
        role: input.role,
        createdAt,
      };
    });
  }

  authenticateUser(input: {
    shopId: string;
    phone: string;
    pin: string;
  }): UserRecord {
    const row = this.db
      .prepare(
        `SELECT id, shop_id, name, phone, role, pin_hash, created_at
         FROM users WHERE shop_id = ? AND phone = ?`,
      )
      .get(input.shopId, input.phone.trim());

    if (!row || !verifyPin(input.pin, asStr(row.pin_hash))) {
      throw new ApiError(401, 'invalid_credentials', 'Invalid shop, phone, or PIN');
    }

    return {
      id: asStr(row.id),
      shopId: asStr(row.shop_id),
      name: asStr(row.name),
      phone: asStr(row.phone),
      role: asStr(row.role) as Role,
      createdAt: asStr(row.created_at),
    };
  }

  pushSyncBatch(
    authShopId: string,
    actorId: string,
    rawBatch: unknown,
    options: { idempotencyKey?: string; now?: DateInput } = {},
  ): SyncAck[] {
    const batch = syncBatchSchema.parse(rawBatch);
    if (batch.shopId !== authShopId) {
      throw new ApiError(403, 'tenant_mismatch', 'Cannot push mutations for another shop');
    }

    const serverAt = toDate(options.now ?? new Date()).toISOString();
    const requestHash = sha256Json(batch);

    return this.runInTx(() => {
      if (options.idempotencyKey) {
        const cached = this.db
          .prepare(
            `SELECT request_hash, response_json
             FROM idempotency_batches WHERE shop_id = ? AND idempotency_key = ?`,
          )
          .get(authShopId, options.idempotencyKey);
        if (cached) {
          if (asStr(cached.request_hash) !== requestHash) {
            throw new ApiError(409, 'idempotency_conflict', 'Idempotency-Key reused with different payload');
          }
          return JSON.parse(asStr(cached.response_json)) as SyncAck[];
        }
      }

      const acks: SyncAck[] = [];
      for (const mutation of batch.mutations) {
        acks.push(this.processMutation(mutation, actorId, serverAt));
      }

      if (options.idempotencyKey) {
        this.db.prepare(
          `INSERT INTO idempotency_batches (shop_id, idempotency_key, request_hash, response_json, created_at)
           VALUES (?, ?, ?, ?, ?)`,
        ).run(authShopId, options.idempotencyKey, requestHash, JSON.stringify(acks), serverAt);
      }

      return acks;
    });
  }

  private processMutation(
    mutation: SyncMutation,
    actorId: string,
    serverAt: string,
  ): SyncAck {
    const existing = this.db
      .prepare('SELECT ack_json FROM sync_events WHERE shop_id = ? AND op_id = ?')
      .get(mutation.shopId, mutation.opId);
    if (existing) {
      const prior = JSON.parse(asStr(existing.ack_json)) as SyncAck;
      return {
        ...prior,
        status: 'duplicate',
        serverAt,
      };
    }

    const cursorRow = this.db
      .prepare('SELECT last_seq FROM sync_device_cursors WHERE shop_id = ? AND device_id = ?')
      .get(mutation.shopId, mutation.deviceId);
    const lastSeq = cursorRow ? asNum(cursorRow.last_seq) : 0;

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

    const applied = this.applyDomainMutation(mutation, actorId, serverAt);
    this.upsertDeviceCursor(mutation.shopId, mutation.deviceId, mutation.clientSeq);
    this.db.prepare(
      `INSERT INTO sync_events (shop_id, op_id, device_id, client_seq, entity, entity_id, operation, ack_json, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      mutation.shopId,
      mutation.opId,
      mutation.deviceId,
      mutation.clientSeq,
      mutation.entity,
      mutation.entityId,
      mutation.operation,
      JSON.stringify(applied),
      serverAt,
    );

    return applied;
  }

  private upsertDeviceCursor(shopId: string, deviceId: string, seq: number): void {
    this.db.prepare(
      `INSERT INTO sync_device_cursors (shop_id, device_id, last_seq)
       VALUES (?, ?, ?)
       ON CONFLICT(shop_id, device_id) DO UPDATE SET last_seq = excluded.last_seq`,
    ).run(shopId, deviceId, seq);
  }

  private appendSyncChange(
    mutation: SyncMutation,
    op: 'upsert' | 'delete',
    version: number,
    payload: Record<string, unknown>,
    changedAt: string,
  ): void {
    this.db.prepare(
      `INSERT INTO sync_changes (shop_id, branch_id, entity, entity_id, op, version, payload_json, changed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      mutation.shopId,
      mutation.branchId ?? null,
      mutation.entity,
      mutation.entityId,
      op,
      version,
      JSON.stringify(payload),
      changedAt,
    );
  }

  private recordAudit(
    shopId: string,
    actorId: string,
    action: string,
    entityType: string,
    entityId: string,
    reason: string | null,
    payload: Record<string, unknown>,
    createdAt: string,
  ): void {
    this.db.prepare(
      `INSERT INTO audit_logs (id, shop_id, actor_id, action, entity_type, entity_id, reason, payload_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      randomUUID(),
      shopId,
      actorId,
      action,
      entityType,
      entityId,
      reason,
      JSON.stringify(payload),
      createdAt,
    );
  }

  private makeConflictAck(
    mutation: SyncMutation,
    serverAt: string,
    conflict: SyncConflict,
    serverVersion?: number,
  ): SyncAck {
    return {
      opId: mutation.opId,
      status: 'conflict',
      serverAt,
      ...(serverVersion !== undefined ? { serverVersion } : {}),
      conflict,
    };
  }

  private applyDomainMutation(
    mutation: SyncMutation,
    actorId: string,
    serverAt: string,
  ): SyncAck {
    const p = mutation.payload;
    const shopId = mutation.shopId;
    const id = mutation.entityId;

    switch (mutation.entity) {
      case 'device': {
        const existing = this.db
          .prepare('SELECT * FROM devices WHERE shop_id = ? AND id = ?')
          .get(shopId, id);
        const currentVer = existing ? asNum(existing.version) : null;
        if (mutation.baseVersion !== currentVer) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'device',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
            ...(existing ? { serverSnapshot: existing } : {}),
          }, currentVer ?? 0);
        }
        const nextVer = (currentVer ?? 0) + 1;

        if (mutation.operation === 'device.create') {
          this.db.prepare(
            `INSERT INTO devices (id, shop_id, branch_id, name, kind, rate_per_hour_minor, zone, in_maintenance, deleted, version, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
          ).run(
            id,
            shopId,
            mutation.branchId ?? null,
            asStr(p.name),
            asStr(p.kind),
            asNum(p.ratePerHourMinor),
            asStr(p.zone),
            nextVer,
            serverAt,
          );
          this.appendSyncChange(mutation, 'upsert', nextVer, p, serverAt);
        } else if (mutation.operation === 'device.update') {
          this.db.prepare(
            `UPDATE devices
             SET name = ?, kind = ?, rate_per_hour_minor = ?, zone = ?, version = ?, updated_at = ?
             WHERE shop_id = ? AND id = ?`,
          ).run(
            p.name !== undefined ? asStr(p.name) : asStr(existing?.name),
            p.kind !== undefined ? asStr(p.kind) : asStr(existing?.kind),
            p.ratePerHourMinor !== undefined ? asNum(p.ratePerHourMinor) : asNum(existing?.rate_per_hour_minor),
            p.zone !== undefined ? asStr(p.zone) : asStr(existing?.zone),
            nextVer,
            serverAt,
            shopId,
            id,
          );
          this.appendSyncChange(mutation, 'upsert', nextVer, p, serverAt);
        } else if (mutation.operation === 'device.maintenance') {
          this.db.prepare(
            `UPDATE devices SET in_maintenance = ?, version = ?, updated_at = ? WHERE shop_id = ? AND id = ?`,
          ).run(p.inMaintenance ? 1 : 0, nextVer, serverAt, shopId, id);
          this.appendSyncChange(mutation, 'upsert', nextVer, p, serverAt);
        } else if (mutation.operation === 'device.delete') {
          this.db.prepare(
            `UPDATE devices SET deleted = 1, version = ?, updated_at = ? WHERE shop_id = ? AND id = ?`,
          ).run(nextVer, serverAt, shopId, id);
          this.appendSyncChange(mutation, 'delete', nextVer, p, serverAt);
        }
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
      }

      case 'session': {
        const existing = this.db
          .prepare('SELECT * FROM sessions WHERE shop_id = ? AND id = ?')
          .get(shopId, id);
        const currentVer = existing ? asNum(existing.version) : null;

        if (mutation.operation === 'session.open') {
          const targetDeviceId = asStr(p.deviceId);
          const deviceRow = this.db
            .prepare('SELECT in_maintenance, deleted FROM devices WHERE shop_id = ? AND id = ?')
            .get(shopId, targetDeviceId);
          if (deviceRow && (asNum(deviceRow.in_maintenance) === 1 || asNum(deviceRow.deleted) === 1)) {
            return this.makeConflictAck(mutation, serverAt, {
              entity: 'session',
              entityId: id,
              reason: 'validation',
              clientBaseVersion: mutation.baseVersion,
              serverVersion: currentVer ?? 0,
              serverSnapshot: { deviceId: targetDeviceId, inMaintenance: true },
            }, currentVer ?? 0);
          }

          const busy = this.db
            .prepare(
              `SELECT id FROM sessions
               WHERE shop_id = ? AND device_id = ? AND status IN ('active', 'paused') AND id != ?`,
            )
            .get(shopId, targetDeviceId, id);
          if (busy) {
            return this.makeConflictAck(mutation, serverAt, {
              entity: 'session',
              entityId: id,
              reason: 'device_busy',
              clientBaseVersion: mutation.baseVersion,
              serverVersion: currentVer ?? 0,
              serverSnapshot: { activeSessionId: asStr(busy.id), deviceId: targetDeviceId },
            }, currentVer ?? 0);
          }
          if (mutation.baseVersion !== currentVer) {
            return this.makeConflictAck(mutation, serverAt, {
              entity: 'session',
              entityId: id,
              reason: 'version_mismatch',
              clientBaseVersion: mutation.baseVersion,
              serverVersion: currentVer ?? 0,
              ...(existing ? { serverSnapshot: existing } : {}),
            }, currentVer ?? 0);
          }

          const nextVer = 1;
          this.db.prepare(
            `INSERT INTO sessions (
              id, shop_id, branch_id, device_id, mode, status, rate_per_hour_minor,
              planned_minutes, package_price_minor, extra_price_minor, players,
              started_at, paused_at, paused_ms, ended_at, version, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, 0, ?, ?, NULL, 0, NULL, ?, ?)`,
          ).run(
            id,
            shopId,
            mutation.branchId ?? null,
            targetDeviceId,
            asStr(p.mode),
            asNum(p.ratePerHourMinor),
            asOptNum(p.plannedMinutes),
            asOptNum(p.packagePriceMinor),
            p.players !== undefined ? asNum(p.players) : 1,
            mutation.occurredAt,
            nextVer,
            serverAt,
          );
          this.appendSyncChange(mutation, 'upsert', nextVer, { ...p, status: 'active' }, serverAt);
          return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
        }

        if (!existing) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'session',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: 0,
          }, 0);
        }

        const status = asStr(existing.status);
        if (mutation.operation === 'session.end' && status === 'ended') {
          return {
            opId: mutation.opId,
            status: 'duplicate',
            serverAt,
            serverVersion: currentVer ?? 0,
          };
        }
        if (status === 'ended') {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'session',
            entityId: id,
            reason: 'already_ended',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
            serverSnapshot: existing,
          }, currentVer ?? 0);
        }
        if (mutation.baseVersion !== currentVer) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'session',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
            serverSnapshot: existing,
          }, currentVer ?? 0);
        }

        const nextVer = (currentVer ?? 0) + 1;
        if (mutation.operation === 'session.pause') {
          this.db.prepare(
            `UPDATE sessions SET status = 'paused', paused_at = ?, version = ?, updated_at = ?
             WHERE shop_id = ? AND id = ?`,
          ).run(mutation.occurredAt, nextVer, serverAt, shopId, id);
        } else if (mutation.operation === 'session.resume') {
          const pausedAt = asOptStr(existing.paused_at);
          const addedPauseMs = pausedAt
            ? Math.max(0, Date.parse(mutation.occurredAt) - Date.parse(pausedAt))
            : 0;
          const totalPausedMs = asNum(existing.paused_ms) + addedPauseMs;
          this.db.prepare(
            `UPDATE sessions SET status = 'active', paused_at = NULL, paused_ms = ?, version = ?, updated_at = ?
             WHERE shop_id = ? AND id = ?`,
          ).run(totalPausedMs, nextVer, serverAt, shopId, id);
        } else if (mutation.operation === 'session.extend') {
          const nextPlanned = (asOptNum(existing.planned_minutes) ?? 0) + asNum(p.addedMinutes);
          const nextExtra = asNum(existing.extra_price_minor) + asNum(p.extraPriceMinor);
          this.db.prepare(
            `UPDATE sessions SET planned_minutes = ?, extra_price_minor = ?, version = ?, updated_at = ?
             WHERE shop_id = ? AND id = ?`,
          ).run(nextPlanned, nextExtra, nextVer, serverAt, shopId, id);
        } else if (mutation.operation === 'session.transfer') {
          const toDeviceId = asStr(p.toDeviceId);
          const busy = this.db
            .prepare(
              `SELECT id FROM sessions
               WHERE shop_id = ? AND device_id = ? AND status IN ('active', 'paused') AND id != ?`,
            )
            .get(shopId, toDeviceId, id);
          if (busy) {
            return this.makeConflictAck(mutation, serverAt, {
              entity: 'session',
              entityId: id,
              reason: 'device_busy',
              clientBaseVersion: mutation.baseVersion,
              serverVersion: currentVer ?? 0,
              serverSnapshot: { activeSessionId: asStr(busy.id), deviceId: toDeviceId },
            }, currentVer ?? 0);
          }
          this.db.prepare(
            `UPDATE sessions SET device_id = ?, version = ?, updated_at = ? WHERE shop_id = ? AND id = ?`,
          ).run(toDeviceId, nextVer, serverAt, shopId, id);
        } else if (mutation.operation === 'session.end') {
          const endedAt = asOptStr(p.endedAt) ?? mutation.occurredAt;
          let pausedMs = asNum(existing.paused_ms);
          const pausedAt = asOptStr(existing.paused_at);
          if (pausedAt) {
            pausedMs += Math.max(0, Date.parse(endedAt) - Date.parse(pausedAt));
          }
          this.db.prepare(
            `UPDATE sessions SET status = 'ended', paused_at = NULL, paused_ms = ?, ended_at = ?, version = ?, updated_at = ?
             WHERE shop_id = ? AND id = ?`,
          ).run(pausedMs, endedAt, nextVer, serverAt, shopId, id);
          if (p.void === true) {
            this.recordAudit(shopId, actorId, 'session.void', 'session', id, asOptStr(p.reason), p, serverAt);
          }
        }

        this.appendSyncChange(mutation, 'upsert', nextVer, p, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
      }

      case 'bill': {
        const existing = this.db
          .prepare('SELECT version FROM bills WHERE shop_id = ? AND id = ?')
          .get(shopId, id);
        const currentVer = existing ? asNum(existing.version) : null;
        if (mutation.baseVersion !== currentVer) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'bill',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
          }, currentVer ?? 0);
        }
        const computed = calculateBill({
          timeMinor: asNum(p.timeMinor),
          ordersMinor: asNum(p.ordersMinor),
          discountMinor: asNum(p.discountMinor),
          serviceMinor: asNum(p.serviceMinor),
          taxRateBps: asNum(p.taxRateBps),
        });
        const nextVer = 1;
        this.db.prepare(
          `INSERT INTO bills (
            id, shop_id, branch_id, session_id, bill_number, time_minor, orders_minor,
            discount_minor, service_minor, tax_minor, total_minor, paid_minor, status, version, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'open', ?, ?)`,
        ).run(
          id,
          shopId,
          mutation.branchId ?? null,
          asOptStr(p.sessionId),
          asStr(p.billNumber),
          computed.timeMinor,
          computed.ordersMinor,
          computed.discountMinor,
          computed.serviceMinor,
          computed.taxMinor,
          computed.totalMinor,
          nextVer,
          serverAt,
        );
        this.appendSyncChange(mutation, 'upsert', nextVer, { ...p, totalMinor: computed.totalMinor }, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
      }

      case 'payment': {
        const billId = asStr(p.billId);
        const billRow = this.db
          .prepare('SELECT total_minor, paid_minor, version FROM bills WHERE shop_id = ? AND id = ?')
          .get(shopId, billId);
        if (!billRow) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'payment',
            entityId: id,
            reason: 'validation',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: 0,
            serverSnapshot: { missingBillId: billId },
          }, 0);
        }
        const amountMinor = asNum(p.amountMinor);
        this.db.prepare(
          `INSERT INTO payments (id, shop_id, bill_id, shift_id, method, amount_minor, customer_id, paid_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          shopId,
          billId,
          asOptStr(p.shiftId),
          asStr(p.method),
          amountMinor,
          asOptStr(p.customerId),
          mutation.occurredAt,
        );
        const nextPaid = asNum(billRow.paid_minor) + amountMinor;
        const totalMinor = asNum(billRow.total_minor);
        const nextBillStatus = nextPaid >= totalMinor ? 'paid' : 'partial';
        const nextBillVer = asNum(billRow.version) + 1;
        this.db.prepare(
          `UPDATE bills SET paid_minor = ?, status = ?, version = ?, updated_at = ?
           WHERE shop_id = ? AND id = ?`,
        ).run(nextPaid, nextBillStatus, nextBillVer, serverAt, shopId, billId);

        this.appendSyncChange(mutation, 'upsert', 1, p, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: 1 };
      }

      case 'shift': {
        const existing = this.db
          .prepare('SELECT * FROM shifts WHERE shop_id = ? AND id = ?')
          .get(shopId, id);
        const currentVer = existing ? asNum(existing.version) : null;

        if (mutation.operation === 'shift.open') {
          if (mutation.baseVersion !== currentVer) {
            return this.makeConflictAck(mutation, serverAt, {
              entity: 'shift',
              entityId: id,
              reason: 'version_mismatch',
              clientBaseVersion: mutation.baseVersion,
              serverVersion: currentVer ?? 0,
            }, currentVer ?? 0);
          }
          const nextVer = 1;
          this.db.prepare(
            `INSERT INTO shifts (id, shop_id, branch_id, cashier_id, status, opening_float_minor, opened_at, version)
             VALUES (?, ?, ?, ?, 'open', ?, ?, ?)`,
          ).run(
            id,
            shopId,
            mutation.branchId ?? null,
            asStr(p.cashierId),
            asNum(p.openingFloatMinor),
            mutation.occurredAt,
            nextVer,
          );
          this.appendSyncChange(mutation, 'upsert', nextVer, { ...p, status: 'open' }, serverAt);
          return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
        }

        if (!existing) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'shift',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: 0,
          }, 0);
        }
        if (asStr(existing.status) === 'closed') {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'shift',
            entityId: id,
            reason: 'shift_closed',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
            serverSnapshot: existing,
          }, currentVer ?? 0);
        }
        if (mutation.baseVersion !== currentVer) {
          return this.makeConflictAck(mutation, serverAt, {
            entity: 'shift',
            entityId: id,
            reason: 'version_mismatch',
            clientBaseVersion: mutation.baseVersion,
            serverVersion: currentVer ?? 0,
            serverSnapshot: existing,
          }, currentVer ?? 0);
        }

        const nextVer = (currentVer ?? 0) + 1;
        const reconciliation = this.reconcileShiftInDb(shopId, id, asNum(p.countedCashMinor));
        this.db.prepare(
          `UPDATE shifts
           SET status = 'closed',
               expected_cash_minor = ?,
               counted_cash_minor = ?,
               variance_minor = ?,
               note = ?,
               closed_at = ?,
               version = ?
           WHERE shop_id = ? AND id = ?`,
        ).run(
          reconciliation.expectedCashMinor,
          reconciliation.countedCashMinor,
          reconciliation.varianceMinor,
          asOptStr(p.note),
          mutation.occurredAt,
          nextVer,
          shopId,
          id,
        );
        this.appendSyncChange(mutation, 'upsert', nextVer, {
          ...p,
          status: 'closed',
          expectedCashMinor: reconciliation.expectedCashMinor,
          varianceMinor: reconciliation.varianceMinor,
        }, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
      }

      case 'expense': {
        this.db.prepare(
          `INSERT INTO expenses (id, shop_id, shift_id, amount_minor, description, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          shopId,
          asStr(p.shiftId),
          asNum(p.amountMinor),
          asStr(p.description),
          mutation.occurredAt,
        );
        this.appendSyncChange(mutation, 'upsert', 1, p, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: 1 };
      }

      default: {
        // Remaining entities (order, customer, stock) are recorded in the change log for multi-device pull.
        const nextVer = (mutation.baseVersion ?? 0) + 1;
        this.appendSyncChange(mutation, 'upsert', nextVer, p, serverAt);
        return { opId: mutation.opId, status: 'applied', serverAt, serverVersion: nextVer };
      }
    }
  }

  pullChanges(
    authShopId: string,
    rawRequest: PullRequest,
    serverNow: DateInput = new Date(),
  ): PullResponse<SyncChangeRow> {
    const req = pullRequestSchema.parse(rawRequest);
    if (req.shopId !== authShopId) {
      throw new ApiError(403, 'tenant_mismatch', 'Cannot pull changes for another shop');
    }
    const cursorSeq = req.cursor ? Number.parseInt(req.cursor, 10) : 0;
    if (!Number.isInteger(cursorSeq) || cursorSeq < 0) {
      throw new ApiError(400, 'invalid_cursor', 'cursor must be a non-negative integer string');
    }
    const limit = Math.min(req.limit ?? MAX_PULL_LIMIT, MAX_PULL_LIMIT);

    const rows = req.branchId
      ? this.db.prepare(
        `SELECT seq, shop_id, branch_id, entity, entity_id, op, version, payload_json, changed_at
         FROM sync_changes
         WHERE shop_id = ? AND branch_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
      ).all(authShopId, req.branchId, cursorSeq, limit + 1)
      : this.db.prepare(
        `SELECT seq, shop_id, branch_id, entity, entity_id, op, version, payload_json, changed_at
         FROM sync_changes
         WHERE shop_id = ? AND seq > ?
         ORDER BY seq ASC
         LIMIT ?`,
      ).all(authShopId, cursorSeq, limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const changes: SyncChangeRow[] = pageRows.map((row) => {
      const branchId = asOptStr(row.branch_id);
      return {
        serverSeq: asNum(row.seq),
        shopId: asStr(row.shop_id),
        ...(branchId ? { branchId } : {}),
        entity: asStr(row.entity) as SyncEntity,
        entityId: asStr(row.entity_id),
        op: asStr(row.op) as 'upsert' | 'delete',
        version: asNum(row.version),
        payload: JSON.parse(asStr(row.payload_json)) as Record<string, unknown>,
        changedAt: asStr(row.changed_at),
      };
    });

    const last = changes.at(-1);
    return {
      protocolVersion: SYNC_PROTOCOL_VERSION,
      changes,
      nextCursor: last ? String(last.serverSeq) : (req.cursor ?? null),
      hasMore,
      serverAt: toDate(serverNow).toISOString(),
    };
  }

  getShopOverview(shopId: string, now: DateInput = new Date()): ShopOverview {
    const shopRow = this.db.prepare('SELECT * FROM shops WHERE id = ?').get(shopId);
    if (!shopRow) {
      throw new ApiError(404, 'shop_not_found', 'Shop not found');
    }

    const asOf = toDate(now).toISOString();
    const deviceRows = this.db
      .prepare('SELECT * FROM devices WHERE shop_id = ? AND deleted = 0 ORDER BY name ASC')
      .all(shopId);
    const devices: DeviceSnapshot[] = deviceRows.map((r) => ({
      id: asStr(r.id),
      name: asStr(r.name),
      kind: asStr(r.kind),
      ratePerHourMinor: asNum(r.rate_per_hour_minor),
      zone: asStr(r.zone),
      inMaintenance: asNum(r.in_maintenance) === 1,
      version: asNum(r.version),
    }));

    const sessionRows = this.db
      .prepare(`SELECT * FROM sessions WHERE shop_id = ? AND status IN ('active', 'paused')`)
      .all(shopId);
    const activeSessions: ActiveSessionSnapshot[] = sessionRows.map((r) => {
      const elapsedMinutes = activeMinutes({
        startedAt: asStr(r.started_at),
        pausedAt: asOptStr(r.paused_at),
        pausedMs: asNum(r.paused_ms),
      }, asOf);

      const mode = asStr(r.mode) as 'open' | 'package';
      const estimatedCharge = mode === 'package'
        ? calculateSessionCharge({
          mode: 'package',
          elapsedMinutes,
          ratePerHourMinor: asNum(r.rate_per_hour_minor),
          plannedMinutes: asNum(r.planned_minutes),
          packagePriceMinor: asNum(r.package_price_minor),
          extraPriceMinor: asNum(r.extra_price_minor),
        })
        : calculateSessionCharge({
          mode: 'open',
          elapsedMinutes,
          ratePerHourMinor: asNum(r.rate_per_hour_minor),
        });

      return {
        id: asStr(r.id),
        deviceId: asStr(r.device_id),
        mode,
        status: asStr(r.status) as 'active' | 'paused',
        startedAt: asStr(r.started_at),
        pausedAt: asOptStr(r.paused_at),
        pausedMs: asNum(r.paused_ms),
        elapsedMinutes,
        estimatedCharge,
        version: asNum(r.version),
      };
    });

    const shiftCountRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM shifts WHERE shop_id = ? AND status = 'open'`)
      .get(shopId);
    const billCountRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM bills WHERE shop_id = ?')
      .get(shopId);

    return {
      shop: {
        id: asStr(shopRow.id),
        name: asStr(shopRow.name),
        currency: asStr(shopRow.currency) as CurrencyCode,
        timezone: asStr(shopRow.timezone),
        trialEndsAt: asStr(shopRow.trial_ends_at),
        createdAt: asStr(shopRow.created_at),
      },
      asOf,
      devices,
      activeSessions,
      openShiftsCount: shiftCountRow ? asNum(shiftCountRow.cnt) : 0,
      recentBillsCount: billCountRow ? asNum(billCountRow.cnt) : 0,
    };
  }

  calculateSessionBill(
    shopId: string,
    sessionId: string,
    options: { ordersMinor?: number; discountMinor?: number; serviceMinor?: number; taxRateBps?: number; now?: DateInput } = {},
  ): SessionBillCalculation {
    const s = this.db
      .prepare('SELECT * FROM sessions WHERE shop_id = ? AND id = ?')
      .get(shopId, sessionId);
    if (!s) {
      throw new ApiError(404, 'session_not_found', 'Session not found');
    }

    const elapsedMinutes = activeMinutes({
      startedAt: asStr(s.started_at),
      pausedAt: asOptStr(s.paused_at),
      pausedMs: asNum(s.paused_ms),
      endedAt: asOptStr(s.ended_at),
    }, options.now ?? new Date());

    const mode = asStr(s.mode) as 'open' | 'package';
    const charge = mode === 'package'
      ? calculateSessionCharge({
        mode: 'package',
        elapsedMinutes,
        ratePerHourMinor: asNum(s.rate_per_hour_minor),
        plannedMinutes: asNum(s.planned_minutes),
        packagePriceMinor: asNum(s.package_price_minor),
        extraPriceMinor: asNum(s.extra_price_minor),
      })
      : calculateSessionCharge({
        mode: 'open',
        elapsedMinutes,
        ratePerHourMinor: asNum(s.rate_per_hour_minor),
      });

    const bill = calculateBill({
      timeMinor: charge.timeMinor,
      ordersMinor: options.ordersMinor ?? 0,
      discountMinor: options.discountMinor ?? 0,
      serviceMinor: options.serviceMinor ?? 0,
      taxRateBps: options.taxRateBps ?? 0,
    });

    const billRow = this.db
      .prepare('SELECT paid_minor FROM bills WHERE shop_id = ? AND session_id = ?')
      .get(shopId, sessionId);
    const paidMinor = billRow ? asNum(billRow.paid_minor) : 0;

    return {
      sessionId,
      charge,
      bill,
      paidMinor,
      dueMinor: dueMinor(bill.totalMinor, paidMinor),
    };
  }

  private readShiftCashInput(shopId: string, shiftId: string) {
    const shift = this.db
      .prepare('SELECT opening_float_minor FROM shifts WHERE shop_id = ? AND id = ?')
      .get(shopId, shiftId);
    if (!shift) {
      throw new ApiError(404, 'shift_not_found', 'Shift not found');
    }
    const paymentRows = this.db
      .prepare('SELECT method, amount_minor FROM payments WHERE shop_id = ? AND shift_id = ?')
      .all(shopId, shiftId);
    const expenseRows = this.db
      .prepare('SELECT amount_minor FROM expenses WHERE shop_id = ? AND shift_id = ?')
      .all(shopId, shiftId);

    const payments: ShiftPayment[] = paymentRows.map((r) => ({
      method: asStr(r.method) as TenderMethod,
      amountMinor: asNum(r.amount_minor),
    }));
    const expenses = expenseRows.map((r) => ({ amountMinor: asNum(r.amount_minor) }));

    return {
      openingFloatMinor: asNum(shift.opening_float_minor),
      payments,
      expenses,
    };
  }

  getShiftCashSummary(shopId: string, shiftId: string): ShiftCashSummary {
    return calculateExpectedCash(this.readShiftCashInput(shopId, shiftId));
  }

  private reconcileShiftInDb(
    shopId: string,
    shiftId: string,
    countedCashMinor: number,
  ): ShiftReconciliation {
    return reconcileShift({
      ...this.readShiftCashInput(shopId, shiftId),
      countedCashMinor,
    });
  }
}
