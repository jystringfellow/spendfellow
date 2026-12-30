import assert from 'node:assert/strict';
import test from 'node:test';
import {
  aggregateMonthlySpendingByCategory,
  getCategoryLinesActualCents,
  getDisplayActualCents,
  getMonthlyBalanceSummaries,
  getYearBalanceRows,
} from '../src/lib/budgetSummary';
import type { Account, AccountBalanceSnapshot } from '../src/types/database';

function makeAccount(overrides: Partial<Account>): Account {
  return {
    id: 'account-1',
    user_id: 'user-1',
    household_id: 'household-1',
    plaid_account_id: null,
    plaid_item_id: null,
    plaid_environment: null,
    source: 'plaid',
    name: 'Checking',
    official_name: null,
    type: 'depository',
    subtype: 'checking',
    balance_category: null,
    current_balance_cents: 100_000,
    available_balance_cents: 100_000,
    currency_code: 'USD',
    is_active: true,
    last_balance_sync_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeSnapshot(overrides: Partial<AccountBalanceSnapshot>): AccountBalanceSnapshot {
  return {
    id: 'snapshot-1',
    user_id: 'user-1',
    household_id: 'household-1',
    account_id: 'account-1',
    current_balance_cents: 100_000,
    available_balance_cents: 100_000,
    currency_code: 'USD',
    recorded_at: '2026-10-01T12:00:00.000Z',
    created_at: '2026-10-01T12:00:00.000Z',
    ...overrides,
  };
}

test('aggregateMonthlySpendingByCategory sums multiple rows for the same category and month', () => {
  const spending = aggregateMonthlySpendingByCategory([
    { category_id: 'cat-bills', month: 10, total_cents: 254_993 },
    { category_id: 'cat-bills', month: 10, total_cents: 324_701 },
    { category_id: 'cat-fun', month: 10, total_cents: 32_775 },
    { category_id: 'cat-fun', month: 10, total_cents: -69_951 },
    { category_id: 'cat-bills', month: 11, total_cents: 542_184 },
  ]);

  assert.equal(spending.get('cat-bills:10'), 579_694);
  assert.equal(spending.get('cat-fun:10'), -37_176);
  assert.equal(spending.get('cat-bills:11'), 542_184);
});

test('getCategoryLinesActualCents nets reversals before applying display sign for income and savings', () => {
  const incomeLines = [{ amount_cents: -500_000 }, { amount_cents: 20_000 }];
  const savingsLines = [{ amount_cents: -150_000 }, { amount_cents: 25_000 }];
  const expenseLines = [{ amount_cents: 20_000 }, { amount_cents: -5_000 }];

  const expectedIncome = getDisplayActualCents(-500_000 + 20_000, 'income');
  const expectedSavings = getDisplayActualCents(-150_000 + 25_000, 'savings');
  const expectedExpense = getDisplayActualCents(20_000 - 5_000, 'expense');

  assert.equal(getCategoryLinesActualCents(incomeLines, 'income'), expectedIncome);
  assert.equal(expectedIncome, 480_000);
  assert.equal(getCategoryLinesActualCents(savingsLines, 'savings'), expectedSavings);
  assert.equal(expectedSavings, 125_000);
  assert.equal(getCategoryLinesActualCents(expenseLines, 'expense'), expectedExpense);
  assert.equal(expectedExpense, 15_000);
});

test('monthly and yearly balance summaries match and do not pull snapshots from adjacent months', () => {
  const accounts: Account[] = [
    makeAccount({
      id: 'acct-checking',
      name: 'Checking',
      type: 'depository',
      subtype: 'checking',
      current_balance_cents: 999_999,
    }),
    makeAccount({
      id: 'acct-savings',
      name: 'Savings',
      type: 'depository',
      subtype: 'savings',
      current_balance_cents: 888_888,
    }),
    makeAccount({
      id: 'acct-cc',
      name: 'Credit Card',
      type: 'credit',
      subtype: 'credit card',
      current_balance_cents: 77_777,
    }),
    makeAccount({
      id: 'acct-invest',
      name: 'Brokerage',
      type: 'investment',
      subtype: 'brokerage',
      current_balance_cents: 400_000_00,
    }),
  ];

  const snapshots: AccountBalanceSnapshot[] = [
    // Late Sept snapshot is closer in raw hours to Oct 1 00:00Z than Oct 1 15:00Z,
    // but must stay scoped to September.
    makeSnapshot({
      id: 'snap-sep-checking',
      account_id: 'acct-checking',
      current_balance_cents: 29_000_00,
      recorded_at: '2026-09-30T22:00:00.000Z',
    }),
    makeSnapshot({
      id: 'snap-oct-checking',
      account_id: 'acct-checking',
      current_balance_cents: 30_000_00,
      recorded_at: '2026-10-01T15:00:00.000Z',
    }),
    makeSnapshot({
      id: 'snap-oct-savings',
      account_id: 'acct-savings',
      current_balance_cents: 416_000_00,
      recorded_at: '2026-10-02T10:00:00.000Z',
    }),
    makeSnapshot({
      id: 'snap-oct-cc',
      account_id: 'acct-cc',
      current_balance_cents: 5_100_00,
      recorded_at: '2026-10-01T15:00:00.000Z',
    }),
    // Investment account first tracked in November; must not leak back into October.
    makeSnapshot({
      id: 'snap-nov-invest',
      account_id: 'acct-invest',
      current_balance_cents: 404_000_00,
      recorded_at: '2026-11-01T12:00:00.000Z',
    }),
  ];

  const currentYearMonth = { year: 2026, month: 12 };
  const octMonthly = getMonthlyBalanceSummaries(accounts, snapshots, 2026, 10, currentYearMonth);
  const yearRows = getYearBalanceRows(accounts, snapshots, 2026, currentYearMonth);

  const byKey = new Map(octMonthly.map((summary) => [summary.key, summary.balanceCents]));
  assert.equal(byKey.get('checking'), 30_000_00);
  assert.equal(byKey.get('savings'), 416_000_00);
  assert.equal(byKey.get('ccDebt'), -5_100_00);
  assert.equal(byKey.get('investments'), 0);

  const rowByLabel = new Map(yearRows.map((row) => [row.label, row.values]));
  // October is index 9
  assert.equal(rowByLabel.get('Cash Balance')?.[9], 446_000_00);
  assert.equal(rowByLabel.get('CC Debt')?.[9], -5_100_00);
  assert.equal(rowByLabel.get('Liquid')?.[9], 440_900_00);
  assert.equal(rowByLabel.get('Investment Balance')?.[9], 0);
  assert.equal(rowByLabel.get('Overall Balance')?.[9], 440_900_00);

  // Current month (December, index 11) falls back to account.current_balance_cents consistently in both views
  const decMonthly = getMonthlyBalanceSummaries(accounts, snapshots, 2026, 12, currentYearMonth);
  const decByKey = new Map(decMonthly.map((summary) => [summary.key, summary.balanceCents]));
  assert.equal(
    (decByKey.get('checking') ?? 0) + (decByKey.get('savings') ?? 0),
    rowByLabel.get('Cash Balance')?.[11]
  );
  assert.equal(decByKey.get('ccDebt'), rowByLabel.get('CC Debt')?.[11]);
  assert.equal(decByKey.get('investments'), rowByLabel.get('Investment Balance')?.[11]);
});
