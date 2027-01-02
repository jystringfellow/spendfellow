import { Alert, Box, Button, Paper, Table, TableBody, TableCell, TableContainer, TableRow, Typography } from '@mui/material';
import Link from '@/components/common/Link';
import ReserveSettingsForm from '@/components/settings/ReserveSettingsForm';
import { getReservePlanning } from '@/lib/budgetPlanning';
import { formatCurrency } from '@/lib/money';

interface ReserveOverviewProps {
  action: (formData: FormData) => void | Promise<void>;
  householdId: string;
  enabled: boolean;
  months: number;
  groups: { id: string; name: string }[];
  selectedGroupIds: string[];
  settingsValid: boolean;
  monthlyCents: number;
  periodLabel: string;
  reserve: ReturnType<typeof getReservePlanning>;
  now: Date;
}

export default function ReserveOverview({
  action, householdId, enabled, months, groups, selectedGroupIds, settingsValid,
  monthlyCents, periodLabel, reserve, now,
}: ReserveOverviewProps) {
  const staleBalances = reserve.included.some((account) => {
    if (account.source !== 'plaid') return false;
    const syncedAt = account.last_balance_sync_at ? Date.parse(account.last_balance_sync_at) : NaN;
    return !Number.isFinite(syncedAt) || now.getTime() - syncedAt > 7 * 24 * 60 * 60 * 1000;
  });
  const available = enabled && settingsValid && reserve.complete;

  return (
    <Paper sx={{ p: { xs: 2, sm: 3 } }}>
      <Box component="details">
        <Box component="summary" sx={{ cursor: 'pointer' }}>
          <Typography component="h2" variant="subtitle1" sx={{ display: 'inline', fontWeight: 700, mr: 1 }}>
            Protected Reserve &amp; Capacity
          </Typography>
          <Typography component="span" variant="body2" color="text.secondary">
            {available
              ? `Available ${formatCurrency(reserve.capacityCents)} · ${formatCurrency(reserve.reserveCents)} protected · ${formatCurrency(reserve.liquidCents)} net liquid`
              : enabled ? 'Capacity unavailable' : 'Not enabled'}
            {' · Details'}
          </Typography>
        </Box>
        <Box sx={{ mt: 2 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
            Uses current account balances and the selected period&apos;s budgets. Capacity is financial flexibility, not a spending plan.
          </Typography>
          <ReserveSettingsForm key={JSON.stringify([householdId, enabled, months, [...selectedGroupIds].sort()])}
            action={action} householdId={householdId} enabled={enabled} months={months}
            groups={groups} selectedGroupIds={selectedGroupIds} />
          {available ? (
            <TableContainer sx={{ mt: 2 }}>
              <Table size="small" aria-label="protected reserve calculation">
                <TableBody>
                  {([
                    ['Checking', reserve.checkingCents],
                    ['Savings', reserve.savingsCents],
                    ['Credit card debt', -reserve.debtCents],
                    ['Net liquid assets', reserve.liquidCents],
                    [`Protected reserve (${months} × ${formatCurrency(monthlyCents)})`, -reserve.reserveCents],
                    ['Available capacity', reserve.capacityCents],
                    ...(reserve.shortfallCents > 0 ? [['Reserve shortfall', reserve.shortfallCents] as [string, number]] : []),
                  ] as [string, number][]).map(([label, amount]) => (
                    <TableRow key={label}><TableCell>{label}</TableCell><TableCell align="right">{formatCurrency(amount)}</TableCell></TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          ) : null}
          {enabled ? (
            <>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Planning period: {periodLabel}. Current balance dates vary by account.
              </Typography>
              {reserve.included.map((account) => (
                <Typography key={account.id} variant="caption" display="block" color="text.secondary">
                  {account.name}: {account.source === 'manual' ? 'manual balance' : account.last_balance_sync_at ? `synced ${new Date(account.last_balance_sync_at).toLocaleDateString()}` : 'balance date unavailable'}
                </Typography>
              ))}
              <Button component={Link} href="/accounts" size="small" sx={{ mt: 1 }}>Assign accounts</Button>
            </>
          ) : null}
        </Box>
      </Box>
      {enabled && !settingsValid ? (
        <Alert severity="warning" sx={{ mt: 2 }}>Choose available recurring spending groups to calculate your reserve.</Alert>
      ) : enabled && !reserve.complete ? (
        <Alert severity="warning" sx={{ mt: 2 }}>Capacity is unavailable until all included accounts have current balances.</Alert>
      ) : available && reserve.shortfallCents > 0 ? (
        <Alert severity="warning" sx={{ mt: 2 }}>Reserve shortfall: {formatCurrency(reserve.shortfallCents)}.</Alert>
      ) : null}
      {enabled && staleBalances ? (
        <Alert severity="warning" sx={{ mt: 2 }}>Some connected balances have not synced in the last 7 days or have no sync date.</Alert>
      ) : null}
    </Paper>
  );
}
