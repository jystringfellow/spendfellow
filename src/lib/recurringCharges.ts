import type { RecurringChargeLink, RecurringFrequency } from '@/types/database';

export function getCoverageMonths(frequency: RecurringFrequency): number {
  return frequency === 'yearly' ? 12 : frequency === 'semiannual' ? 6 : frequency === 'quarterly' ? 3 : frequency === 'every_two_months' ? 2 : 1;
}

function monthIndex(date: string): number {
  return Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
}

/** Spreads a payment over the months it covers; the parts always add up to the payment. */
export function getCoverageAllocations(amountCents: number, coverageStart: string, months: number) {
  const magnitude = Math.abs(amountCents);
  const base = Math.floor(magnitude / months);
  const extra = magnitude - base * months;
  return Array.from({ length: months }, (_, offset) => {
    const index = monthIndex(coverageStart) + offset;
    return {
      year: Math.floor(index / 12),
      month: (index % 12) + 1,
      amountCents: Math.sign(amountCents) * (base + (offset < extra ? 1 : 0)),
    };
  });
}

export function formatCoverage(coverageStart: string, months: number): string {
  const allocations = getCoverageAllocations(months, coverageStart, months);
  const label = ({ year, month }: { year: number; month: number }) =>
    new Date(Date.UTC(year, month - 1)).toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  return months === 1 ? label(allocations[0]) : `${label(allocations[0])} – ${label(allocations[months - 1])}`;
}

export interface LinkedCharge {
  amount_cents: number;
  category_id: string | null;
  is_budget_excluded: boolean;
  splits: { category_id: string | null; amount_cents: number }[];
}

/** Reasons a saved link needs a look, keyed by link id. Links are never adjusted automatically. */
export function getLinkReviewNotes(
  links: RecurringChargeLink[], charges: Map<string, LinkedCharge>
): Map<string, string[]> {
  const notes = new Map<string, string[]>();
  const add = (id: string, note: string) => notes.set(id, [...(notes.get(id) ?? []), note]);
  const total = (rows: { amount_cents: number }[]) => rows.reduce((sum, row) => sum + row.amount_cents, 0);

  for (const link of links) {
    const charge = charges.get(link.transaction_id);
    if (!charge) continue;
    const sameCharge = links.filter((other) => other.transaction_id === link.transaction_id);
    if (charge.is_budget_excluded) add(link.id, 'The charge is now excluded from the budget');
    if (total(sameCharge) > charge.amount_cents) {
      add(link.id, 'Linked amounts are more than the charge');
    } else if ((link.was_split && charge.splits.length === 0) ||
        (charge.splits.length > 0 && total(sameCharge.filter((other) => other.category_id === link.category_id)) >
        total(charge.splits.filter((split) => split.category_id === link.category_id)))) {
      add(link.id, 'The split no longer matches this link');
    }
    // Several charges a month are normal for short cycles, so only longer cycles can overlap.
    const start = monthIndex(link.coverage_start);
    if (links.some((other) => other.id !== link.id &&
        other.recurring_value_id === link.recurring_value_id && (link.coverage_months > 1 || other.coverage_months > 1) &&
        monthIndex(other.coverage_start) < start + link.coverage_months &&
        start < monthIndex(other.coverage_start) + other.coverage_months)) {
      add(link.id, 'Coverage overlaps another payment');
    }
  }
  return notes;
}
