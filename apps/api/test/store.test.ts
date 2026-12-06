import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ApiError, ShifterSqliteStore } from '../src/index.ts';

test('persistent SQLite survives close/reopen and deduplicates replayed ops', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'shifter-api-test-'));
  const dbFile = join(tmpDir, 'shifter.sqlite');

  try {
    const store1 = new ShifterSqliteStore(dbFile);
    const { shop, owner } = store1.registerShop({
      shopName: 'أرينا المعادي',
      ownerName: 'أحمد',
      phone: '01000000001',
      pin: '1234',
      now: '2026-12-06T10:00:00.000Z',
    });

    const firstAcks = store1.pushSyncBatch(shop.id, owner.id, {
      protocolVersion: 1,
      shopId: shop.id,
      deviceId: 'tab-1',
      mutations: [
        {
          protocolVersion: 1,
          opId: 'op-dev-1',
          shopId: shop.id,
          deviceId: 'tab-1',
          entity: 'device',
          entityId: 'ps5-01',
          operation: 'device.create',
          clientSeq: 1,
          baseVersion: null,
          occurredAt: '2026-12-06T10:01:00.000Z',
          schemaVersion: 1,
          payload: { name: 'PS5 - 1', kind: 'ps5', ratePerHourMinor: 6000 },
        },
        {
          protocolVersion: 1,
          opId: 'op-sess-1',
          shopId: shop.id,
          deviceId: 'tab-1',
          entity: 'session',
          entityId: 'sess-1',
          operation: 'session.open',
          clientSeq: 2,
          baseVersion: null,
          occurredAt: '2026-12-06T10:05:00.000Z',
          schemaVersion: 1,
          payload: { deviceId: 'ps5-01', mode: 'open', ratePerHourMinor: 6000 },
        },
      ],
    }, { idempotencyKey: 'batch-1', now: '2026-12-06T10:05:01.000Z' });

    assert.deepEqual(firstAcks.map((a) => a.status), ['applied', 'applied']);
    store1.close();

    // Reopen database from disk
    const store2 = new ShifterSqliteStore(dbFile);
    const replayAcks = store2.pushSyncBatch(shop.id, owner.id, {
      protocolVersion: 1,
      shopId: shop.id,
      deviceId: 'tab-1',
      mutations: [
        {
          protocolVersion: 1,
          opId: 'op-dev-1',
          shopId: shop.id,
          deviceId: 'tab-1',
          entity: 'device',
          entityId: 'ps5-01',
          operation: 'device.create',
          clientSeq: 1,
          baseVersion: null,
          occurredAt: '2026-12-06T10:01:00.000Z',
          schemaVersion: 1,
          payload: { name: 'PS5 - 1', kind: 'ps5', ratePerHourMinor: 6000 },
        },
        {
          protocolVersion: 1,
          opId: 'op-sess-1',
          shopId: shop.id,
          deviceId: 'tab-1',
          entity: 'session',
          entityId: 'sess-1',
          operation: 'session.open',
          clientSeq: 2,
          baseVersion: null,
          occurredAt: '2026-12-06T10:05:00.000Z',
          schemaVersion: 1,
          payload: { deviceId: 'ps5-01', mode: 'open', ratePerHourMinor: 6000 },
        },
      ],
    }, { now: '2026-12-06T10:06:00.000Z' });
    assert.deepEqual(replayAcks.map((a) => a.status), ['duplicate', 'duplicate']);

    const overview = store2.getShopOverview(shop.id, '2026-12-06T10:35:00.000Z');
    assert.equal(overview.devices.length, 1);
    assert.equal(overview.activeSessions.length, 1);
    assert.equal(overview.activeSessions[0]?.elapsedMinutes, 30);
    assert.equal(overview.activeSessions[0]?.estimatedCharge.timeMinor, 3000);
    store2.close();
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('tenant isolation, maintenance block, and shift cash reconciliation', () => {
  const store = new ShifterSqliteStore(':memory:');
  const { shop: shopA, owner: ownerA } = store.registerShop({
    shopName: 'صالة A',
    ownerName: 'مالك A',
    phone: '01000000010',
    pin: '1111',
  });
  const { shop: shopB } = store.registerShop({
    shopName: 'صالة B',
    ownerName: 'مالك B',
    phone: '01000000020',
    pin: '2222',
  });

  // Cross-tenant push is rejected with 403
  assert.throws(
    () => store.pushSyncBatch(shopB.id, ownerA.id, {
      protocolVersion: 1,
      shopId: shopA.id,
      deviceId: 'pos-1',
      mutations: [{
        protocolVersion: 1,
        opId: 'op-x',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'shift',
        entityId: 'shift-1',
        operation: 'shift.open',
        clientSeq: 1,
        baseVersion: null,
        occurredAt: '2026-12-06T10:00:00.000Z',
        schemaVersion: 1,
        payload: { cashierId: ownerA.id, openingFloatMinor: 50000 },
      }],
    }),
    (err: unknown) => err instanceof ApiError && err.statusCode === 403,
  );

  // Device in maintenance rejects session.open
  const acks = store.pushSyncBatch(shopA.id, ownerA.id, {
    protocolVersion: 1,
    shopId: shopA.id,
    deviceId: 'pos-1',
    mutations: [
      {
        protocolVersion: 1,
        opId: 'op-1',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'device',
        entityId: 'ps4-1',
        operation: 'device.create',
        clientSeq: 1,
        baseVersion: null,
        occurredAt: '2026-12-06T09:00:00.000Z',
        schemaVersion: 1,
        payload: { name: 'PS4-1', kind: 'ps4', ratePerHourMinor: 4000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-2',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'device',
        entityId: 'ps4-1',
        operation: 'device.maintenance',
        clientSeq: 2,
        baseVersion: 1,
        occurredAt: '2026-12-06T09:05:00.000Z',
        schemaVersion: 1,
        payload: { inMaintenance: true, reason: 'ذراع معطل' },
      },
      {
        protocolVersion: 1,
        opId: 'op-3',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'session',
        entityId: 'sess-m',
        operation: 'session.open',
        clientSeq: 3,
        baseVersion: null,
        occurredAt: '2026-12-06T09:10:00.000Z',
        schemaVersion: 1,
        payload: { deviceId: 'ps4-1', mode: 'open', ratePerHourMinor: 4000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-4',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'shift',
        entityId: 'shift-1',
        operation: 'shift.open',
        clientSeq: 4,
        baseVersion: null,
        occurredAt: '2026-12-06T09:15:00.000Z',
        schemaVersion: 1,
        payload: { cashierId: ownerA.id, openingFloatMinor: 50000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-5',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'bill',
        entityId: 'bill-1',
        operation: 'bill.create',
        clientSeq: 5,
        baseVersion: null,
        occurredAt: '2026-12-06T09:20:00.000Z',
        schemaVersion: 1,
        payload: { billNumber: 'B-1', timeMinor: 4000, ordersMinor: 2000, totalMinor: 6000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-6',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'payment',
        entityId: 'pay-cash',
        operation: 'payment.record',
        clientSeq: 6,
        baseVersion: null,
        occurredAt: '2026-12-06T09:21:00.000Z',
        schemaVersion: 1,
        payload: { billId: 'bill-1', shiftId: 'shift-1', method: 'cash', amountMinor: 4000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-7',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'payment',
        entityId: 'pay-insta',
        operation: 'payment.record',
        clientSeq: 7,
        baseVersion: null,
        occurredAt: '2026-12-06T09:22:00.000Z',
        schemaVersion: 1,
        payload: { billId: 'bill-1', shiftId: 'shift-1', method: 'instapay', amountMinor: 2000 },
      },
      {
        protocolVersion: 1,
        opId: 'op-8',
        shopId: shopA.id,
        deviceId: 'pos-1',
        entity: 'expense',
        entityId: 'exp-1',
        operation: 'expense.create',
        clientSeq: 8,
        baseVersion: null,
        occurredAt: '2026-12-06T09:25:00.000Z',
        schemaVersion: 1,
        payload: { shiftId: 'shift-1', amountMinor: 1500, description: 'شاي وسكر' },
      },
    ],
  });

  assert.equal(acks[2]?.status, 'conflict');
  assert.equal(acks[2]?.conflict?.reason, 'validation');

  const summary = store.getShiftCashSummary(shopA.id, 'shift-1');
  assert.equal(summary.cashSalesMinor, 4000);
  assert.equal(summary.instapaySalesMinor, 2000);
  assert.equal(summary.expensesMinor, 1500);
  assert.equal(summary.expectedCashMinor, 50000 + 4000 - 1500);
  store.close();
});
