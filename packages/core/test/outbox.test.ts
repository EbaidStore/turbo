import test from 'node:test';
import assert from 'node:assert/strict';
import {
  InMemorySyncProcessor,
  OutboxQueue,
  computeBackoffMs,
  evaluateClockSkew,
} from '../src/index.ts';

test('outbox assigns monotonic seq, deduplicates opId, and keeps entries until acked', () => {
  const outbox = new OutboxQueue({ shopId: 'shop-1', deviceId: 'tab-1' });
  const t0 = '2026-12-06T12:00:00.000Z';

  const e1 = outbox.enqueue({
    opId: 'op-1',
    entity: 'device',
    entityId: 'dev-ps5-1',
    operation: 'device.create',
    baseVersion: null,
    occurredAt: t0,
    payload: { name: 'PS5-1', kind: 'ps5', ratePerHourMinor: 7000 },
  }, t0);
  const dup = outbox.enqueue({
    opId: 'op-1',
    entity: 'device',
    entityId: 'dev-ps5-1',
    operation: 'device.create',
    baseVersion: null,
    occurredAt: t0,
    payload: { name: 'PS5-1', kind: 'ps5', ratePerHourMinor: 7000 },
  }, t0);
  assert.equal(e1.mutation.clientSeq, 1);
  assert.equal(dup, e1);

  const e2 = outbox.enqueue({
    opId: 'op-2',
    entity: 'session',
    entityId: 'sess-1',
    operation: 'session.open',
    baseVersion: null,
    occurredAt: t0,
    payload: { deviceId: 'dev-ps5-1', mode: 'open', ratePerHourMinor: 7000 },
  }, t0);
  assert.equal(e2.mutation.clientSeq, 2);

  const batch = outbox.peekBatch({ now: t0 });
  assert.ok(batch);
  assert.equal(batch.mutations.length, 2);
  assert.equal(outbox.getHealth(t0).pendingCount, 2);
});

test('sync processor handles 5x duplicate pushes idempotently and updates pull cursor', () => {
  const server = new InMemorySyncProcessor();
  const outbox = new OutboxQueue({ shopId: 'shop-1', deviceId: 'tab-1' });
  const t0 = '2026-12-06T12:00:00.000Z';

  outbox.enqueue({
    opId: 'op-1',
    entity: 'session',
    entityId: 'sess-1',
    operation: 'session.open',
    baseVersion: null,
    occurredAt: t0,
    payload: { deviceId: 'ps5-1', mode: 'open', ratePerHourMinor: 6000 },
  }, t0);
  outbox.enqueue({
    opId: 'op-2',
    entity: 'session',
    entityId: 'sess-1',
    operation: 'session.end',
    baseVersion: 1,
    occurredAt: '2026-12-06T13:00:00.000Z',
    payload: { endedAt: '2026-12-06T13:00:00.000Z' },
  }, t0);

  const batch = outbox.peekBatch({ now: t0 })!;
  const firstAcks = server.pushBatch(batch, t0);
  assert.deepEqual(firstAcks.map((a) => a.status), ['applied', 'applied']);

  // Replay the same batch 5 times (network retry chaos).
  for (let i = 0; i < 5; i++) {
    const replayAcks = server.pushBatch(batch, t0);
    assert.deepEqual(replayAcks.map((a) => a.status), ['duplicate', 'duplicate']);
  }

  outbox.applyAcks(firstAcks, t0);
  assert.equal(outbox.getHealth(t0).pendingCount, 0);
  assert.equal(outbox.getHealth(t0).ackedCount, 2);

  const pull1 = server.pull({ shopId: 'shop-1' }, t0);
  assert.equal(pull1.changes.length, 2);
  assert.equal(pull1.nextCursor, '2');

  const pull2 = server.pull({ shopId: 'shop-1', cursor: pull1.nextCursor! }, t0);
  assert.equal(pull2.changes.length, 0);
});

