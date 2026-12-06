import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_SYNC_BATCH_SIZE,
  SYNC_PROTOCOL_VERSION,
  SchemaValidationError,
  pullRequestSchema,
  syncBatchSchema,
  syncMutationSchema,
  type SyncMutation,
} from '../src/index.ts';

function makeSessionOpen(overrides: Partial<SyncMutation> = {}): SyncMutation {
  return {
    protocolVersion: SYNC_PROTOCOL_VERSION,
    opId: 'op-100',
    shopId: 'shop-1',
    deviceId: 'pos-1',
    entity: 'session',
    entityId: 'sess-1',
    operation: 'session.open',
    clientSeq: 1,
    baseVersion: null,
    occurredAt: '2026-12-06T10:00:00.000Z',
    schemaVersion: 1,
    payload: {
      deviceId: 'ps5-01',
      mode: 'open',
      ratePerHourMinor: 6000,
    },
    ...overrides,
  };
}

test('syncMutationSchema accepts valid envelope and operation payload', () => {
  const parsed = syncMutationSchema.parse(makeSessionOpen());
  assert.equal(parsed.entityId, 'sess-1');
});

test('syncMutationSchema rejects entity/operation mismatch and invalid payload fields', () => {
  const res = syncMutationSchema.safeParse(makeSessionOpen({
    entity: 'order',
    payload: {
      deviceId: '',
      mode: 'package',
      ratePerHourMinor: -10,
    },
  }));
  assert.equal(res.ok, false);
  if (!res.ok) {
    const fields = res.issues.map((i) => i.field);
    assert.ok(fields.includes('entity'));
    assert.ok(fields.includes('payload.deviceId'));
    assert.ok(fields.includes('payload.ratePerHourMinor'));
    assert.ok(fields.includes('payload.plannedMinutes'));
    assert.ok(fields.includes('payload.packagePriceMinor'));
  }
});

test('syncMutationSchema validates payment.record debt requires customerId', () => {
  const res = syncMutationSchema.safeParse(makeSessionOpen({
    entity: 'payment',
    entityId: 'pay-1',
    operation: 'payment.record',
    payload: {
      billId: 'bill-1',
      method: 'debt',
      amountMinor: 3500,
    },
  }));
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.issues.some((i) => i.field === 'payload.customerId'));
  }
});

test('syncBatchSchema enforces shopId/deviceId consistency and max batch size', () => {
  const validBatch = syncBatchSchema.parse({
    protocolVersion: SYNC_PROTOCOL_VERSION,
    shopId: 'shop-1',
    deviceId: 'pos-1',
    mutations: [makeSessionOpen()],
  });
  assert.equal(validBatch.mutations.length, 1);

  assert.throws(
    () => syncBatchSchema.parse({
      protocolVersion: SYNC_PROTOCOL_VERSION,
      shopId: 'shop-1',
      deviceId: 'pos-1',
      mutations: [makeSessionOpen({ shopId: 'other-shop' })],
    }),
    SchemaValidationError,
  );

  const tooMany = Array.from({ length: MAX_SYNC_BATCH_SIZE + 1 }, (_, i) =>
    makeSessionOpen({ opId: `op-${i}`, clientSeq: i + 1 }),
  );
  const overflow = syncBatchSchema.safeParse({
    protocolVersion: SYNC_PROTOCOL_VERSION,
    shopId: 'shop-1',
    deviceId: 'pos-1',
    mutations: tooMany,
  });
  assert.equal(overflow.ok, false);
});

test('pullRequestSchema enforces bounds on limit and cursor', () => {
  assert.equal(pullRequestSchema.parse({ shopId: 'shop-1', limit: 250 }).limit, 250);
  assert.equal(pullRequestSchema.safeParse({ shopId: 'shop-1', limit: 501 }).ok, false);
  assert.equal(pullRequestSchema.safeParse({ shopId: 'shop-1', cursor: '' }).ok, false);
});
