import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateExpectedCash,
  reconcileShift,
} from '../src/index.ts';

test('cash drawer excludes card, wallet, InstaPay, and debt', () => {
  const summary = calculateExpectedCash({
    openingFloatMinor: 50000,
    payments: [
      { method: 'cash', amountMinor: 30000 },
      { method: 'card', amountMinor: 10000 },
      { method: 'wallet', amountMinor: 5000 },
      { method: 'instapay', amountMinor: 7000 },
      { method: 'debt', amountMinor: 2000 },
    ],
    movements: [
      { type: 'in', amountMinor: 20000 },
      { type: 'out', amountMinor: 10000 },
    ],
    expenses: [{ amountMinor: 5000 }],
  });

  assert.equal(summary.cashSalesMinor, 30000);
  assert.equal(summary.cardSalesMinor, 10000);
  assert.equal(summary.walletSalesMinor, 5000);
  assert.equal(summary.instapaySalesMinor, 7000);
  assert.equal(summary.debtSalesMinor, 2000);
  assert.equal(summary.totalSalesMinor, 54000);
  assert.equal(summary.expectedCashMinor, 85000);
});

test('reconciliation reports a short or over drawer', () => {
  const base = {
    openingFloatMinor: 50000,
    payments: [{ method: 'cash' as const, amountMinor: 30000 }],
  };

  const balanced = reconcileShift({ ...base, countedCashMinor: 80000 });
  assert.equal(balanced.varianceMinor, 0);
  assert.equal(balanced.balanced, true);

  const short = reconcileShift({ ...base, countedCashMinor: 79500 });
  assert.equal(short.varianceMinor, -500);
  assert.equal(short.balanced, false);

  const over = reconcileShift({ ...base, countedCashMinor: 80500 });
  assert.equal(over.varianceMinor, 500);
});

test('negative drawer inputs are rejected', () => {
  assert.throws(() => calculateExpectedCash({ openingFloatMinor: -1 }), RangeError);
  assert.throws(() => calculateExpectedCash({
    openingFloatMinor: 0,
    expenses: [{ amountMinor: -100 }],
  }), RangeError);
});
