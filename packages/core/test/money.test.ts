import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assertMinor,
  clampNonNegative,
  formatMoney,
  sumMinor,
  toMajor,
  toMinor,
} from '../src/index.ts';

test('toMinor rounds major amounts to piastres', () => {
  assert.equal(toMinor(12.345), 1235);
  assert.equal(toMinor(0.1), 10);
  assert.equal(toMinor(0), 0);
});

test('toMajor converts back without losing minor precision', () => {
  assert.equal(toMajor(1235), 12.35);
});

test('assertMinor rejects floats and non-finite values', () => {
  assert.throws(() => assertMinor(12.5), RangeError);
  assert.throws(() => assertMinor(Number.NaN), TypeError);
  assert.equal(assertMinor(-500), -500);
});

test('sumMinor and clampNonNegative keep integer minor units', () => {
  assert.equal(sumMinor([100, 250, 25]), 375);
  assert.equal(clampNonNegative(-50), 0);
  assert.equal(clampNonNegative(50.4), 50);
});

test('formatMoney hides zero fractions and keeps Latin digits', () => {
  assert.equal(formatMoney(124500), '1,245 ج.م');
  assert.equal(formatMoney(124550), '1,245.50 ج.م');
  assert.equal(formatMoney(-5025), '-50.25 ج.م');
  assert.equal(formatMoney(100000, { currency: 'SAR' }), '1,000 ر.س');
});

test('formatMoney can keep two decimals for receipts', () => {
  assert.equal(formatMoney(124500, { trimZeroFraction: false }), '1,245.00 ج.م');
});
