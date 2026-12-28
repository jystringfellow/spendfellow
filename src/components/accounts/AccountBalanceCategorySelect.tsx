'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Alert, FormControl, MenuItem, Select, Stack, Typography } from '@mui/material';
import {
  ACCOUNT_BALANCE_CATEGORY_OPTIONS,
  getAccountBalanceCategoryLabel,
  type AccountBalanceCategory,
} from '@/lib/accountBalanceCategories';

interface AccountBalanceCategorySelectProps {
  accountId: string;
  value: AccountBalanceCategory | null;
  inferredValue: AccountBalanceCategory | null;
}

export default function AccountBalanceCategorySelect({
  accountId,
  value,
  inferredValue,
}: AccountBalanceCategorySelectProps) {
  const router = useRouter();
  const [draftValue, setDraftValue] = useState<AccountBalanceCategory | 'auto'>(value ?? 'auto');
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!savedNotice) return;
    const timer = window.setTimeout(() => setSavedNotice(false), 2000);
    return () => window.clearTimeout(timer);
  }, [savedNotice]);

  async function saveBalanceCategory(nextValue: AccountBalanceCategory | 'auto') {
    setDraftValue(nextValue);
    setIsSaving(true);
    setSavedNotice(false);
    setError(null);

    try {
      const response = await fetch(`/api/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ balance_category: nextValue === 'auto' ? null : nextValue }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) {
        setError(data.error ?? 'Unable to update balance category.');
        setDraftValue(value ?? 'auto');
        return;
      }
      setSavedNotice(true);
      router.refresh();
    } catch {
      setError('Unable to reach the server. Try choosing the balance category again.');
      setDraftValue(value ?? 'auto');
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <Stack spacing={0.75}>
      <FormControl size="small" fullWidth disabled={isSaving} sx={{ minWidth: 168 }}>
        <Select
          value={draftValue}
          onChange={(event) =>
            void saveBalanceCategory(event.target.value as AccountBalanceCategory | 'auto')
          }
          SelectDisplayProps={{ 'aria-label': 'Balance category' }}
        >
          <MenuItem value="auto">
            Auto{inferredValue ? ` (${getAccountBalanceCategoryLabel(inferredValue)})` : ''}
          </MenuItem>
          <MenuItem value="hidden">Not shown</MenuItem>
          {ACCOUNT_BALANCE_CATEGORY_OPTIONS.map((option) => (
            <MenuItem key={option.value} value={option.value}>
              {option.label}
            </MenuItem>
          ))}
        </Select>
      </FormControl>
      {isSaving ? (
        <Typography variant="caption" color="text.secondary">
          Saving…
        </Typography>
      ) : savedNotice ? (
        <Typography variant="caption" color="success.main">
          Saved
        </Typography>
      ) : null}
      {error ? <Alert severity="error">{error}</Alert> : null}
    </Stack>
  );
}
