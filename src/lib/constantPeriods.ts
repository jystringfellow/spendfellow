import type { CategoryBudgetPeriod, RecurringFrequency, RecurringValue, RecurringValuePeriod } from '@/types/database';

export interface ResolvedPeriodAmount<TPeriod> {
  amount_cents: number;
  effective_start_month: number | null;
  period: TPeriod | null;
}

export interface DatedPeriod {
  id: string;
  year: number;
  start_month: number;
}

export const monthOptions = [
  { value: 1, label: 'Jan' },
  { value: 2, label: 'Feb' },
  { value: 3, label: 'Mar' },
  { value: 4, label: 'Apr' },
  { value: 5, label: 'May' },
  { value: 6, label: 'Jun' },
  { value: 7, label: 'Jul' },
  { value: 8, label: 'Aug' },
  { value: 9, label: 'Sep' },
  { value: 10, label: 'Oct' },
  { value: 11, label: 'Nov' },
  { value: 12, label: 'Dec' },
];

export function getMonthlyPlanningAmountCents(
  amountCents: number,
  billingFrequency: RecurringFrequency
): number {
  return Math.round(amountCents * getAnnualFrequency(billingFrequency) / 12);
}

export function getAnnualFrequency(frequency: RecurringFrequency): number {
  return { weekly: 52, biweekly: 26, twice_monthly: 24, monthly: 12, every_two_months: 6, quarterly: 4, semiannual: 2, yearly: 1 }[frequency];
}

export function isRecurringValueEnded(
  value: Pick<RecurringValue, 'ended_month' | 'ended_intervals'>,
  year: number,
  month: number
): boolean {
  const date = `${year}-${String(month).padStart(2, '0')}-01`;
  return Boolean(value.ended_month && value.ended_month <= date) ||
    (value.ended_intervals ?? []).some((interval) => interval.ended_month <= date && date < interval.resumed_month);
}

export function clampMonth(month: number): number {
  if (month < 1) {
    return 1;
  }

  if (month > 12) {
    return 12;
  }

  return month;
}

export function getSupersededPeriodIds(
  periods: DatedPeriod[],
  effectiveYear: number,
  effectiveStartMonth: number
): string[] {
  return periods
    .filter(
      (period) =>
        period.year > effectiveYear ||
        (period.year === effectiveYear && period.start_month > effectiveStartMonth)
    )
    .map((period) => period.id);
}

export function resolveCategoryBudgetAmount(
  categoryId: string,
  fallbackAmountCents: number,
  periods: CategoryBudgetPeriod[],
  year: number,
  month: number
): ResolvedPeriodAmount<CategoryBudgetPeriod> {
  const period = periods
    .filter(
      (candidate) =>
        candidate.category_id === categoryId &&
        candidate.year === year &&
        candidate.start_month <= month
    )
    .sort((a, b) => b.start_month - a.start_month)[0];

  return {
    amount_cents: period?.amount_cents ?? fallbackAmountCents,
    effective_start_month: period?.start_month ?? null,
    period: period ?? null,
  };
}

export function resolveRecurringValueAmount(
  recurringValueId: string,
  fallbackAmountCents: number,
  periods: RecurringValuePeriod[],
  year: number,
  month: number
): ResolvedPeriodAmount<RecurringValuePeriod> {
  const latest = periods
    .filter(
      (candidate) =>
        candidate.recurring_value_id === recurringValueId &&
        (candidate.year < year || (candidate.year === year && candidate.start_month <= month))
    )
    .sort((a, b) => b.year - a.year || b.start_month - a.start_month)[0];
  // Income, savings, and newer price changes continue into later years; older expense changes stay in their year.
  const carriesForward = Boolean(latest?.carry_forward) ||
    (Boolean(latest?.planning_role) && latest.planning_role !== 'none');
  const period = latest && (latest.year === year || carriesForward) ? latest : undefined;

  return {
    amount_cents: period?.amount_cents ?? fallbackAmountCents,
    effective_start_month: period?.start_month ?? null,
    period: period ?? null,
  };
}
