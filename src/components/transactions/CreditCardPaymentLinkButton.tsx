'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
  Chip,
  Collapse,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Radio,
  RadioGroup,
  Stack,
  Typography,
} from '@mui/material';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import CreditCardIcon from '@mui/icons-material/CreditCard';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import LinkIcon from '@mui/icons-material/Link';
import LinkOffIcon from '@mui/icons-material/LinkOff';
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

export interface PassThroughLinkSummary extends CreditCardPaymentLinkSummary {
  role: 'primary' | 'funding';
}

type CounterpartCandidate = CreditCardPaymentLinkSummary['counterpart'];

interface CreditCardPaymentLinkButtonProps {
  transactionId: string;
  ccLink: CreditCardPaymentLinkSummary | null;
  transferLink: CreditCardPaymentLinkSummary | null;
  passThroughLink: PassThroughLinkSummary | null;
  exclusion: TransactionBudgetExclusion | null;
  defaultExclusionReason?: TransactionBudgetExclusionReason;
  pending: boolean;
  ccEligible: boolean;
  transferEligible: boolean;
  passThroughEligible: boolean;
  onLinked?: (counterpartTransactionId: string) => void;
  onExcluded?: () => void;
  onPassThroughCounterpartExcluded?: (counterpartTransactionId: string) => void;
}

