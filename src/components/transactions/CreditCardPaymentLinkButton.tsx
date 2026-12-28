'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
import SwapHorizIcon from '@mui/icons-material/SwapHoriz';
import { formatCurrency } from '@/lib/money';
import {
  getBudgetExclusionReasonLabel,
  getBudgetExclusionReasonShortLabel,
  TRANSACTION_BUDGET_EXCLUSION_REASONS,
} from '@/lib/transactionLedger';
import type { TransactionBudgetExclusion, TransactionBudgetExclusionReason } from '@/types/database';

export interface CreditCardPaymentLinkSummary {
  id: string;
  counterpart: {
    id: string;
    date: string;
    amount_cents: number;
    description: string;
    merchant_name: string | null;
    account_name: string;
  };
}

type LinkKind = 'credit_card_payment' | 'internal_transfer';

interface LinkCandidate {
  id: string;
  kind: LinkKind;
  date: string;
  amount_cents: number;
  description: string;
  merchant_name: string | null;
  account_name: string;
}

interface CreditCardPaymentLinkButtonProps {
  transactionId: string;
  ccLink: CreditCardPaymentLinkSummary | null;
  transferLink: CreditCardPaymentLinkSummary | null;
  exclusion: TransactionBudgetExclusion | null;
  pending: boolean;
  ccEligible: boolean;
  transferEligible: boolean;
  onLinked?: (counterpartTransactionId: string) => void;
  onExcluded?: () => void;
}

function getDefaultExclusionReason(
  exclusion: TransactionBudgetExclusion | null,
  ccEligible: boolean,
  transferEligible: boolean
): TransactionBudgetExclusionReason {
  if (exclusion) {
    return exclusion.reason;
  }
  if (ccEligible) {
    return 'credit_card_payment';
  }
  if (transferEligible) {
    return 'internal_transfer';
  }
  return 'other';
}

