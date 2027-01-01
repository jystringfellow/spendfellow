import { Box, Button, Checkbox, Paper, Table, TableBody, TableCell, TableContainer, TableHead, TableRow, TextField, Typography } from '@mui/material';
import { labelIncomeDeposits } from '@/app/constants/actions';
import { formatCurrency } from '@/lib/money';
import { loadAllRows } from '@/lib/loadAllRows';
import { filterIncomeDeposits, getIncomeCategoryIdsByMonth, summarizePastIncome, type DepositSplit, type PastDeposit } from '@/lib/pastIncome';
import type { createServerSupabaseClient } from '@/lib/supabaseServer';
import type { Category, CategoryLayoutPeriod } from '@/types/database';

const GROUP_LIMIT = 25;

interface PastIncomeCardProps {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  householdId: string;
  year: number;
  month: number;
  categories: Category[];
  categoryLayouts: CategoryLayoutPeriod[];
}

export default async function PastIncomeCard({ supabase, householdId, year, month, categories, categoryLayouts }: PastIncomeCardProps) {
  const [deposits, accounts, sources, assignments] = await Promise.all([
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
  ]);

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
  const { totals, review } = summarizePastIncome(
    filterIncomeDeposits(deposits, incomeByMonth,
      new Set(accounts.filter((account) => account.type === 'depository').map((account) => account.id)), splits),
    new Map(assignments.map((row) => [row.transaction_id, row.income_source_id])),
    incomeCategories.length > 0);
  const sourceNames = new Map(sources.map((source) => [source.id, source.name]));
  const categoryNames = new Map(incomeCategories.map((category) => [category.id, category.name]));
  const now = new Date();
  const months = year < now.getFullYear() ? 12 : year === now.getFullYear() ? now.getMonth() + 1 : 1;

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
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
        Record who paid each deposit and what type of income it was. Your budgets stay the same. Imported spreadsheet entries are not listed.
      </Typography>
      {totals.length ? (
        <TableContainer>
          <Table size="small" aria-label="income by payer">
            <TableHead><TableRow><TableCell>Paid by</TableCell><TableCell align="right">Deposits</TableCell><TableCell align="right">Total</TableCell><TableCell align="right">Average over {months} {months === 1 ? 'month' : 'months'}</TableCell></TableRow></TableHead>
            <TableBody>
              {totals.map((total) => (
                <TableRow key={total.sourceId}>
                  <TableCell>{sourceNames.get(total.sourceId)}</TableCell>
                  <TableCell align="right">{total.count}</TableCell>
                  <TableCell align="right">{formatCurrency(total.totalCents)}</TableCell>
                  <TableCell align="right">{formatCurrency(Math.round(total.totalCents / months))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </TableContainer>
      ) : <Typography variant="body2">No payers recorded yet.</Typography>}

      {review.length ? (
        <>
          <Typography variant="subtitle2" sx={{ mt: 3 }}>Deposits to review</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            These are missing who paid or an income type. Uncheck any that differ, such as a bonus, and apply them separately. Leave anything that is not income alone. To change an existing choice, edit the transaction.
          </Typography>
          <datalist id="past-income-sources">
            {sources.map((source) => <option key={source.id} value={source.name} />)}
          </datalist>
          {review.slice(0, GROUP_LIMIT).map((group) => (
            <Box component="form" action={labelIncomeDeposits} key={`${group.key}:${group.deposits.length}`}
              sx={{ py: 1.5, borderTop: 1, borderColor: 'divider' }}>
              <input type="hidden" name="householdId" value={householdId} />
              <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 1 }}>
                <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
                  <Typography variant="body2" sx={{ overflowWrap: 'anywhere' }}>{group.label}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    {group.deposits.length} {group.deposits.length === 1 ? 'deposit' : 'deposits'} · {formatCurrency(group.totalCents)} · latest {group.latestDate}
                  </Typography>
                </Box>
                <TextField name="sourceName" label="Paid by" size="small"
                  defaultValue={group.suggestedSourceId ? sourceNames.get(group.suggestedSourceId) : ''}
                  slotProps={{ htmlInput: { list: 'past-income-sources', maxLength: 80, 'aria-label': `Paid by for ${group.label}` } }} />
                {incomeCategories.length ? (
                  <TextField select name="categoryId" label="Income type" size="small" defaultValue="" sx={{ minWidth: 160 }}
                    slotProps={{ select: { native: true }, inputLabel: { shrink: true }, htmlInput: { 'aria-label': `Income type for ${group.label}` } }}>
                    <option value="">Leave as is</option>
                    {incomeCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                  </TextField>
                ) : null}
                <Button type="submit" variant="outlined" size="small">Apply</Button>
              </Box>
              <Box component="details">
                <Typography component="summary" variant="caption" sx={{ cursor: 'pointer' }}>Choose deposits</Typography>
                {group.deposits.map((deposit) => (
                  <Box component="label" key={deposit.id} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Checkbox size="small" name="transactionId" value={deposit.id} defaultChecked />
                    <Typography variant="body2">
                      {deposit.date} · {formatCurrency(-deposit.amount_cents)} · {(deposit.sourceId && sourceNames.get(deposit.sourceId)) || 'Payer not set'} · {deposit.has_splits ? 'Split' : (deposit.category_id && categoryNames.get(deposit.category_id)) || 'Uncategorized'}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </Box>
          ))}
          {review.length > GROUP_LIMIT ? (
            <Typography variant="body2" color="text.secondary">
              Showing the {GROUP_LIMIT} largest of {review.length} groups. More appear as you finish these.
            </Typography>
          ) : null}
        </>
      ) : <Typography variant="body2" sx={{ mt: 2 }}>No {year} deposits need review.</Typography>}
    </Paper>
  );
}