export default function CreditCardPaymentLinkButton({
  transactionId,
  ccLink,
  transferLink,
  passThroughLink,
  exclusion,
  defaultExclusionReason,
  pending,
  ccEligible,
  transferEligible,
  passThroughEligible,
  onLinked,
  onExcluded,
  onPassThroughCounterpartExcluded,
}: CreditCardPaymentLinkButtonProps) {
  const router = useRouter();
  const activeLink = ccLink
    ? { kind: 'credit_card_payment' as const, summary: ccLink }
    : transferLink
      ? { kind: 'internal_transfer' as const, summary: transferLink }
      : passThroughLink
        ? { kind: 'pass_through_payment' as const, summary: passThroughLink }
        : null;

  const fallbackReason: TransactionBudgetExclusionReason =
    exclusion?.reason ??
    defaultExclusionReason ??
    (ccEligible ? 'credit_card_payment' : transferEligible ? 'internal_transfer' : 'other');

  const [open, setOpen] = useState(false);
  const [ccCandidates, setCcCandidates] = useState<CounterpartCandidate[]>([]);
  const [selectedCcId, setSelectedCcId] = useState('');
  const [loadingCc, setLoadingCc] = useState(false);

  const [transferSectionOpen, setTransferSectionOpen] = useState(false);
  const [transferCandidates, setTransferCandidates] = useState<CounterpartCandidate[]>([]);
  const [selectedTransferId, setSelectedTransferId] = useState('');
  const [loadingTransfers, setLoadingTransfers] = useState(false);
  const [transfersLoaded, setTransfersLoaded] = useState(false);

  const [passThroughSectionOpen, setPassThroughSectionOpen] = useState(false);
  const [passThroughCandidates, setPassThroughCandidates] = useState<CounterpartCandidate[]>([]);
  const [selectedPassThroughId, setSelectedPassThroughId] = useState('');
  const [loadingPassThrough, setLoadingPassThrough] = useState(false);
  const [passThroughLoaded, setPassThroughLoaded] = useState(false);

  const [exclusionReason, setExclusionReason] =
    useState<TransactionBudgetExclusionReason>(fallbackReason);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (pending && !activeLink && !exclusion) return null;

  async function show() {
    setOpen(true);
    setError(null);
    setExclusionReason(fallbackReason);
    setTransferSectionOpen(false);
    setTransfersLoaded(false);
    setTransferCandidates([]);
    setSelectedTransferId('');
    setPassThroughSectionOpen(false);
    setPassThroughLoaded(false);
    setPassThroughCandidates([]);
    setSelectedPassThroughId('');

    if (pending || activeLink || !ccEligible) {
      setCcCandidates([]);
      setSelectedCcId('');
      return;
    }

    setLoadingCc(true);
    try {
      const response = await fetch(
        `/api/credit-card-payment-links?transactionId=${encodeURIComponent(transactionId)}`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        candidates?: CounterpartCandidate[];
      };
      if (!response.ok) {
        setError(data.error ?? 'Unable to look for matching credit-card payments.');
        return;
      }
      const matches = data.candidates ?? [];
      setCcCandidates(matches);
      setSelectedCcId(matches[0]?.id ?? '');
    } catch {
      setError('Unable to reach the server to look for matching payments.');
    } finally {
      setLoadingCc(false);
    }
  }

  async function toggleTransferSection() {
    const nextOpen = !transferSectionOpen;
    setTransferSectionOpen(nextOpen);
    if (!nextOpen || transfersLoaded || !transferEligible) {
      return;
    }

    setLoadingTransfers(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/internal-transfer-links?transactionId=${encodeURIComponent(transactionId)}`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        candidates?: CounterpartCandidate[];
      };
      if (!response.ok) {
        setError(data.error ?? 'Unable to look for matching bank transfers.');
        return;
      }
      const matches = data.candidates ?? [];
      setTransferCandidates(matches);
      setSelectedTransferId(matches[0]?.id ?? '');
      setTransfersLoaded(true);
    } catch {
      setError('Unable to reach the server to look for matching bank transfers.');
    } finally {
      setLoadingTransfers(false);
    }
  }

  async function togglePassThroughSection() {
    const nextOpen = !passThroughSectionOpen;
    setPassThroughSectionOpen(nextOpen);
    if (!nextOpen || passThroughLoaded || !passThroughEligible) {
      return;
    }

    setLoadingPassThrough(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/pass-through-payment-links?transactionId=${encodeURIComponent(transactionId)}`
      );
      const data = (await response.json().catch(() => ({}))) as {
        error?: string;
        candidates?: CounterpartCandidate[];
      };
      if (!response.ok) {
        setError(data.error ?? 'Unable to look for matching pass-through transactions.');
        return;
      }
      const matches = data.candidates ?? [];
      setPassThroughCandidates(matches);
      setSelectedPassThroughId(matches[0]?.id ?? '');
      setPassThroughLoaded(true);
    } catch {
      setError('Unable to reach the server to look for matching pass-through transactions.');
    } finally {
      setLoadingPassThrough(false);
    }
  }

  async function createLink(kind: 'credit_card_payment' | 'internal_transfer', counterpartId: string) {
    if (!counterpartId) return;

    setSaving(true);
    setError(null);
    const endpoint =
      kind === 'credit_card_payment'
        ? '/api/credit-card-payment-links'
        : '/api/internal-transfer-links';
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        transaction_id: transactionId,
        counterpart_transaction_id: counterpartId,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to link transactions.');
      return;
    }
    setOpen(false);
    onLinked?.(counterpartId);
    router.refresh();
  }

  async function createPassThroughLink(roleForCurrent: 'primary' | 'funding') {
    if (!selectedPassThroughId) return;

    setSaving(true);
    setError(null);
    const response = await fetch('/api/pass-through-payment-links', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        primary_transaction_id:
          roleForCurrent === 'primary' ? transactionId : selectedPassThroughId,
        funding_transaction_id:
          roleForCurrent === 'funding' ? transactionId : selectedPassThroughId,
      }),
    });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    setSaving(false);
    if (!response.ok) {
      setError(data.error ?? 'Unable to link pass-through payment.');
      return;
    }
    setOpen(false);
    if (roleForCurrent === 'funding') {
      onExcluded?.();
    } else {
      onPassThroughCounterpartExcluded?.(selectedPassThroughId);
    }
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
        : activeLink.kind === 'internal_transfer'
          ? `/api/internal-transfer-links/${activeLink.summary.id}`
          : `/api/pass-through-payment-links/${activeLink.summary.id}`;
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
      : activeLink.kind === 'internal_transfer'
        ? 'Linked transfer'
        : activeLink.summary.role === 'funding'
          ? 'Pass-through funding'
          : `Funded via ${activeLink.summary.counterpart.account_name}`
    : exclusion
      ? `Excluded · ${getBudgetExclusionReasonShortLabel(exclusion.reason)}`
      : ccEligible
        ? 'CC payment / exclude'
        : 'Exclude from budget';

  const buttonIcon = activeLink ? (
    <LinkIcon />
  ) : exclusion ? (
    <BlockOutlinedIcon />
  ) : ccEligible ? (
    <CreditCardIcon />
  ) : (
    <BlockOutlinedIcon />
  );

  const selectedReasonInfo = TRANSACTION_BUDGET_EXCLUSION_REASONS.find(
    (option) => option.value === exclusionReason
  );
  const showCcSectionProminent = !activeLink && ccEligible && (loadingCc || ccCandidates.length > 0);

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
              : activeLink.kind === 'internal_transfer'
                ? 'Linked internal transfer'
                : 'Linked pass-through payment'
            : ccEligible
              ? 'Credit-card payment & budget exclusion'
              : 'Exclude from budget'}
        </DialogTitle>
        <DialogContent>
          <Stack spacing={2.5} sx={{ pt: 1 }}>
            {activeLink ? (
              <Stack spacing={0.75}>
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
                  {activeLink.kind === 'pass_through_payment'
                    ? activeLink.summary.role === 'funding'
                      ? 'This transaction is excluded as the pass-through funding leg; the linked primary transaction stays counted in budgets.'
                      : 'This transaction stays counted in budgets while the linked funding leg is excluded to avoid double counting.'
                    : 'Both sides remain in Transactions and are excluded from budget actuals and the uncategorized queue.'}
                </Typography>
              </Stack>
            ) : (
              <Stack spacing={2.5}>
                {exclusion ? (
                  <Alert severity="success">
                    Excluded from budget actuals ({getBudgetExclusionReasonLabel(exclusion.reason)}).
                  </Alert>
                ) : null}

                {showCcSectionProminent ? (
                  <>
                    <Stack spacing={1}>
                      <Typography variant="subtitle2">Link matching credit-card payment</Typography>
                      {loadingCc ? (
                        <Typography variant="body2" color="text.secondary">
                          Looking for an equal-and-opposite credit-card payment…
                        </Typography>
                      ) : (
                        <>
                          <RadioGroup
                            value={selectedCcId}
                            onChange={(event) => setSelectedCcId(event.target.value)}
                          >
                            {ccCandidates.map((candidate) => (
                              <FormControlLabel
                                key={candidate.id}
                                value={candidate.id}
                                control={<Radio />}
                                label={
                                  <Stack spacing={0.25} sx={{ py: 0.5 }}>
                                    <Typography fontWeight={600}>{candidate.account_name}</Typography>
                                    <Typography variant="body2">
                                      {candidate.merchant_name ?? candidate.description}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      {candidate.date} · {formatCurrency(candidate.amount_cents)}
                                    </Typography>
                                  </Stack>
                                }
                              />
                            ))}
                          </RadioGroup>
                          <Stack direction="row" justifyContent="flex-start">
                            <Button
                              variant="contained"
                              startIcon={<LinkIcon />}
                              onClick={() => void createLink('credit_card_payment', selectedCcId)}
                              disabled={saving || !selectedCcId}
                            >
                              {saving ? 'Linking…' : 'Link CC payment'}
                            </Button>
                          </Stack>
                        </>
                      )}
                    </Stack>
                    <Divider />
                  </>
                ) : null}

                <Stack spacing={1.25}>
                  <Typography variant="subtitle2">
                    Exclude only this transaction from budgets
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    Keeps this transaction in the ledger, removes it from Uncategorized, and omits it
                    from monthly and yearly budget sheets.
                  </Typography>
                  <Stack
                    direction="row"
                    spacing={1}
                    useFlexGap
                    flexWrap="wrap"
                    role="radiogroup"
                    aria-label="Exclusion reason"
                  >
                    {TRANSACTION_BUDGET_EXCLUSION_REASONS.map((option) => {
                      const selected = exclusionReason === option.value;
                      return (
                        <Chip
                          key={option.value}
                          label={option.shortLabel}
                          clickable
                          disabled={saving}
                          role="radio"
                          aria-checked={selected}
                          color={selected ? 'primary' : 'default'}
                          variant={selected ? 'filled' : 'outlined'}
                          onClick={() => setExclusionReason(option.value)}
                        />
                      );
                    })}
                  </Stack>
                  {selectedReasonInfo ? (
                    <Typography variant="caption" color="text.secondary">
                      {selectedReasonInfo.label}: {selectedReasonInfo.description}
                    </Typography>
                  ) : null}
                  {ccEligible && !loadingCc && ccCandidates.length === 0 ? (
                    <Typography variant="caption" color="text.secondary">
                      No matching unlinked credit-card payment was found within 14 days.
                    </Typography>
                  ) : null}
                </Stack>

                {passThroughEligible ? (
                  <Box>
                    <Divider sx={{ mb: 1.5 }} />
                    <Button
                      size="small"
                      color="inherit"
                      onClick={() => void togglePassThroughSection()}
                      endIcon={passThroughSectionOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                      sx={{ px: 0.5, minHeight: 32, color: 'text.secondary' }}
                    >
                      Link pass-through funding leg (keeps 1 side in budget)
                    </Button>
                    <Collapse in={passThroughSectionOpen}>
                      <Stack spacing={1.25} sx={{ pt: 1 }}>
                        <Typography variant="caption" color="text.secondary">
                          Pairs equal, same-sign transactions across accounts (such as a wallet
                          payment and its bank funding debit) so only one side counts in budgets.
                        </Typography>
                        {loadingPassThrough ? (
                          <Typography variant="body2" color="text.secondary">
                            Looking for same-amount transactions within 14 days…
                          </Typography>
                        ) : passThroughCandidates.length > 0 ? (
                          <>
                            <RadioGroup
                              value={selectedPassThroughId}
                              onChange={(event) => setSelectedPassThroughId(event.target.value)}
                            >
                              {passThroughCandidates.map((candidate) => (
                                <FormControlLabel
                                  key={candidate.id}
                                  value={candidate.id}
                                  control={<Radio />}
                                  label={
                                    <Stack spacing={0.25} sx={{ py: 0.5 }}>
                                      <Typography fontWeight={600}>
                                        {candidate.account_name}
                                      </Typography>
                                      <Typography variant="body2">
                                        {candidate.merchant_name ?? candidate.description}
                                      </Typography>
                                      <Typography variant="caption" color="text.secondary">
                                        {candidate.date} · {formatCurrency(candidate.amount_cents)}
                                      </Typography>
                                    </Stack>
                                  }
                                />
                              ))}
                            </RadioGroup>
                            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={<LinkIcon />}
                                onClick={() => void createPassThroughLink('funding')}
                                disabled={saving || !selectedPassThroughId}
                              >
                                {saving ? 'Linking…' : 'Exclude this · Keep counterpart'}
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                onClick={() => void createPassThroughLink('primary')}
                                disabled={saving || !selectedPassThroughId}
                              >
                                Keep this · Exclude counterpart
                              </Button>
                            </Stack>
                          </>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            No unlinked, same-amount transaction on another account was found within
                            14 days.
                          </Typography>
                        )}
                      </Stack>
                    </Collapse>
                  </Box>
                ) : null}

                {transferEligible ? (
                  <Box>
                    <Divider sx={{ mb: 1.5 }} />
                    <Button
                      size="small"
                      color="inherit"
                      onClick={() => void toggleTransferSection()}
                      endIcon={transferSectionOpen ? <ExpandLessIcon /> : <ExpandMoreIcon />}
                      sx={{ px: 0.5, minHeight: 32, color: 'text.secondary' }}
                    >
                      Link to matching bank transfer (excludes both sides)
                    </Button>
                    <Collapse in={transferSectionOpen}>
                      <Stack spacing={1.25} sx={{ pt: 1 }}>
                        <Typography variant="caption" color="text.secondary">
                          Links equal-and-opposite bank transfers and excludes both accounts from
                          budgets. Leave unlinked if one side should count as Income (for example,
                          HSA reimbursements).
                        </Typography>
                        {loadingTransfers ? (
                          <Typography variant="body2" color="text.secondary">
                            Looking for matching bank transfers within 30 days…
                          </Typography>
                        ) : transferCandidates.length > 0 ? (
                          <>
                            <RadioGroup
                              value={selectedTransferId}
                              onChange={(event) => setSelectedTransferId(event.target.value)}
                            >
                              {transferCandidates.map((candidate) => (
                                <FormControlLabel
                                  key={candidate.id}
                                  value={candidate.id}
                                  control={<Radio />}
                                  label={
                                    <Stack spacing={0.25} sx={{ py: 0.5 }}>
                                      <Typography fontWeight={600}>
                                        {candidate.account_name}
                                      </Typography>
                                      <Typography variant="body2">
                                        {candidate.merchant_name ?? candidate.description}
                                      </Typography>
                                      <Typography variant="caption" color="text.secondary">
                                        {candidate.date} · {formatCurrency(candidate.amount_cents)}
                                      </Typography>
                                    </Stack>
                                  }
                                />
                              ))}
                            </RadioGroup>
                            <Stack direction="row" justifyContent="flex-start">
                              <Button
                                size="small"
                                variant="outlined"
                                startIcon={<LinkIcon />}
                                onClick={() =>
                                  void createLink('internal_transfer', selectedTransferId)
                                }
                                disabled={saving || !selectedTransferId}
                              >
                                {saving ? 'Linking…' : 'Link both sides'}
                              </Button>
                            </Stack>
                          </>
                        ) : (
                          <Typography variant="body2" color="text.secondary">
                            No unlinked, equal-and-opposite bank transfer was found within 30 days.
                          </Typography>
                        )}
                      </Stack>
                    </Collapse>
                  </Box>
                ) : null}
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
              variant={showCcSectionProminent && ccCandidates.length > 0 ? 'outlined' : 'contained'}
              onClick={() => void saveExclusion()}
              disabled={saving || exclusion?.reason === exclusionReason}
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
