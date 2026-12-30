'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Alert,
  Box,
  Button,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import LinkIcon from '@mui/icons-material/Link';
import { formatCurrency } from '@/lib/money';
import type { PotentialLinkKind, PotentialLinkPair } from '@/lib/potentialLinks';

interface PotentialLinksButtonProps {
  pairs: PotentialLinkPair[];
}

export default function PotentialLinksButton({ pairs }: PotentialLinksButtonProps) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState<'all' | PotentialLinkKind>('all');
  const [dismissedIds, setDismissedIds] = useState<Set<string>>(new Set());
  const [resolvedTransactionIds, setResolvedTransactionIds] = useState<Set<string>>(new Set());
  const [busyPairId, setBusyPairId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const activePairs = pairs.filter(
    (pair) =>
      !dismissedIds.has(pair.id) &&
      !resolvedTransactionIds.has(pair.primary.id) &&
      !resolvedTransactionIds.has(pair.secondary.id)
  );
  const passThroughCount = activePairs.filter((pair) => pair.kind === 'pass_through_payment').length;
  const ccCount = activePairs.filter((pair) => pair.kind === 'credit_card_payment').length;
  const doubleCountedCount = activePairs.filter((pair) => pair.bothCategorized).length;
  const visiblePairs =
    filter === 'all' ? activePairs : activePairs.filter((pair) => pair.kind === filter);

  if (activePairs.length === 0 && !open) {
    return null;
  }

  async function linkCcPayment(pair: PotentialLinkPair) {
    setBusyPairId(pair.id);
    setError(null);
    try {
      const response = await fetch('/api/credit-card-payment-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transaction_id: pair.primary.id,
          counterpart_transaction_id: pair.secondary.id,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? 'Unable to link credit-card payment.');
        return;
      }
      setResolvedTransactionIds((current) => new Set([...current, pair.primary.id, pair.secondary.id]));
      router.refresh();
    } catch {
      setError('Unable to reach the server. Try linking again.');
    } finally {
      setBusyPairId(null);
    }
  }

  async function linkPassThrough(pair: PotentialLinkPair, primaryId: string, fundingId: string) {
    setBusyPairId(pair.id);
    setError(null);
    try {
      const response = await fetch('/api/pass-through-payment-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primary_transaction_id: primaryId,
          funding_transaction_id: fundingId,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? 'Unable to link pass-through payment.');
        return;
      }
      setResolvedTransactionIds((current) => new Set([...current, primaryId, fundingId]));
      router.refresh();
    } catch {
      setError('Unable to reach the server. Try linking again.');
    } finally {
      setBusyPairId(null);
    }
  }

  return (
    <>
      <Button
        variant="outlined"
        color={doubleCountedCount > 0 ? 'warning' : 'secondary'}
        startIcon={<LinkIcon />}
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
      >
        Review potential links ({activePairs.length})
      </Button>
      <Dialog
        open={open}
        onClose={() => !busyPairId && setOpen(false)}
        fullWidth
        maxWidth="md"
        aria-labelledby="potential-links-title"
      >
        <DialogTitle id="potential-links-title">Review potential links</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            <Typography variant="body2" color="text.secondary">
              Potential duplicate pass-through payments (such as wallet payments funded directly from
              checking or a card) and unlinked credit-card payments found across your posted
              transactions.
            </Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              <Chip
                clickable
                size="small"
                color={filter === 'all' ? 'primary' : 'default'}
                variant={filter === 'all' ? 'filled' : 'outlined'}
                label={`All (${activePairs.length})`}
                onClick={() => setFilter('all')}
              />
              <Chip
                clickable
                size="small"
                color={filter === 'pass_through_payment' ? 'primary' : 'default'}
                variant={filter === 'pass_through_payment' ? 'filled' : 'outlined'}
                label={`Pass-through duplicates (${passThroughCount})`}
                onClick={() => setFilter('pass_through_payment')}
              />
              <Chip
                clickable
                size="small"
                color={filter === 'credit_card_payment' ? 'primary' : 'default'}
                variant={filter === 'credit_card_payment' ? 'filled' : 'outlined'}
                label={`CC payments (${ccCount})`}
                onClick={() => setFilter('credit_card_payment')}
              />
            </Stack>

            {error ? <Alert severity="error">{error}</Alert> : null}

            {visiblePairs.length === 0 ? (
              <Alert severity="success">No potential links left in this view.</Alert>
            ) : (
              <Stack spacing={2}>
                {visiblePairs.map((pair) => {
                  const isBusy = busyPairId === pair.id;
                  return (
                    <Paper key={pair.id} variant="outlined" sx={{ p: 2 }}>
                      <Stack spacing={1.5}>
                        <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                          <Chip
                            size="small"
                            color="secondary"
                            variant="outlined"
                            label={
                              pair.kind === 'pass_through_payment'
                                ? 'Pass-through duplicate'
                                : 'Credit-card payment'
                            }
                          />
                          {pair.bothCategorized ? (
                            <Chip size="small" color="warning" label="Double-counted in budget" />
                          ) : null}
                          <Typography variant="caption" color="text.secondary">
                            {pair.dayDifference === 0
                              ? 'Same day'
                              : `${pair.dayDifference} ${pair.dayDifference === 1 ? 'day' : 'days'} apart`}
                          </Typography>
                        </Stack>

                        <Box
                          sx={{
                            display: 'grid',
                            gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                            gap: 2,
                          }}
                        >
                          {[pair.primary, pair.secondary].map((side, index) => (
                            <Box
                              key={side.id}
                              sx={{
                                p: 1.25,
                                borderRadius: 1.5,
                                border: 1,
                                borderColor: 'divider',
                              }}
                            >
                              <Stack spacing={0.5}>
                                <Stack direction="row" justifyContent="space-between" spacing={1}>
                                  <Typography variant="caption" color="text.secondary" fontWeight={700}>
                                    {side.account_name}
                                  </Typography>
                                  <Typography
                                    variant="body2"
                                    fontWeight={700}
                                    color={side.amount_cents < 0 ? 'success.main' : 'text.primary'}
                                  >
                                    {formatCurrency(side.amount_cents)}
                                  </Typography>
                                </Stack>
                                <Typography variant="body2" fontWeight={600}>
                                  {side.merchant_name ?? side.description}
                                </Typography>
                                {side.merchant_name && side.description !== side.merchant_name ? (
                                  <Typography variant="caption" color="text.secondary">
                                    {side.description}
                                  </Typography>
                                ) : null}
                                <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                                  <Typography variant="caption" color="text.secondary">
                                    {side.date}
                                  </Typography>
                                  <Chip
                                    size="small"
                                    variant="outlined"
                                    color={side.category_name ? 'default' : 'warning'}
                                    label={side.category_name ?? 'Uncategorized'}
                                  />
                                  {pair.kind === 'pass_through_payment' && index === 0 ? (
                                    <Chip size="small" color="primary" variant="outlined" label="Suggested keep" />
                                  ) : null}
                                </Stack>
                              </Stack>
                            </Box>
                          ))}
                        </Box>

                        <Divider />

                        <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                          {pair.kind === 'credit_card_payment' ? (
                            <Button
                              size="small"
                              variant="contained"
                              startIcon={<LinkIcon />}
                              disabled={Boolean(busyPairId)}
                              onClick={() => void linkCcPayment(pair)}
                            >
                              {isBusy ? 'Linking…' : 'Link CC payment (excludes both)'}
                            </Button>
                          ) : (
                            <>
                              <Button
                                size="small"
                                variant="contained"
                                startIcon={<LinkIcon />}
                                disabled={Boolean(busyPairId)}
                                onClick={() =>
                                  void linkPassThrough(pair, pair.primary.id, pair.secondary.id)
                                }
                              >
                                {isBusy
                                  ? 'Linking…'
                                  : `Keep ${pair.primary.account_name} · Exclude ${pair.secondary.account_name}`}
                              </Button>
                              <Button
                                size="small"
                                variant="outlined"
                                disabled={Boolean(busyPairId)}
                                onClick={() =>
                                  void linkPassThrough(pair, pair.secondary.id, pair.primary.id)
                                }
                              >
                                Keep {pair.secondary.account_name} · Exclude {pair.primary.account_name}
                              </Button>
                            </>
                          )}
                          <Button
                            size="small"
                            color="inherit"
                            disabled={Boolean(busyPairId)}
                            onClick={() =>
                              setDismissedIds((current) => new Set([...current, pair.id]))
                            }
                          >
                            Dismiss
                          </Button>
                        </Stack>
                      </Stack>
                    </Paper>
                  );
                })}
              </Stack>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOpen(false)} disabled={Boolean(busyPairId)}>
            Close
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
