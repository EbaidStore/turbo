import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activeMilliseconds,
  activeMinutes,
  formatDuration,
} from '../src/index.ts';

const start = '2026-12-05T18:00:00.000Z';

test('active time subtracts accumulated pauses', () => {
  const session = {
    startedAt: start,
    pausedMs: 15 * 60_000,
    endedAt: '2026-12-05T19:00:00.000Z',
  };
  assert.equal(activeMilliseconds(session), 45 * 60_000);
  assert.equal(activeMinutes(session), 45);
});

test('an active pause ends the clock now', () => {
  const session = {
    startedAt: start,
    pausedAt: '2026-12-05T18:20:00.000Z',
    pausedMs: 5 * 60_000,
  };
  assert.equal(activeMilliseconds(session), 15 * 60_000);
});

test('a running session uses the supplied now', () => {
  const session = { startedAt: start };
  assert.equal(activeMilliseconds(session, '2026-12-05T18:30:00.000Z'), 30 * 60_000);
});

test('formatDuration is Arabic-friendly', () => {
  assert.equal(formatDuration(0), '0د');
  assert.equal(formatDuration(45), '45د');
  assert.equal(formatDuration(60), '1س');
  assert.equal(formatDuration(84), '1س 24د');
  assert.throws(() => formatDuration(-1), RangeError);
});
