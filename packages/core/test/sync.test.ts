import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SYNC_PROTOCOL_VERSION,
  isSyncMutation,
  validateMutation,
  type SyncMutation,
} from '../src/index.ts';

const valid: SyncMutation = {
  protocolVersion: SYNC_PROTOCOL_VERSION,
  opId: 'op-1',
  shopId: 'shop-1',
  deviceId: 'install-1',
  entity: 'session',
  entityId: 'session-1',
  operation: 'session.open',
  clientSeq: 1,
  baseVersion: null,
  occurredAt: '2026-12-05T18:00:00.000Z',
  schemaVersion: 1,
  payload: { deviceId: 'device-1' },
};

test('a complete mutation passes envelope validation', () => {
  assert.deepEqual(validateMutation(valid), []);
  assert.equal(isSyncMutation(valid), true);
});

test('protocol version is explicit', () => {
  assert.equal(SYNC_PROTOCOL_VERSION, 1);
});

test('missing ids and unknown operations are rejected', () => {
  const issues = validateMutation({
    ...valid,
    opId: '',
    entity: 'unknown',
    operation: 'session.explode',
    clientSeq: 0,
  });
  const fields = issues.map((issue) => issue.field);
  assert.deepEqual(fields.sort(), ['clientSeq', 'entity', 'opId', 'operation']);
});

test('baseVersion null is valid for creates but negatives are not', () => {
  assert.equal(validateMutation({ ...valid, baseVersion: null }).length, 0);
  assert.equal(validateMutation({ ...valid, baseVersion: -1 }).length, 1);
});

test('occurredAt must be a real date and payload must be an object', () => {
  const issues = validateMutation({
    ...valid,
    occurredAt: 'not-a-date',
    payload: ['device-1'],
  });
  assert.deepEqual(issues.map((issue) => issue.field), ['occurredAt', 'payload']);
});
