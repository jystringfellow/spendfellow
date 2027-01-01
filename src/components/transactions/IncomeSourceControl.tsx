'use client';

import { useEffect, useState } from 'react';
import { Alert, Autocomplete, Box, Button, Chip, Stack, TextField, Typography } from '@mui/material';

interface Source { id: string; name: string }
interface SourceData { sources: Source[]; sourceId: string | null; suggestedId: string | null }

export default function IncomeSourceControl({ transactionId }: { transactionId: string }) {
  const [data, setData] = useState<SourceData | null>(null);
  const [name, setName] = useState('');
  const [savedName, setSavedName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/transactions/${transactionId}/income-source`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error('Unable to load income sources.');
        return response.json() as Promise<SourceData>;
      })
      .then((result) => {
        if (!Array.isArray(result.sources)) throw new Error('Unable to load income sources.');
        const current = result.sources.find((source) => source.id === result.sourceId)?.name ?? '';
        setData(result);
        setName(current);
        setSavedName(current);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load income sources.'); });
    return () => controller.abort();
  }, [transactionId]);

  async function save() {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(`/api/transactions/${transactionId}/income-source`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim() || null }),
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        throw new Error(result.error ?? 'Unable to save income source.');
      }
      setSavedName(name.trim());
      setData((current) => current ? { ...current, suggestedId: null } : current);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save income source.');
    } finally {
      setSaving(false);
    }
  }

  const suggestion = !savedName ? data?.sources.find((source) => source.id === data.suggestedId) : undefined;
  return (
    <Box>
      <Typography variant="subtitle2">Paid by (optional)</Typography>
      <Typography variant="body2" color="text.secondary">
        Who this deposit came from, such as an employer. Income type is set with the category.
      </Typography>
      {error ? <Alert severity="error" sx={{ mt: 1 }}>{error}</Alert> : null}
      {data ? (
        <Stack spacing={1} sx={{ mt: 1 }}>
          {suggestion ? <Box><Chip size="small" variant="outlined" label={`Suggested: ${suggestion.name}`}
            onClick={() => setName(suggestion.name)} /></Box> : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
            <Autocomplete freeSolo options={data.sources.map((source) => source.name)} inputValue={name}
              onInputChange={(_event, value) => setName(value)} sx={{ flex: 1 }}
              renderInput={(params) => <TextField {...params} label="Paid by" size="small" inputProps={{ ...params.inputProps, maxLength: 80 }} />} />
            <Button variant="outlined" onClick={save} disabled={saving || name.trim() === savedName}>
              Save payer
            </Button>
          </Stack>
        </Stack>
      ) : null}
    </Box>
  );
}