export default function CreditCardPaymentLinkButton({
  transactionId,
  ccLink,
  transferLink,
  exclusion,
  pending,
  ccEligible,
  transferEligible,
  onLinked,
  onExcluded,
}: CreditCardPaymentLinkButtonProps) {
  const router = useRouter();
  const activeLink = ccLink
    ? { kind: 'credit_card_payment' as const, summary: ccLink }
    : transferLink
      ? { kind: 'internal_transfer' as const, summary: transferLink }
      : null;

  const [open, setOpen] = useState(false);
  const [candidates, setCandidates] = useState<LinkCandidate[]>([]);
  const [selectedCandidateKey, setSelectedCandidateKey] = useState('');
  const [exclusionReason, setExclusionReason] = useState<TransactionBudgetExclusionReason>(() =>
    getDefaultExclusionReason(exclusion, ccEligible, transferEligible)
  );
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (pending && !activeLink && !exclusion) return null;

  const canSearchLinks = !pending && !activeLink && (ccEligible || transferEligible);

  async function show() {
    setOpen(true);
    setError(null);
    setExclusionReason(getDefaultExclusionReason(exclusion, ccEligible, transferEligible));

    if (!canSearchLinks) {
      setCandidates([]);
      setSelectedCandidateKey('');
      return;
    }

    setLoading(true);
    try {
      const requests: Array<Promise<{ kind: LinkKind; response: Response }>> = [];
      if (ccEligible) {
        requests.push(
          fetch(`/api/credit-card-payment-links?transactionId=${encodeURIComponent(transactionId)}`).then(
            (response) => ({ kind: 'credit_card_payment' as const, response })
          )
        );
      }
      if (transferEligible) {
        requests.push(
          fetch(`/api/internal-transfer-links?transactionId=${encodeURIComponent(transactionId)}`).then(
            (response) => ({ kind: 'internal_transfer' as const, response })
          )
        );
      }

      const results = await Promise.all(requests);
      const nextCandidates: LinkCandidate[] = [];
      for (const { kind, response } of results) {
        const data = (await response.json().catch(() => ({}))) as {
          error?: string;
          candidates?: CreditCardPaymentLinkSummary['counterpart'][];
        };
        if (!response.ok) {
          setError(data.error ?? 'Unable to find matching payments or transfers.');
          setLoading(false);
          return;
        }
        for (const candidate of data.candidates ?? []) {
          nextCandidates.push({ ...candidate, kind });
        }
      }

      nextCandidates.sort((left, right) => right.date.localeCompare(left.date));
      setCandidates(nextCandidates);
      setSelectedCandidateKey(
        nextCandidates[0] ? `${nextCandidates[0].kind}:${nextCandidates[0].id}` : ''
      );
    } catch {
      setError('Unable to reach the server to look for matching transfers.');
    } finally {
      setLoading(false);
    }
  }

  async function createLink() {
    const selectedCandidate = candidates.find(
      (candidate) => `${candidate.kind}:${candidate.id}` === selectedCandidateKey
    );
    if (!selectedCandidate) return;

    setSaving(true);
    setError(null);
    const endpoint =
      selectedCandidate.kind === 'credit_card_payment'
        ? '/api/credit-card-payment-links'
        : '/api/internal-transfer-links';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transaction_id: transactionId,
        counterpart_transaction_id: selectedCandidate.id,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to link transactions.');
      return;
    }
    setOpen(false);
    onLinked?.(selectedCandidate.id);
    router.refresh();
  }

  async function saveExclusion() {
    setSaving(true);
    setError(null);
    const response = await fetch('/api/transaction-budget-exclusions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transaction_id: transactionId, reason: exclusionReason }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to exclude this transaction.');
      return;
    }
    setOpen(false);
    onExcluded?.();
    router.refresh();
  }

  async function removeExclusion() {
    setSaving(true);
    setError(null);
    const response = await fetch(
      `/api/transaction-budget-exclusions/${encodeURIComponent(transactionId)}`,
      { method: 'DELETE' }
    );
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to include this transaction in the budget.');
      return;
    }
    setOpen(false);
    router.refresh();
  }

  async function removeLink() {
    if (!activeLink) return;
    setSaving(true);
    setError(null);
    const endpoint =
      activeLink.kind === 'credit_card_payment'
        ? `/api/credit-card-payment-links/${activeLink.summary.id}`
        : `/api/internal-transfer-links/${activeLink.summary.id}`;
    const response = await fetch(endpoint, { method: 'DELETE' });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to unlink transactions.');
      return;
    }
    setOpen(false);
    router.refresh();
  }

  const buttonLabel = activeLink
    ? activeLink.kind === 'credit_card_payment'
      ? 'Linked CC payment'
      : 'Linked transfer'
    : exclusion
      ? `Excluded · ${getBudgetExclusionReasonShortLabel(exclusion.reason)}`
      : ccEligible || transferEligible
        ? 'Transfer / exclude'
        : 'Exclude from budget';

  const buttonIcon = activeLink ? (
    <LinkIcon />
  ) : exclusion ? (
    <BlockOutlinedIcon />
  ) : ccEligible || transferEligible ? (
    <SwapHorizIcon />
  ) : (
    <BlockOutlinedIcon />
  );

  const selectedReasonInfo = TRANSACTION_BUDGET_EXCLUSION_REASONS.find(
    (option) => option.value === exclusionReason
  );

  return (
    <>
      <Button size="small" variant="text" startIcon={buttonIcon} onClick={() => void show()}>
        {buttonLabel}
      </Button>
      <Dialog open={open} onClose={() => !saving && setOpen(false)} fullWidth maxWidth="sm">
        <DialogTitle>
          {activeLink
            ? activeLink.kind === 'credit_card_payment'
              ? 'Linked credit-card payment'
              : 'Linked internal transfer'
            : 'Transfer link & budget exclusion'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {activeLink ? (
              <Stack spacing={0.5}>
                <Typography fontWeight={600}>{activeLink.summary.counterpart.account_name}</Typography>
                <Typography>
                  {activeLink.summary.counterpart.merchant_name ??
                    activeLink.summary.counterpart.description}
                </Typography>
                <Typography color="text.secondary">
                  {activeLink.summary.counterpart.date} ·{' '}
                  {formatCurrency(activeLink.summary.counterpart.amount_cents)}
                </Typography>
                <Typography variant="body2" color="text.secondary">
                  Both sides remain in Transactions and are excluded from budget actuals and the
                  uncategorized queue.
                </Typography>
              </Stack>
            ) : (
              <Stack spacing={2}>
                {exclusion ? (
                  <Alert severity="success">
                    Excluded from budget actuals ({getBudgetExclusionReasonLabel(exclusion.reason)}).
                    {canSearchLinks
                      ? ' You can still link a matching counterpart if one appears.'
                      : ''}
                  </Alert>
                ) : null}

                {canSearchLinks ? (
                  <Stack spacing={1}>
                    <Typography variant="subtitle2">Link matching transfer or payment</Typography>
                    {loading ? (
                      <Typography variant="body2" color="text.secondary">
                        Looking for equal-and-opposite payments or bank transfers…
                      </Typography>
                    ) : candidates.length > 0 ? (
                      <RadioGroup
                        value={selectedCandidateKey}
                        onChange={(event) => setSelectedCandidateKey(event.target.value)}
                      >
                        {candidates.map((candidate) => {
                          const key = `${candidate.kind}:${candidate.id}`;
                          return (
                            <FormControlLabel
                              key={key}
                              value={key}
                              control={<Radio />}
                              label={
                                <Stack spacing={0.25} sx={{ py: 0.75 }}>
                                  <Stack direction="row" spacing={1} alignItems="center">
                                    <Typography fontWeight={600}>{candidate.account_name}</Typography>
                                    <Chip
                                      size="small"
                                      variant="outlined"
                                      label={
                                        candidate.kind === 'credit_card_payment'
                                          ? 'CC payment'
                                          : 'Internal transfer'
                                      }
                                    />
                                  </Stack>
                                  <Typography variant="body2">
                                    {candidate.merchant_name ?? candidate.description}
                                  </Typography>
                                  <Typography variant="caption" color="text.secondary">
                                    {candidate.date} · {formatCurrency(candidate.amount_cents)}
                                  </Typography>
                                </Stack>
                              }
                            />
                          );
                        })}
                      </RadioGroup>
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        No unlinked, equal-and-opposite counterpart was found (checked within 14 days
                        for CC payments and 30 days for bank transfers).
                      </Typography>
                    )}
                    {candidates.length > 0 ? (
                      <Stack direction="row" justifyContent="flex-start">
                        <Button
                          variant="contained"
                          startIcon={<LinkIcon />}
                          onClick={() => void createLink()}
                          disabled={saving || !selectedCandidateKey}
                        >
                          {saving ? 'Linking…' : 'Link both transactions'}
                        </Button>
                      </Stack>
                    ) : null}
                  </Stack>
                ) : null}

                {canSearchLinks ? <Divider /> : null}

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">
                    Exclude only this transaction from budgets
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Keeps this transaction in the ledger, removes it from Uncategorized, and omits it
                    from monthly and yearly budget sheets.
                  </Typography>
                  <TextField
                    select
                    size="small"
                    label="Exclusion reason"
                    value={exclusionReason}
                    onChange={(event) =>
                      setExclusionReason(event.target.value as TransactionBudgetExclusionReason)
                    }
                    helperText={selectedReasonInfo?.description}
                    disabled={saving}
                  >
                    {TRANSACTION_BUDGET_EXCLUSION_REASONS.map((option) => (
                      <MenuItem key={option.value} value={option.value}>
                        {option.label}
                      </MenuItem>
                    ))}
                  </TextField>
                </Stack>
              </Stack>
            )}
            {error ? <Alert severity="error">{error}</Alert> : null}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={saving}>
            Close
          </Button>
          {activeLink ? (
            <Button
              color="error"
              startIcon={<LinkOffIcon />}
              onClick={() => void removeLink()}
              disabled={saving}
            >
              {saving ? 'Unlinking…' : 'Unlink'}
            </Button>
          ) : null}
          {!activeLink && exclusion ? (
            <Button color="error" onClick={() => void removeExclusion()} disabled={saving}>
              {saving ? 'Updating…' : 'Include in budget'}
            </Button>
          ) : null}
          {!activeLink ? (
            <Button
              variant={candidates.length > 0 ? 'outlined' : 'contained'}
              onClick={() => void saveExclusion()}
              disabled={saving || (exclusion?.reason === exclusionReason)}
            >
              {saving
                ? 'Saving…'
                : exclusion
                  ? 'Update exclusion reason'
                  : 'Exclude from budget'}
            </Button>
          ) : null}
        </DialogActions>
      </Dialog>
    </>
  );
}
