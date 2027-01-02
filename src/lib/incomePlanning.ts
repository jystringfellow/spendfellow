import { getAnnualFrequency, isRecurringValueEnded, resolveRecurringValueAmount } from '@/lib/constantPeriods';
import type { RecurringValue, RecurringValuePeriod } from '@/types/database';

export type IncomeScenario = 'baseline' | 'regular' | 'projected';

export interface IncomePlan {
  baselineCents: number;
  regularCents: number;
  variableCents: number;
  savingsCents: number;
  baselineSources: number;
  regularSources: number;
  variableSources: number;
  savingsSources: number;
  unspecifiedVariableSources: number;
}

export function getIncomePlanForMonth(
  values: RecurringValue[],
  periods: RecurringValuePeriod[],
  year: number,
  month: number
): IncomePlan {
  const plan: IncomePlan = {
    baselineCents: 0, regularCents: 0, variableCents: 0, savingsCents: 0,
    baselineSources: 0, regularSources: 0, variableSources: 0, savingsSources: 0,
    unspecifiedVariableSources: 0,
  };
  values.filter((value) => value.is_active && value.kind === 'fixed' &&
    !isRecurringValueEnded(value, year, month)).forEach((value) => {
    const resolved = resolveRecurringValueAmount(value.id, value.amount_cents, periods, year, month);
    const period = resolved.period;
    if (!period || !period.planning_role || period.planning_role === 'none') return;
    const monthly = resolved.amount_cents * getAnnualFrequency(period.billing_frequency ?? value.billing_frequency) / 12;
    if (period.planning_role === 'regular_income') {
      plan.regularCents += monthly;
      plan.regularSources += 1;
      if (period.include_in_baseline) {
        plan.baselineCents += monthly;
        plan.baselineSources += 1;
      }
    } else if (period.planning_role === 'variable_income') {
      if (period.estimate_specified === false) plan.unspecifiedVariableSources += 1;
      else {
        plan.variableSources += 1;
        plan.variableCents += monthly;
      }
    } else if (period.planning_role === 'savings') {
      plan.savingsSources += 1;
      plan.savingsCents += monthly;
    }
  });
  return plan;
}

export function hasScenarioIncome(plan: IncomePlan, scenario: IncomeScenario): boolean {
  if (scenario === 'baseline') return plan.baselineSources > 0;
  return plan.regularSources > 0 || (scenario === 'projected' && plan.variableSources > 0);
}

export function scenarioIncomeCents(plan: IncomePlan, scenario: IncomeScenario): number {
  if (scenario === 'baseline') return plan.baselineCents;
  return plan.regularCents + (scenario === 'projected' ? plan.variableCents : 0);
}
