'use client';

import { useEffect, useState } from 'react';
import { Alert, Box, Button, Stack, TextField, Typography } from '@mui/material';
import { formatCoverage } from '@/lib/recurringCharges';
import { formatCurrency, parseCurrencyToCents } from '@/lib/money';

interface LinkData {
  excluded: boolean;
  amountCents: number;
  suggestedName: string;
  suggestedStart: string;
  items: { id: string; name: string }[];
  links: { id: string; name: string; amountCents: number; coverageStart: string; coverageMonths: number }[];
  lines: { categoryId: string | null; amountCents: number; remainingCents: number }[];
  categories: { id: string; name: string }[];
}

const NEW_ITEM = 'new';
const nativeSelect = { select: { native: true }, inputLabel: { shrink: true } };
const toInput = (cents: number) => (cents / 100).toFixed(2);

export default function RecurringLinkControl({ transactionId, categoryId }: { transactionId: string; categoryId?: string }) {
  const [data, setData] = useState<LinkData | null>(null);
  const [open, setOpen] = useState(false);
  const [itemId, setItemId] = useState(NEW_ITEM);
  const [name, setName] = useState('');
  const [frequency, setFrequency] = useState('yearly');
  const [newCategoryId, setNewCategoryId] = useState('');
  const [lineIndex, setLineIndex] = useState(0);
  const [amount, setAmount] = useState('');
  const [start, setStart] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [version, setVersion] = useState(0);
  const url = `/api/transactions/${transactionId}/recurring-links`;

  useEffect(() => {
    const controller = new AbortController();
    fetch(url, { signal: controller.signal })
      .then(async (response) => {
        const result = await response.json() as LinkData;
        if (!response.ok || !Array.isArray(result.links)) throw new Error();
        setData(result);
      })
      .catch(() => { if (!controller.signal.aborted) setError('Unable to load recurring items.'); });
    return () => controller.abort();
  }, [url, version]);

  function startLinking() {
    if (!data) return;
    const index = Math.max(0, data.lines.findIndex((line) => line.remainingCents > 0));
    setItemId(data.items.length ? '' : NEW_ITEM);
    setName(data.suggestedName);
    setLineIndex(index);
    // A category picked in the editor but not yet saved is the better default.
    setNewCategoryId((data.lines.length > 1 ? data.lines[index]?.categoryId : categoryId ?? data.lines[index]?.categoryId) ?? '');
    setAmount(toInput(data.lines[index]?.remainingCents ?? data.amountCents));
    setStart(data.suggestedStart);
    setError('');
    setOpen(true);
  }

  async function send(target: string, init: RequestInit) {
    setSaving(true);
    setError('');
    try {
      const response = await fetch(target, init);
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? 'Unable to save the link.');
      setOpen(false);
      setVersion((current) => current + 1);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to save the link.');
    } finally {
      setSaving(false);
    }
  }

  function save() {
    send(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...(itemId === NEW_ITEM ? { name, frequency, newItemCategoryId: newCategoryId || null } : { recurringValueId: itemId }),
        amountCents: parseCurrencyToCents(amount),
        categoryId: data?.lines[lineIndex]?.categoryId ?? null,
        coverageStart: start,
      }),
    });
  }

  if (!data) return error ? <Alert severity="error">{error}</Alert> : null;
  if (data.excluded && !data.links.length) return null;
  const categoryName = (id: string | null) => data.categories.find((category) => category.id === id)?.name ?? 'Uncategorized';
  const canLink = !data.excluded && data.lines.some((line) => line.remainingCents > 0);

  return (
    <Box>
      {data.links.map((link) => (
        <Box key={link.id} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 1 }}>
          <Typography variant="body2">
            Recurring: {link.name} · {formatCurrency(link.amountCents)} covers {formatCoverage(link.coverageStart, link.coverageMonths)}
          </Typography>
          <Button size="small" color="inherit" disabled={saving} aria-label={`Unlink ${link.name}`}
            onClick={() => send(`${url}?linkId=${link.id}`, { method: 'DELETE' })}>Unlink</Button>
        </Box>
      ))}
      {error ? <Alert severity="error" sx={{ my: 1 }}>{error}</Alert> : null}
      {!open && canLink ? <Button size="small" onClick={startLinking}>Link to recurring item</Button> : null}
      {open ? (
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          <TextField select size="small" label="Recurring item" value={itemId} slotProps={nativeSelect}
            onChange={(event) => setItemId(event.target.value)}>
            <option value="" disabled>Choose an item</option>
            <option value={NEW_ITEM}>New recurring item…</option>
            {data.items.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </TextField>
          {itemId === NEW_ITEM ? (
            <>
              <TextField size="small" label="Name" value={name} onChange={(event) => setName(event.target.value)}
                slotProps={{ htmlInput: { maxLength: 80 } }} />
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <TextField select size="small" label="Paid" value={frequency} slotProps={nativeSelect} sx={{ flex: 1 }}
                  onChange={(event) => setFrequency(event.target.value)}>
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="twice_monthly">Twice monthly</option>
                  <option value="monthly">Monthly</option>
                  <option value="every_two_months">Every 2 months</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="semiannual">Every 6 months</option>
                  <option value="yearly">Yearly</option>
                </TextField>
                <TextField select size="small" label="Category" value={newCategoryId} slotProps={nativeSelect} sx={{ flex: 1 }}
                  onChange={(event) => setNewCategoryId(event.target.value)}>
                  <option value="">None</option>
                  {data.categories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </TextField>
              </Stack>
            </>
          ) : null}
          {data.lines.length > 1 ? (
            <TextField select size="small" label="Part of split" value={lineIndex} slotProps={nativeSelect}
              onChange={(event) => {
                const index = Number(event.target.value);
                setLineIndex(index);
                setAmount(toInput(data.lines[index].remainingCents));
                setNewCategoryId(data.lines[index].categoryId ?? '');
              }}>
              {data.lines.map((line, index) => (
                <option key={line.categoryId ?? 'none'} value={index}>
                  {categoryName(line.categoryId)} · {formatCurrency(line.amountCents)}
                </option>
              ))}
            </TextField>
          ) : null}
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
            <TextField size="small" label="Amount covered" value={amount} sx={{ flex: 1 }}
              onChange={(event) => setAmount(event.target.value)} slotProps={{ htmlInput: { inputMode: 'decimal' } }} />
            <TextField size="small" type="month" label="Coverage starts" value={start} sx={{ flex: 1 }}
              slotProps={{ inputLabel: { shrink: true } }} onChange={(event) => setStart(event.target.value)} />
          </Stack>
          <Stack direction="row" spacing={1} justifyContent="flex-end">
            <Button size="small" color="inherit" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="small" variant="outlined" onClick={save}
              disabled={saving || !itemId || (itemId === NEW_ITEM && !name.trim()) || !start || !amount}>Link charge</Button>
          </Stack>
        </Stack>
      ) : null}
    </Box>
  );
}
