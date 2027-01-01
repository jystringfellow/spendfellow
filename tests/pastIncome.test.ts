import assert from 'node:assert/strict';
import test from 'node:test';
import { filterIncomeDeposits, summarizePastIncome, type PastDeposit } from '../src/lib/pastIncome';

function deposit(id: string, extra: Partial<PastDeposit> = {}): PastDeposit {
  return {
    id, account_id: 'checking', category_id: null, has_splits: false, date: '2026-03-15',
    amount_cents: -1000, merchant_name: null, description: `Example Employer Payroll 26${id}`, ...extra,
  };
}

test('only bank deposits that are uncategorized or income for that month are reviewed', () => {
  const incomeByMonth = Array.from({ length: 12 }, () => new Set(['pay']));
  const kept = filterIncomeDeposits([
    deposit('1'), deposit('2', { category_id: 'pay' }), deposit('3', { category_id: 'groceries' }),
    deposit('4', { account_id: 'card' }),
  ], incomeByMonth, new Set(['checking']));
  assert.deepEqual(kept.map((row) => row.id), ['1', '2']);
});

test('split deposits count only their income lines', () => {
  const incomeByMonth = Array.from({ length: 12 }, () => new Set(['pay']));
  const kept = filterIncomeDeposits(
    [deposit('1', { has_splits: true }), deposit('2', { has_splits: true })], incomeByMonth, new Set(['checking']), [
      { transaction_id: '1', category_id: 'pay', amount_cents: -100 },
      { transaction_id: '1', category_id: 'groceries', amount_cents: -900 },
      { transaction_id: '2', category_id: 'groceries', amount_cents: -1000 },
    ]);
  assert.deepEqual(kept.map((row) => [row.id, row.amount_cents]), [['1', -100]]);
});

test('dated payroll deposits group together and stay listed until source and category are set', () => {
  const { totals, review } = summarizePastIncome(
    [deposit('1', { category_id: 'pay' }), deposit('2'), deposit('3')],
    new Map([['1', 'employer'], ['2', 'employer']]), true);
  assert.deepEqual(totals, [{ sourceId: 'employer', count: 2, totalCents: 2000 }]);
  assert.equal(review.length, 1);
  assert.deepEqual(review[0].deposits.map((row) => row.id), ['2', '3']);
  assert.equal(review[0].suggestedSourceId, 'employer');
});
