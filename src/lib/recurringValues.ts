import { getMonthlyPlanningAmountCents, isRecurringValueEnded, resolveRecurringValueAmount } from './constantPeriods';
import type { RecurringFrequency, RecurringPlanningRole, RecurringValue, RecurringValueDependency, RecurringValuePeriod } from '@/types/database';

interface EffectiveRecurringValue extends RecurringValue {
  effective_bill_amount_cents: number;
  effective_fixed_amount_cents: number;
  effective_start_month: number | null;
  effective_start_year: number | null;
  effective_billing_frequency: RecurringFrequency;
  planning_role: RecurringPlanningRole;
  include_in_baseline: boolean;
  estimate_specified: boolean;
}

export interface ResolvedRecurringValue extends EffectiveRecurringValue {
  effective_bill_amount_cents: number;
  calculated_amount_cents: number;
  effective_fixed_amount_cents: number;
  effective_start_month: number | null;
  dependencies: EffectiveRecurringValue[];
}

export function resolveRecurringValues(
  recurringValues: RecurringValue[],
  dependencies: RecurringValueDependency[],
  periods: RecurringValuePeriod[] = [],
  year?: number,
  month?: number
): ResolvedRecurringValue[] {
  const effectiveValues: EffectiveRecurringValue[] = recurringValues.map((value) => {
    if (value.kind !== 'fixed' || year === undefined || month === undefined) {
      const monthlyAmountCents =
        value.kind === 'fixed'
          ? getMonthlyPlanningAmountCents(value.amount_cents, value.billing_frequency)
          : value.amount_cents;

      return {
        ...value,
        effective_bill_amount_cents: value.amount_cents,
        effective_fixed_amount_cents: monthlyAmountCents,
        effective_start_month: null,
        effective_start_year: null,
        effective_billing_frequency: value.billing_frequency,
        planning_role: 'none',
        include_in_baseline: false,
        estimate_specified: true,
      };
    }

    const resolvedAmount = resolveRecurringValueAmount(value.id, value.amount_cents, periods, year, month);
    const frequency = resolvedAmount.period?.billing_frequency ?? value.billing_frequency;

    return {
      ...value,
      amount_cents: resolvedAmount.amount_cents,
      effective_bill_amount_cents: resolvedAmount.amount_cents,
      effective_fixed_amount_cents: isRecurringValueEnded(value, year, month)
        ? 0
        : getMonthlyPlanningAmountCents(resolvedAmount.amount_cents, frequency),
      effective_start_month: resolvedAmount.effective_start_month,
      effective_start_year: resolvedAmount.period?.year ?? null,
      effective_billing_frequency: frequency,
      planning_role: resolvedAmount.period?.planning_role ?? 'none',
      include_in_baseline: resolvedAmount.period?.include_in_baseline ?? false,
      estimate_specified: resolvedAmount.period?.estimate_specified ?? true,
    };
  });
  const valuesById = new Map(effectiveValues.map((value) => [value.id, value]));
  const dependencyIdsByValueId = dependencies.reduce<Map<string, string[]>>((result, dependency) => {
    const currentDependencies = result.get(dependency.recurring_value_id) ?? [];
    currentDependencies.push(dependency.depends_on_recurring_value_id);
    result.set(dependency.recurring_value_id, currentDependencies);
    return result;
  }, new Map());

  return effectiveValues.map((value) => {
    const valueDependencies = (dependencyIdsByValueId.get(value.id) ?? [])
      .map((dependencyId) => valuesById.get(dependencyId))
      .filter((dependency): dependency is EffectiveRecurringValue => Boolean(dependency));

    if (value.kind !== 'formula') {
      return {
        ...value,
        calculated_amount_cents: value.effective_fixed_amount_cents,
        effective_bill_amount_cents: value.effective_bill_amount_cents,
        effective_fixed_amount_cents: value.effective_fixed_amount_cents,
        dependencies: valueDependencies,
      };
    }

    const dependencyTotalCents = valueDependencies.reduce(
      (total, dependency) => total + dependency.effective_fixed_amount_cents,
      0
    );

    const calculatedAmountCents =
      value.formula_operator === 'negative_sum' ? -dependencyTotalCents : dependencyTotalCents;

    return {
      ...value,
      calculated_amount_cents: calculatedAmountCents,
      effective_bill_amount_cents: value.effective_bill_amount_cents,
      effective_fixed_amount_cents: value.effective_fixed_amount_cents,
      dependencies: valueDependencies,
    };
  });
}

export function formatFormulaDescription(value: ResolvedRecurringValue): string {
  if (value.kind !== 'formula') {
    return 'Fixed';
  }

  const dependencyNames = value.dependencies.map((dependency) => dependency.name).join(' + ');

  if (!dependencyNames) {
    return value.formula_operator === 'negative_sum' ? '-(empty)' : 'empty';
  }

  return value.formula_operator === 'negative_sum' ? `-(${dependencyNames})` : dependencyNames;
}
