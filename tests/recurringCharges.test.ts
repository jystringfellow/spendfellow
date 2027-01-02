import assert from 'node:assert/strict';
import test from 'node:test';
import { getMonthlyPlanningAmountCents, resolveRecurringValueAmount } from '../src/lib/constantPeriods';
import { getCoverageAllocations, getCoverageMonths, getLinkReviewNotes, type LinkedCharge } from '../src/lib/recurringCharges';
import { resolveRecurringValues } from '../src/lib/recurringValues';
import type { RecurringChargeLink, RecurringValue, RecurringValuePeriod } from '../src/types/database';

const link = (id: string, overrides: Partial<RecurringChargeLink> = {}): RecurringChargeLink => ({
  id, household_id: 'h', transaction_id: id, recurring_value_id: 'item', category_id: 'c', was_split: false,
  amount_cents: 1000, coverage_start: '2027-01-01', coverage_months: 12, created_at: '', ...overrides,
});
const charge = (overrides: Partial<LinkedCharge> = {}): LinkedCharge => ({
  amount_cents: 1000, category_id: 'c', is_budget_excluded: false, splits: [], ...overrides,
});

test('coverage splits a payment exactly and crosses years', () => {
  const allocations = getCoverageAllocations(10000, '2026-11-01', 3);
  assert.deepEqual(allocations.map((part) => [part.year, part.month, part.amountCents]),
    [[2026, 11, 3334], [2026, 12, 3333], [2027, 1, 3333]]);
});

test('a bill every two months covers two months and averages to half', () => {
  assert.equal(getCoverageMonths('every_two_months'), 2);
  assert.equal(getMonthlyPlanningAmountCents(9000, 'every_two_months'), 4500);
});

test('flags overlapping coverage and splits that no longer match', () => {
  const links = [
    link('a'),
    link('b', { coverage_start: '2027-12-01' }),
    link('c', { recurring_value_id: 'other', coverage_months: 1 }),
    link('d', { recurring_value_id: 'other', coverage_months: 1 }),
  ];
  const notes = getLinkReviewNotes(links, new Map([
    ['a', charge()], ['b', charge({ splits: [{ category_id: 'x', amount_cents: 1000 }] })],
    ['c', charge()], ['d', charge({ amount_cents: 900 })],
  ]));
  assert.deepEqual(notes.get('a'), ['Coverage overlaps another payment']);
  assert.deepEqual(notes.get('b'), ['The split no longer matches this link', 'Coverage overlaps another payment']);
  assert.equal(notes.has('c'), false);
  assert.deepEqual(notes.get('d'), ['Linked amounts are more than the charge']);
});

test('flags removed split links but preserves unsplit links when their category changes', () => {
  const links = [link('split', { was_split: true }), link('unsplit')];
  const notes = getLinkReviewNotes(links, new Map([
    ['split', charge({ category_id: 'c' })],
    ['unsplit', charge({ category_id: 'new' })],
  ]));
  assert.deepEqual(notes.get('split'), ['The split no longer matches this link', 'Coverage overlaps another payment']);
  assert.deepEqual(notes.get('unsplit'), ['Coverage overlaps another payment']);
});

test('flags overlap between longer and single-month coverage, but not two monthly payments', () => {
  const links = [
    link('annual'),
    link('monthly', { coverage_months: 1 }),
    link('monthly2', { recurring_value_id: 'other', coverage_months: 1 }),
    link('monthly3', { recurring_value_id: 'other', coverage_months: 1 }),
  ];
  const notes = getLinkReviewNotes(links, new Map(links.map((row) => [row.transaction_id, charge()])));
  assert.deepEqual(notes.get('annual'), ['Coverage overlaps another payment']);
  assert.deepEqual(notes.get('monthly'), ['Coverage overlaps another payment']);
  assert.equal(notes.has('monthly2'), false);
  assert.equal(notes.has('monthly3'), false);
});

const period = (year: number, amount: number, carry_forward: boolean) => ({
  recurring_value_id: 'item', year, start_month: 3, amount_cents: amount, carry_forward, planning_role: 'none',
}) as RecurringValuePeriod;

test('new price changes carry forward while older ones stay in their year', () => {
  const amountIn = (periods: RecurringValuePeriod[], year: number) =>
    resolveRecurringValueAmount('item', 100, periods, year, 6).amount_cents;
  assert.equal(amountIn([period(2026, 200, true)], 2027), 200);
  assert.equal(amountIn([period(2026, 200, false)], 2027), 100);
  assert.equal(amountIn([period(2026, 200, true)], 2025), 100);
});

test('ended items stop counting from the end month only', () => {
  const item = {
    id: 'item', kind: 'fixed', amount_cents: 12000, billing_frequency: 'semiannual', ended_month: '2027-04-01',
  } as RecurringValue;
  const monthly = (month: number) => resolveRecurringValues([item], [], [], 2027, month)[0].calculated_amount_cents;
  assert.equal(monthly(3), 2000);
  assert.equal(monthly(4), 0);
});

test('resumed items preserve every historical gap and current end', () => {
  const item = {
    id: 'item', kind: 'fixed', amount_cents: 12000, billing_frequency: 'semiannual',
    ended_intervals: [
      { ended_month: '2026-11-01', resumed_month: '2027-03-01' },
      { ended_month: '2027-05-01', resumed_month: '2027-07-01' },
    ],
    ended_month: '2027-10-01',
  } as RecurringValue;
  const monthly = (year: number, month: number) => resolveRecurringValues([item], [], [], year, month)[0].calculated_amount_cents;
  assert.deepEqual([[2026, 10], [2026, 11], [2027, 2], [2027, 3], [2027, 5], [2027, 7], [2027, 10]]
    .map(([year, month]) => monthly(year, month)), [2000, 0, 0, 2000, 0, 2000, 0]);
});
