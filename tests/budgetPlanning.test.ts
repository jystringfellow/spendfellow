import assert from 'node:assert/strict';
import test from 'node:test';
import { getAnnualGroupBudgetCents, getPlanningBehavior, getReservePlanning } from '../src/lib/budgetPlanning';
import type { Account, Category, CategoryBudgetPeriod, CategoryLayoutPeriod } from '../src/types/database';

const group = (id: string, key: string | null = null): Category => ({
  id, name: id, group_key: key, is_group: true, is_income: false,
  parent_category_id: null, sort_order: 0, default_monthly_budget_cents: 0,
} as Category);
const account = (category: Account['balance_category'], balance: number | null): Account => ({
  id: category, name: category, balance_category: category, current_balance_cents: balance,
  is_active: true, type: 'depository', subtype: null,
} as Account);

test('explicit group behavior overrides legacy keys', () => {
  assert.equal(getPlanningBehavior(group('one', 'bigWants')), 'tracking');
  assert.equal(getPlanningBehavior({ ...group('one', 'bigWants'), planning_behavior: 'recurring' }), 'recurring');
  assert.equal(getPlanningBehavior(group('custom')), 'recurring');
});

test('annual group budgets sum effective monthly amounts and category layouts', () => {
  const categories = [group('needs'), group('other'), {
    ...group('food'), is_group: false, parent_category_id: 'needs', default_monthly_budget_cents: 100,
  }];
  const periods = [
    { category_id: 'food', year: 2027, start_month: 1, amount_cents: 100 },
    { category_id: 'food', year: 2027, start_month: 7, amount_cents: 200 },
  ] as CategoryBudgetPeriod[];
  const layouts = [
    { category_id: 'needs', is_visible: true, start_year: 2027, start_month: 1, end_year: null, end_month: null },
    { category_id: 'other', is_visible: true, start_year: 2027, start_month: 1, end_year: null, end_month: null },
    { category_id: 'food', parent_category_id: 'needs', is_visible: true, start_year: 2027, start_month: 1, end_year: null, end_month: null },
    { category_id: 'food', parent_category_id: 'other', is_visible: true, start_year: 2027, start_month: 10, end_year: null, end_month: null },
  ] as CategoryLayoutPeriod[];
  assert.equal(getAnnualGroupBudgetCents('needs', categories, layouts, periods, 2027), 1200);
  assert.equal(getAnnualGroupBudgetCents('other', categories, layouts, periods, 2027), 600);
});

test('reserve excludes investments, deducts debt and reports a shortfall', () => {
  const result = getReservePlanning([
    account('checking', 1000), account('savings', 2000), account('ccDebt', -500),
    account('investments', 100_000),
  ], 300, 10);
  assert.equal(result.complete, true);
  assert.equal(result.liquidCents, 2500);
  assert.equal(result.reserveCents, 3000);
  assert.equal(result.capacityCents, 0);
  assert.equal(result.shortfallCents, 500);
  assert.equal(getReservePlanning([account('checking', null)], 300, 10).complete, false);
  assert.equal(getReservePlanning([], 300, 10).complete, false);
  assert.equal(getReservePlanning([account('checking', -200), account('ccDebt', 100)], 0, 12).liquidCents, -300);
});
