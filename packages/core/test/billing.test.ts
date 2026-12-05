import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateBill,
  calculateSessionCharge,
  dueMinor,
} from '../src/index.ts';

test('open session bills by the minute at the hourly rate', () => {
  assert.equal(calculateSessionCharge({
    mode: 'open',
    elapsedMinutes: 60,
    ratePerHourMinor: 5000,
  }).timeMinor, 5000);

  assert.equal(calculateSessionCharge({
    mode: 'open',
    elapsedMinutes: 30,
    ratePerHourMinor: 4500,
  }).timeMinor, 2250);

  assert.equal(calculateSessionCharge({
    mode: 'open',
    elapsedMinutes: 1,
    ratePerHourMinor: 4000,
  }).timeMinor, 67);
});

test('package session charges the package price inside the allowance', () => {
  const charge = calculateSessionCharge({
    mode: 'package',
    elapsedMinutes: 45,
    plannedMinutes: 60,
    ratePerHourMinor: 4000,
    packagePriceMinor: 5000,
  });
  assert.equal(charge.baseMinor, 5000);
  assert.equal(charge.overtimeMinutes, 0);
  assert.equal(charge.overtimeMinor, 0);
  assert.equal(charge.timeMinor, 5000);
});

test('package overtime rounds up so a started minute is not free', () => {
  const charge = calculateSessionCharge({
    mode: 'package',
    elapsedMinutes: 60.5,
    plannedMinutes: 60,
    ratePerHourMinor: 4000,
    packagePriceMinor: 5000,
  });
  assert.equal(charge.overtimeMinutes, 0.5);
  assert.equal(charge.overtimeMinor, 34);
  assert.equal(charge.timeMinor, 5034);
});

test('package extras are added before overtime', () => {
  const charge = calculateSessionCharge({
    mode: 'package',
    elapsedMinutes: 120,
    plannedMinutes: 60,
    ratePerHourMinor: 4000,
    packagePriceMinor: 5000,
    extraPriceMinor: 1000,
  });
  assert.equal(charge.baseMinor, 6000);
  assert.equal(charge.overtimeMinor, 4000);
  assert.equal(charge.timeMinor, 10000);
});

test('bill totals clamp discounts and add orders', () => {
  const bill = calculateBill({
    timeMinor: 5000,
    ordersMinor: 2000,
    discountMinor: 1000,
  });
  assert.deepEqual(bill, {
    timeMinor: 5000,
    ordersMinor: 2000,
    subtotalMinor: 7000,
    discountMinor: 1000,
    serviceMinor: 0,
    netMinor: 6000,
    taxMinor: 0,
    totalMinor: 6000,
  });
});

test('discount cannot exceed the subtotal', () => {
  const bill = calculateBill({ timeMinor: 3000, discountMinor: 9000 });
  assert.equal(bill.discountMinor, 3000);
  assert.equal(bill.totalMinor, 0);
});

test('exclusive and inclusive tax produce the same total', () => {
  const exclusive = calculateBill({ timeMinor: 10000, taxRateBps: 1400 });
  assert.equal(exclusive.taxMinor, 1400);
  assert.equal(exclusive.totalMinor, 11400);

  const inclusive = calculateBill({
    timeMinor: 11400,
    taxRateBps: 1400,
    taxInclusive: true,
  });
  assert.equal(inclusive.taxMinor, 1400);
  assert.equal(inclusive.totalMinor, 11400);
});

test('service charge is added before tax', () => {
  const bill = calculateBill({ timeMinor: 10000, serviceMinor: 500, taxRateBps: 1000 });
  assert.equal(bill.netMinor, 10500);
  assert.equal(bill.taxMinor, 1050);
  assert.equal(bill.totalMinor, 11550);
});

test('due amount never goes negative', () => {
  assert.equal(dueMinor(10000, 4000, 1000), 5000);
  assert.equal(dueMinor(10000, 12000), 0);
});
