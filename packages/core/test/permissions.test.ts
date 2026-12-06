import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PermissionError,
  assertPermission,
  cashierMaxDiscountMinor,
  evaluateDiscountAuth,
  evaluateShiftCloseAuth,
  hasPermission,
  isRole,
} from '../src/index.ts';

test('role hierarchy enforces cashier, manager, and owner boundaries', () => {
  assert.equal(isRole('cashier'), true);
  assert.equal(isRole('guest'), false);

  assert.equal(hasPermission('cashier', 'session.manage'), true);
  assert.equal(hasPermission('cashier', 'bill.refund'), false);
  assert.equal(hasPermission('cashier', 'users.manage'), false);

  assert.equal(hasPermission('manager', 'bill.refund'), true);
  assert.equal(hasPermission('manager', 'device.manage'), true);
  assert.equal(hasPermission('manager', 'users.manage'), false);

  assert.equal(hasPermission('owner', 'users.manage'), true);
  assert.equal(hasPermission('owner', 'shop.admin'), true);

  assert.throws(
    () => assertPermission('cashier', 'pricing.edit'),
    PermissionError,
  );
});

test('cashier discount cap uses min(10%, 50 EGP)', () => {
  assert.equal(cashierMaxDiscountMinor(20000), 2000); // 10% of 200 = 20 EGP
  assert.equal(cashierMaxDiscountMinor(100000), 5000); // 10% of 1000 = 100, capped at 50 EGP
});

test('discount auth requires reason and escalates above cashier cap', () => {
  assert.equal(
    evaluateDiscountAuth({ role: 'cashier', subtotalMinor: 10000, discountMinor: 0 }).allowed,
    true,
  );

  const missingReason = evaluateDiscountAuth({
    role: 'cashier',
    subtotalMinor: 10000,
    discountMinor: 500,
  });
  assert.equal(missingReason.allowed, false);
  assert.equal(missingReason.code, 'reason_required');

  const withinCap = evaluateDiscountAuth({
    role: 'cashier',
    subtotalMinor: 10000,
    discountMinor: 1000,
    reason: 'عميل دائم',
  });
  assert.equal(withinCap.allowed, true);
  assert.equal(withinCap.code, 'ok');

  const overCapCashier = evaluateDiscountAuth({
    role: 'cashier',
    subtotalMinor: 10000,
    discountMinor: 2000,
    reason: 'تعويض انقطاع',
  });
  assert.equal(overCapCashier.allowed, false);
  assert.equal(overCapCashier.requiresApproval, true);
  assert.equal(overCapCashier.code, 'approval_required');

  const overCapManager = evaluateDiscountAuth({
    role: 'manager',
    subtotalMinor: 10000,
    discountMinor: 2000,
    reason: 'تعويض انقطاع',
  });
  assert.equal(overCapManager.allowed, true);
});

test('shift close variance auth checks threshold and reason', () => {
  const smallDiff = evaluateShiftCloseAuth({
    role: 'cashier',
    varianceMinor: -1500,
  });
  assert.equal(smallDiff.allowed, true);

  const bigDiffNoReason = evaluateShiftCloseAuth({
    role: 'manager',
    varianceMinor: -2500,
  });
  assert.equal(bigDiffNoReason.allowed, false);
  assert.equal(bigDiffNoReason.code, 'reason_required');

  const bigDiffCashier = evaluateShiftCloseAuth({
    role: 'cashier',
    varianceMinor: 2500,
    reason: 'خطأ فكة',
  });
  assert.equal(bigDiffCashier.allowed, false);
  assert.equal(bigDiffCashier.requiresApproval, true);
  assert.equal(bigDiffCashier.code, 'approval_required');

  const bigDiffManager = evaluateShiftCloseAuth({
    role: 'manager',
    varianceMinor: -2500,
    reason: 'مراجعة درج معتمدة',
  });
  assert.equal(bigDiffManager.allowed, true);
});
