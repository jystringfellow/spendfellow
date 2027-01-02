import assert from 'node:assert/strict';
import test from 'node:test';
import { getIncomePlanForMonth, hasScenarioIncome, scenarioIncomeCents } from '../src/lib/incomePlanning';
import { getAnnualFrequency, resolveRecurringValueAmount } from '../src/lib/constantPeriods';
import type { RecurringValue, RecurringValuePeriod } from '../src/types/database';

const value = (id: string): RecurringValue => ({
  id, kind: 'fixed', is_active: true, amount_cents: 0, billing_frequency: 'monthly',
} as RecurringValue);
const period = (id: string, year: number, month: number, options: Partial<RecurringValuePeriod>): RecurringValuePeriod => ({
  recurring_value_id: id, year, start_month: month, amount_cents: 0, ...options,
} as RecurringValuePeriod);

test('income scenarios and savings use effective, annualized source amounts', () => {
  const values = ['a', 'b', 'bonus', 'savings'].map(value);
  const periods = [
    period('a', 2026, 1, { planning_role: 'regular_income', include_in_baseline: true, amount_cents: 12000, billing_frequency: 'biweekly' }),
    period('a', 2027, 7, { planning_role: 'regular_income', include_in_baseline: true, amount_cents: 24000, billing_frequency: 'biweekly' }),
    period('b', 2027, 1, { planning_role: 'regular_income', amount_cents: 3000, billing_frequency: 'monthly' }),
    period('bonus', 2027, 1, { planning_role: 'variable_income', amount_cents: 12000, billing_frequency: 'yearly', estimate_specified: true }),
    period('savings', 2027, 1, { planning_role: 'savings', amount_cents: 1200, billing_frequency: 'quarterly' }),
  ];
  const jan = getIncomePlanForMonth(values, periods, 2027, 1);
  assert.equal(scenarioIncomeCents(jan, 'baseline'), 26000);
  assert.equal(scenarioIncomeCents(jan, 'regular'), 29000);
  assert.equal(scenarioIncomeCents(jan, 'projected'), 30000);
  assert.equal(jan.savingsCents, 400);
  assert.equal(scenarioIncomeCents(getIncomePlanForMonth(values, periods, 2027, 7), 'baseline'), 52000);
  assert.equal(getIncomePlanForMonth(values, periods, 2025, 12).regularSources, 0);
});

test('income plans omit ended intervals without changing later resumed months', () => {
  const source = {
    ...value('a'),
    ended_intervals: [{ ended_month: '2026-12-01', resumed_month: '2027-03-01' }],
  };
  const periods = [period('a', 2026, 1, {
    planning_role: 'regular_income', amount_cents: 5000, billing_frequency: 'monthly',
  })];
  assert.equal(getIncomePlanForMonth([source], periods, 2026, 11).regularCents, 5000);
  assert.equal(getIncomePlanForMonth([source], periods, 2027, 2).regularCents, 0);
  assert.equal(getIncomePlanForMonth([source], periods, 2027, 3).regularCents, 5000);
});

test('unspecified and explicitly zero variable estimates remain distinct', () => {
  const values = [value('missing'), value('zero')];
  const periods = [
    period('missing', 2027, 1, { planning_role: 'variable_income', billing_frequency: 'yearly', estimate_specified: false }),
    period('zero', 2027, 1, { planning_role: 'variable_income', billing_frequency: 'yearly', estimate_specified: true }),
  ];
  const plan = getIncomePlanForMonth(values, periods, 2027, 1);
  assert.equal(plan.variableCents, 0);
  assert.equal(plan.unspecifiedVariableSources, 1);
  assert.equal(hasScenarioIncome(plan, 'regular'), false);
  assert.equal(hasScenarioIncome(plan, 'projected'), true);
});

test('all supported frequencies normalize to their annual occurrence counts', () => {
  assert.deepEqual(
    (['weekly', 'biweekly', 'twice_monthly', 'monthly', 'quarterly', 'yearly'] as const).map(getAnnualFrequency),
    [52, 26, 24, 12, 4, 1]
  );
});

test('only planning amounts carry into later years; ordinary recurring changes stay in their year', () => {
  const period = (planning_role: 'none' | 'savings') => [
    { recurring_value_id: 'value', year: 2026, start_month: 3, amount_cents: 500, planning_role },
  ] as RecurringValuePeriod[];
  assert.equal(resolveRecurringValueAmount('value', 100, period('savings'), 2027, 1).amount_cents, 500);
  assert.equal(resolveRecurringValueAmount('value', 100, period('none'), 2027, 1).amount_cents, 100);
  assert.equal(resolveRecurringValueAmount('value', 100, period('none'), 2026, 4).amount_cents, 500);
});
