import type { SupabaseClient } from '@supabase/supabase-js';
import { loadAllRows } from '@/lib/loadAllRows';
import { getLinkReviewNotes, type LinkedCharge } from '@/lib/recurringCharges';
import type { RecurringChargeLink } from '@/types/database';

export interface RecurringHistoryEntry extends RecurringChargeLink {
  date: string;
  label: string;
  notes: string[];
}

interface ChargeRow {
  id: string;
  date: string;
  merchant_name: string | null;
  description: string;
  amount_cents: number;
  category_id: string | null;
  is_budget_excluded: boolean;
}

/** Linked payments per recurring item, newest first. */
export async function loadRecurringHistory(supabase: SupabaseClient, householdId: string) {
  const links = await loadAllRows<RecurringChargeLink>((from, to) => supabase
    .from('recurring_charge_links').select('*').eq('household_id', householdId).order('id').range(from, to));
  const ids = [...new Set(links.map((link) => link.transaction_id))];
  const charges = new Map<string, LinkedCharge & ChargeRow>();

  // Small batches keep the id filter within URL limits.
  for (let offset = 0; offset < ids.length; offset += 100) {
    const batch = ids.slice(offset, offset + 100);
    const [transactions, splits] = await Promise.all([
      supabase.from('transactions_with_budget_status')
        .select('id, date, merchant_name, description, amount_cents, category_id, is_budget_excluded').in('id', batch),
      loadAllRows<{ transaction_id: string; category_id: string | null; amount_cents: number }>((from, to) => supabase
        .from('transaction_splits').select('transaction_id, category_id, amount_cents')
        .in('transaction_id', batch).order('id').range(from, to)),
    ]);
    if (transactions.error) throw new Error(transactions.error.message);
    for (const row of transactions.data as ChargeRow[]) {
      charges.set(row.id, { ...row, splits: splits.filter((split) => split.transaction_id === row.id) });
    }
  }

  const notes = getLinkReviewNotes(links, charges);
  const history = new Map<string, RecurringHistoryEntry[]>();
  for (const link of links) {
    const charge = charges.get(link.transaction_id);
    if (!charge) continue;
    const entry = { ...link, date: charge.date, label: charge.merchant_name || charge.description, notes: notes.get(link.id) ?? [] };
    history.set(link.recurring_value_id, [...(history.get(link.recurring_value_id) ?? []), entry]);
  }
  for (const entries of history.values()) entries.sort((a, b) => b.date.localeCompare(a.date));
  return history;
}
