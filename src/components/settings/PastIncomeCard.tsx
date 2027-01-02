import { Box, Paper, Typography } from '@mui/material';
import { dismissIncomeDeposits, labelIncomeDeposits, restoreIncomeDeposits } from '@/app/constants/actions';
import IncomeReview from '@/components/settings/IncomeReview';
import PastIncomeSummary from '@/components/settings/PastIncomeSummary';
import { loadAllRows } from '@/lib/loadAllRows';
import { filterIncomeDeposits, getIncomeCategoryIdsByMonth, getRecordedBankMonths, summarizePastIncome, type DepositSplit, type PastDeposit } from '@/lib/pastIncome';
import type { createServerSupabaseClient } from '@/lib/supabaseServer';
import type { Category, CategoryLayoutPeriod } from '@/types/database';

interface PastIncomeCardProps {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  householdId: string;
  year: number;
  month: number;
  categories: Category[];
  categoryLayouts: CategoryLayoutPeriod[];
}

export default async function PastIncomeCard({ supabase, householdId, year, month, categories, categoryLayouts }: PastIncomeCardProps) {
  const [deposits, accounts, sources, assignments, dismissals, activity] = await Promise.all([
    loadAllRows<PastDeposit>((from, to) => supabase.from('transactions_with_budget_status')
      .select('id, account_id, category_id, has_splits, date, amount_cents, merchant_name, description')
      .eq('household_id', householdId).eq('pending', false).eq('is_budget_excluded', false).lt('amount_cents', 0)
      .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('date').order('id').range(from, to)),
    loadAllRows<{ id: string; type: string }>((from, to) => supabase.from('accounts').select('id, type')
      .eq('household_id', householdId).order('id').range(from, to)),
    loadAllRows<{ id: string; name: string }>((from, to) => supabase.from('income_sources').select('id, name')
      .eq('household_id', householdId).order('name').range(from, to)),
    loadAllRows<{ transaction_id: string; income_source_id: string }>((from, to) => supabase
      .from('transaction_income_sources').select('transaction_id, income_source_id')
      .eq('household_id', householdId).order('transaction_id').range(from, to)),
    loadAllRows<{ transaction_id: string }>((from, to) => supabase
      .from('income_review_dismissals').select('transaction_id')
      .eq('household_id', householdId).order('transaction_id').range(from, to)),
    loadAllRows<{ date: string; account_id: string; pending: boolean }>((from, to) => supabase
      .from('transactions').select('date, account_id, pending')
      .eq('household_id', householdId).eq('pending', false)
      .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('id').range(from, to)),
  ]);

  const dismissedIds = new Set(dismissals.map((row) => row.transaction_id));
  const dismissedDeposits: Pick<PastDeposit, 'id' | 'date' | 'amount_cents' | 'merchant_name' | 'description'>[] = [];
  const ids = [...dismissedIds];
  for (let index = 0; index < ids.length; index += 100) {
    dismissedDeposits.push(...await loadAllRows<Pick<PastDeposit, 'id' | 'date' | 'amount_cents' | 'merchant_name' | 'description'>>(
      (from, to) => supabase.from('transactions').select('id, date, amount_cents, merchant_name, description')
        .eq('household_id', householdId).in('id', ids.slice(index, index + 100))
        .gte('date', `${year}-01-01`).lte('date', `${year}-12-31`).order('date').order('id').range(from, to)));
  }
  dismissedDeposits.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));

  const incomeByMonth = getIncomeCategoryIdsByMonth(categories, categoryLayouts, year);
  const incomeCategoryIds = new Set(incomeByMonth.flatMap((ids) => [...ids]));
  const incomeCategories = categories.filter((category) => incomeCategoryIds.has(category.id));
  const splitIds = deposits.filter((deposit) => deposit.has_splits).map((deposit) => deposit.id);
  const splits: DepositSplit[] = [];
  for (let index = 0; index < splitIds.length; index += 100) {
    splits.push(...await loadAllRows<DepositSplit>((from, to) => supabase.from('transaction_splits')
      .select('transaction_id, category_id, amount_cents')
      .in('transaction_id', splitIds.slice(index, index + 100)).order('id').range(from, to)));
  }
  const bankAccountIds = new Set(accounts.filter((account) => account.type === 'depository').map((account) => account.id));
  const { totals, review } = summarizePastIncome(
    filterIncomeDeposits(deposits, incomeByMonth,
      bankAccountIds, splits),
    new Map(assignments.map((row) => [row.transaction_id, row.income_source_id])),
    incomeCategories.length > 0, dismissedIds);
  const recordedMonths = getRecordedBankMonths(activity, bankAccountIds, year);
  const now = new Date();

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }}>
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1 }}>
        <Typography variant="h6" component="h2">{year} Income</Typography>
        <Box sx={{ display: 'flex', gap: 2 }}>
          {[year - 1, ...(year < now.getFullYear() ? [year + 1] : [])].map((other) => (
            <Box component="a" key={other} href={`/settings?section=budget&year=${other}&month=${month}`}
              sx={{ color: 'inherit', typography: 'body2' }}>View {other}</Box>
          ))}
        </Box>
      </Box>
      <PastIncomeSummary year={year} totals={totals} sources={sources} recordedMonths={recordedMonths} />

      <IncomeReview householdId={householdId} year={year} review={review} dismissedDeposits={dismissedDeposits}
        sources={sources} incomeCategories={incomeCategories} labelAction={labelIncomeDeposits}
        dismissAction={dismissIncomeDeposits} restoreAction={restoreIncomeDeposits} />
    </Paper>
  );
}
