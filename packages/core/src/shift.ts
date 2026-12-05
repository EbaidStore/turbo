import { assertMinor } from './money.ts';

export type TenderMethod = 'cash' | 'card' | 'wallet' | 'instapay' | 'debt';

export interface ShiftPayment {
  method: TenderMethod;
  amountMinor: number;
}

export interface ShiftMovement {
  type: 'in' | 'out';
  amountMinor: number;
}

export interface ShiftExpense {
  amountMinor: number;
}

export interface ShiftCashInput {
  openingFloatMinor: number;
  payments?: readonly ShiftPayment[];
  movements?: readonly ShiftMovement[];
  expenses?: readonly ShiftExpense[];
}

export interface ShiftCashSummary {
  openingFloatMinor: number;
  cashSalesMinor: number;
  cardSalesMinor: number;
  walletSalesMinor: number;
  instapaySalesMinor: number;
  debtSalesMinor: number;
  totalSalesMinor: number;
  cashInMinor: number;
  cashOutMinor: number;
  expensesMinor: number;
  expectedCashMinor: number;
}

export interface ShiftReconciliation extends ShiftCashSummary {
  countedCashMinor: number;
  varianceMinor: number;
  balanced: boolean;
}

function nonNegativeMinor(value: number, label: string): number {
  assertMinor(value, label);
  if (value < 0) {
    throw new RangeError(`${label} must be non-negative`);
  }
  return value;
}

/**
 * Drawer expectation:
 * opening float + cash sales + cash in - cash out - expenses.
 * Card, wallet, InstaPay, and debt never enter the cash drawer.
 */
export function calculateExpectedCash(input: ShiftCashInput): ShiftCashSummary {
  const openingFloatMinor = nonNegativeMinor(input.openingFloatMinor, 'openingFloatMinor');
  let cashSalesMinor = 0;
  let cardSalesMinor = 0;
  let walletSalesMinor = 0;
  let instapaySalesMinor = 0;
  let debtSalesMinor = 0;

  for (const payment of input.payments ?? []) {
    const amount = nonNegativeMinor(payment.amountMinor, 'payment.amountMinor');
    switch (payment.method) {
      case 'cash': cashSalesMinor += amount; break;
      case 'card': cardSalesMinor += amount; break;
      case 'wallet': walletSalesMinor += amount; break;
      case 'instapay': instapaySalesMinor += amount; break;
      case 'debt': debtSalesMinor += amount; break;
    }
  }

  let cashInMinor = 0;
  let cashOutMinor = 0;
  for (const movement of input.movements ?? []) {
    const amount = nonNegativeMinor(movement.amountMinor, 'movement.amountMinor');
    if (movement.type === 'in') cashInMinor += amount;
    else cashOutMinor += amount;
  }

  let expensesMinor = 0;
  for (const expense of input.expenses ?? []) {
    expensesMinor += nonNegativeMinor(expense.amountMinor, 'expense.amountMinor');
  }

  const totalSalesMinor = cashSalesMinor + cardSalesMinor + walletSalesMinor
    + instapaySalesMinor + debtSalesMinor;
  const expectedCashMinor = openingFloatMinor + cashSalesMinor + cashInMinor
    - cashOutMinor - expensesMinor;

  return {
    openingFloatMinor,
    cashSalesMinor,
    cardSalesMinor,
    walletSalesMinor,
    instapaySalesMinor,
    debtSalesMinor,
    totalSalesMinor,
    cashInMinor,
    cashOutMinor,
    expensesMinor,
    expectedCashMinor,
  };
}

export function reconcileShift(
  input: ShiftCashInput & { countedCashMinor: number },
): ShiftReconciliation {
  const summary = calculateExpectedCash(input);
  const countedCashMinor = nonNegativeMinor(input.countedCashMinor, 'countedCashMinor');
  const varianceMinor = countedCashMinor - summary.expectedCashMinor;
  return {
    ...summary,
    countedCashMinor,
    varianceMinor,
    balanced: varianceMinor === 0,
  };
}
