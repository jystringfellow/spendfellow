import { Box, Button, Checkbox, TextField, Typography } from '@mui/material';
import { formatCurrency } from '@/lib/money';
import type { PastDeposit, ReviewDepositGroup } from '@/lib/pastIncome';

type Action = (data: FormData) => void | Promise<void>;
type DismissedDeposit = Pick<PastDeposit, 'id' | 'date' | 'amount_cents' | 'merchant_name' | 'description'>;

interface IncomeReviewProps {
  householdId: string;
  year: number;
  review: ReviewDepositGroup[];
  dismissedDeposits: DismissedDeposit[];
  sources: { id: string; name: string }[];
  incomeCategories: { id: string; name: string }[];
  labelAction: Action;
  dismissAction: Action;
  restoreAction: Action;
}

const GROUP_LIMIT = 25;

export default function IncomeReview({
  householdId, year, review, dismissedDeposits, sources, incomeCategories,
  labelAction, dismissAction, restoreAction,
}: IncomeReviewProps) {
  const sourceNames = new Map(sources.map((source) => [source.id, source.name]));
  const categoryNames = new Map(incomeCategories.map((category) => [category.id, category.name]));
  return (
    <>
      {review.length ? (
        <>
          <Typography variant="subtitle2" sx={{ mt: 3 }}>Deposits to review</Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
            These are missing who paid or an income type. Uncheck any that differ, such as a bonus, and apply them separately. Dismiss selected deposits if they do not need review. To change existing payers, use bulk edit on the transactions page.
          </Typography>
          <datalist id="past-income-sources">
            {sources.map((source) => <option key={source.id} value={source.name} />)}
          </datalist>
          {review.slice(0, GROUP_LIMIT).map((group) => (
            <Box component="form" action={labelAction} key={`${group.key}:${group.deposits.length}`}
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
                <Button type="submit" formAction={dismissAction} size="small" color="inherit">Dismiss selected</Button>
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
      {dismissedDeposits.length ? (
        <Box component="details" sx={{ mt: 2 }}>
          <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>
            Dismissed from review ({dismissedDeposits.length})
          </Typography>
          <Box component="form" action={restoreAction} sx={{ mt: 1 }}>
            <input type="hidden" name="householdId" value={householdId} />
            <Typography variant="caption" color="text.secondary">
              Dismissal only hides review prompts; it does not change transactions or income totals.
              Restored deposits reappear if they still need review.
            </Typography>
            {dismissedDeposits.map((deposit) => (
              <Box component="label" key={deposit.id} sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <Checkbox size="small" name="transactionId" value={deposit.id} />
                <Typography variant="body2">
                  {deposit.date} · {formatCurrency(-deposit.amount_cents)} · {deposit.merchant_name || deposit.description}
                </Typography>
              </Box>
            ))}
            <Button type="submit" size="small">Restore selected</Button>
          </Box>
        </Box>
      ) : null}
    </>
  );
}