test('sync processor detects seq gap, device_busy conflict, and idempotent second session.end', () => {
  const server = new InMemorySyncProcessor();
  const t0 = '2026-12-06T12:00:00.000Z';

  // Gap: clientSeq=2 before 1
  const gapAck = server.pushBatch({
    protocolVersion: 1,
    shopId: 'shop-1',
    deviceId: 'tab-1',
    mutations: [{
      protocolVersion: 1,
      opId: 'op-gap',
      shopId: 'shop-1',
      deviceId: 'tab-1',
      entity: 'session',
      entityId: 'sess-a',
      operation: 'session.open',
      clientSeq: 2,
      baseVersion: null,
      occurredAt: t0,
      schemaVersion: 1,
      payload: { deviceId: 'ps4-1', mode: 'open', ratePerHourMinor: 4000 },
    }],
  }, t0);
  assert.equal(gapAck[0]?.status, 'rejected');
  assert.equal(gapAck[0]?.error?.code, 'seq_gap');
  assert.equal(gapAck[0]?.error?.retryable, true);

  // Two devices open session on the same ps4-1 -> second gets device_busy conflict
  const a1 = server.pushBatch({
    protocolVersion: 1,
    shopId: 'shop-1',
    deviceId: 'tab-1',
    mutations: [{
      protocolVersion: 1,
      opId: 'op-t1',
      shopId: 'shop-1',
      deviceId: 'tab-1',
      entity: 'session',
      entityId: 'sess-a',
      operation: 'session.open',
      clientSeq: 1,
      baseVersion: null,
      occurredAt: t0,
      schemaVersion: 1,
      payload: { deviceId: 'ps4-1', mode: 'open', ratePerHourMinor: 4000 },
    }],
  }, t0);
  assert.equal(a1[0]?.status, 'applied');

  const a2 = server.pushBatch({
    protocolVersion: 1,
    shopId: 'shop-1',
    deviceId: 'tab-2',
    mutations: [{
      protocolVersion: 1,
      opId: 'op-t2',
      shopId: 'shop-1',
      deviceId: 'tab-2',
      entity: 'session',
      entityId: 'sess-b',
      operation: 'session.open',
      clientSeq: 1,
      baseVersion: null,
      occurredAt: t0,
      schemaVersion: 1,
      payload: { deviceId: 'ps4-1', mode: 'open', ratePerHourMinor: 4000 },
    }],
  }, t0);
  assert.equal(a2[0]?.status, 'conflict');
  assert.equal(a2[0]?.conflict?.reason, 'device_busy');

  // End sess-a twice from different clients -> second is duplicate
  const end1 = server.pushBatch({
    protocolVersion: 1,
    shopId: 'shop-1',
    deviceId: 'tab-1',
    mutations: [{
      protocolVersion: 1,
      opId: 'op-end-1',
      shopId: 'shop-1',
      deviceId: 'tab-1',
      entity: 'session',
      entityId: 'sess-a',
      operation: 'session.end',
      clientSeq: 2,
      baseVersion: 1,
      occurredAt: t0,
      schemaVersion: 1,
      payload: {},
    }],
  }, t0);
  assert.equal(end1[0]?.status, 'applied');

  const end2 = server.pushBatch({
    protocolVersion: 1,
    shopId: 'shop-1',
    deviceId: 'tab-2',
    mutations: [{
      protocolVersion: 1,
      opId: 'op-end-2',
      shopId: 'shop-1',
      deviceId: 'tab-2',
      entity: 'session',
      entityId: 'sess-a',
      operation: 'session.end',
      clientSeq: 2,
      baseVersion: 1,
      occurredAt: t0,
      schemaVersion: 1,
      payload: {},
    }],
  }, t0);
  assert.equal(end2[0]?.status, 'duplicate');
});

test('outbox exponential backoff, snapshot restore, pruning, and health warnings', () => {
  assert.equal(computeBackoffMs(1, 1000, 60000), 1000);
  assert.equal(computeBackoffMs(4, 1000, 60000), 8000);

  const t0 = '2026-12-06T10:00:00.000Z';
  const outbox = new OutboxQueue({
    shopId: 'shop-1',
    deviceId: 'tab-1',
    baseRetryMs: 1000,
    maxRetryMs: 10000,
  });

  outbox.enqueue({
    opId: 'op-1',
    entity: 'expense',
    entityId: 'exp-1',
    operation: 'expense.create',
    baseVersion: null,
    occurredAt: t0,
    payload: { shiftId: 'shift-1', amountMinor: 2500, description: 'ثلج' },
  }, t0);

  outbox.applyAcks([{
    opId: 'op-1',
    status: 'rejected',
    serverAt: t0,
    error: { code: 'server_503', message: 'busy', retryable: true },
  }], t0);

  // Immediately after retryable failure, peekBatch holds back until nextRetryAt
  assert.equal(outbox.peekBatch({ now: '2026-12-06T10:00:00.500Z' }), null);
  assert.ok(outbox.peekBatch({ now: '2026-12-06T10:00:01.000Z' }));

  // Health turns warning after 10m and error after 30m
  assert.equal(outbox.getHealth('2026-12-06T10:12:00.000Z').status, 'warning');
  assert.equal(outbox.getHealth('2026-12-06T10:35:00.000Z').status, 'error');

  // Snapshot roundtrip preserves entries and sequence
  const restored = OutboxQueue.fromSnapshot(outbox.exportSnapshot());
  restored.applyAcks([{ opId: 'op-1', status: 'applied', serverAt: '2026-12-06T10:36:00.000Z', serverVersion: 1 }], '2026-12-06T10:36:00.000Z');
  assert.equal(restored.getHealth('2026-12-06T10:36:00.000Z').status, 'ok');
  assert.equal(restored.pruneAcked('2027-01-06T00:00:00.000Z'), 1);
  assert.equal(restored.getEntries().length, 0);
});

test('evaluateClockSkew flags warning above 10 min and blocks above 2 hours', () => {
  assert.equal(
    evaluateClockSkew('2026-12-06T12:00:00Z', '2026-12-06T12:05:00Z').severity,
    'ok',
  );
  assert.equal(
    evaluateClockSkew('2026-12-06T12:00:00Z', '2026-12-06T12:20:00Z').severity,
    'warning',
  );
  assert.equal(
    evaluateClockSkew('2026-12-06T12:00:00Z', '2026-12-06T14:30:00Z').severity,
    'block_new_sessions',
  );
});
