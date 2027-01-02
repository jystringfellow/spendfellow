'use client';

import { KeyboardEvent, useEffect, useRef, useState } from 'react';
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
  LinearProgress,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import CloseIcon from '@mui/icons-material/Close';
import CheckIcon from '@mui/icons-material/Check';
import DeleteIcon from '@mui/icons-material/Delete';
import KeyboardBackspaceIcon from '@mui/icons-material/KeyboardBackspace';
import OpenInNewIcon from '@mui/icons-material/OpenInNew';
import SkipNextIcon from '@mui/icons-material/SkipNext';
import PlaylistAddCheckIcon from '@mui/icons-material/PlaylistAddCheck';
import { findUniqueAmazonRefundItemIds } from '@/lib/amazonRefundItems';
import { allocateAmazonSplitAmounts } from '@/lib/amazonSplitAllocation';
import { formatCurrency, parseCurrencyToCents } from '@/lib/money';
import { inferDefaultBudgetExclusionReason } from '@/lib/transactionLedger';
import type { BudgetTransactionGroup, Category, Tag } from '@/types/database';
import TagAutocomplete from './TagAutocomplete';
import BudgetGroupPicker from './BudgetGroupPicker';
import IncomeSourceControl from './IncomeSourceControl';
import RecurringLinkControl from './RecurringLinkControl';
import CategoryPicker from './CategoryPicker';
import CreditCardPaymentLinkButton from './CreditCardPaymentLinkButton';
import FunMoneyAllocationButton from './FunMoneyAllocationButton';
import ManualTransactionDialog, { type ManualTransactionAccountOption } from './ManualTransactionDialog';
import type { EditableTransactionRow } from './TransactionsTable';

interface CategorizationModeButtonProps {
  initialTransaction?: EditableTransactionRow;
  onEditorClose?: () => void;
  onSaved?: (transactionId: string) => void;
  accounts?: ManualTransactionAccountOption[];
  transactions: EditableTransactionRow[];
  categories: Pick<
    Category,
    'id' | 'name' | 'is_income' | 'rollover_enabled' | 'rollover_start_date'
  >[];
  tags: Pick<Tag, 'id' | 'name' | 'color'>[];
  budgetGroups: Pick<BudgetTransactionGroup, 'id' | 'name'>[];
}

interface Draft {
  budgetGroupId: string;
  budgetGroupName: string;
  categoryId: string;
  notes: string;
  tagIds: string[];
  tagNames: string[];
  isSplit: boolean;
  splits: SplitDraft[];
}

interface SplitDraft {
  amount: string;
  categoryId: string;
  notes: string;
  tagIds: string[];
  tagNames: string[];
}

function createDraft(transaction: EditableTransactionRow | undefined): Draft {
  const suggestedCategoryId =
    !transaction?.category_id && !transaction?.transaction_splits?.length
      ? transaction?.category_suggestion?.autoFillCategoryId ?? ''
      : '';
  const initialCategoryId = transaction?.category_id ?? suggestedCategoryId;
  const firstSplit = transaction
    ? {
        amount: formatCurrency(transaction.amount_cents).replace('$', ''),
        categoryId: initialCategoryId,
        notes: transaction.notes ?? '',
        tagIds: transaction.transaction_tag_ids ?? [],
        tagNames: [],
      }
    : undefined;

  return {
    budgetGroupId: transaction?.budget_group?.id ?? '',
    budgetGroupName: '',
    categoryId: initialCategoryId,
    notes: transaction?.notes ?? '',
    tagIds: transaction?.transaction_tag_ids ?? [],
    tagNames: [],
    isSplit: Boolean(transaction?.transaction_splits?.length),
    splits: transaction?.transaction_splits?.length ? transaction.transaction_splits.map((split) => ({
      amount: formatCurrency(split.amount_cents).replace('$', ''),
      categoryId: split.category_id ?? '', notes: split.notes ?? '', tagIds: split.tag_ids, tagNames: [],
    })) : firstSplit ? [firstSplit] : [],
  };
}

function getSplitTotalCents(splits: SplitDraft[]): number {
  return splits.reduce((total, split) => {
    try {
      return total + parseCurrencyToCents(split.amount || '0');
    } catch {
      return total;
    }
  }, 0);
}

function getSplitRemainderCents(transactionAmountCents: number, splits: SplitDraft[], targetIndex: number): number {
  return transactionAmountCents - getSplitTotalCents(splits.filter((_, index) => index !== targetIndex));
}

function startSplitDraft(current: Draft, transactionAmountCents: number): Draft {
  const firstSplit = current.splits[0] ?? {
    amount: formatCurrency(transactionAmountCents).replace('$', ''),
    categoryId: current.categoryId,
    notes: current.notes,
    tagIds: current.tagIds,
    tagNames: current.tagNames,
  };

  return {
    ...current,
    isSplit: true,
    splits:
      current.splits.length >= 2
        ? current.splits
        : [
            {
              ...firstSplit,
              amount: formatCurrency(transactionAmountCents).replace('$', ''),
            },
            {
              amount: '0.00',
              categoryId: '',
              notes: '',
              tagIds: [],
              tagNames: [],
            },
          ],
  };
}

function cancelSplitDraft(current: Draft): Draft {
  const firstSplit = current.splits[0];

  return {
    ...current,
    categoryId: firstSplit?.categoryId ?? current.categoryId,
    notes: firstSplit?.notes ?? current.notes,
    tagIds: firstSplit?.tagIds ?? current.tagIds,
    tagNames: firstSplit?.tagNames ?? current.tagNames,
    isSplit: false,
    splits: firstSplit ? [firstSplit] : current.splits,
  };
}

function getAmazonItemTotalCents(priceCents: number | null, quantity: number | null): number | null {
  if (priceCents === null) {
    return null;
  }

  return priceCents * Math.max(1, quantity ?? 1);
}

function stripCurrencySymbol(value: string) {
  return value.replace('$', '');
}

function hasNonZeroCents(value: number | null) {
  return value !== null && value !== 0;
}

function getAmazonItemsTotalCents(transaction: EditableTransactionRow): number | null {
  const itemTotals = (transaction.amazon_match?.items ?? [])
    .map((item) => getAmazonItemTotalCents(item.priceCents, item.quantity))
    .filter((value): value is number => value !== null);

  if (itemTotals.length === 0) {
    return null;
  }

  return itemTotals.reduce((total, value) => total + value, 0);
}

function getAmazonDisplayItemSubtotalCents(transaction: EditableTransactionRow): number | null {
  const itemSubtotalCents = transaction.amazon_match?.order?.itemSubtotalCents ?? null;
  if (hasNonZeroCents(itemSubtotalCents)) {
    return itemSubtotalCents;
  }

  return getAmazonItemsTotalCents(transaction);
}

function getAmazonBeforeTaxCents(transaction: EditableTransactionRow): number | null {
  const order = transaction.amazon_match?.order;
  if (!order) {
    return null;
  }

  const hasSummaryParts =
    hasNonZeroCents(order.itemSubtotalCents) ||
    hasNonZeroCents(order.discountsCents) ||
    hasNonZeroCents(order.shippingCents);
  if (!hasSummaryParts) {
    if (order.grandTotalCents !== null && order.taxCents !== null) {
      return order.taxCents > order.grandTotalCents / 2 ? order.taxCents : order.grandTotalCents - order.taxCents;
    }

    return null;
  }

  const subtotal = order.itemSubtotalCents ?? 0;
  const shipping = order.shippingCents ?? 0;
  const discounts = order.discountsCents ?? 0;
  return subtotal + shipping + discounts;
}

function getAmazonDisplayTaxCents(transaction: EditableTransactionRow): number | null {
  const order = transaction.amazon_match?.order;
  if (!order) {
    return null;
  }

  const beforeTaxCents = getAmazonBeforeTaxCents(transaction);
  if (beforeTaxCents !== null && order.grandTotalCents !== null && order.taxCents !== null) {
    const inferredTaxCents = order.grandTotalCents - beforeTaxCents;
    if (order.taxCents === beforeTaxCents || order.itemSubtotalCents === null) {
      return inferredTaxCents;
    }
  }

  return order.taxCents;
}

function getAmazonDisplayDiscountsCents(transaction: EditableTransactionRow): number | null {
  const order = transaction.amazon_match?.order;
  if (!order) {
    return null;
  }

  if (hasNonZeroCents(order.discountsCents)) {
    return order.discountsCents;
  }

  const beforeTaxCents = getAmazonBeforeTaxCents(transaction);
  const itemSubtotalCents = getAmazonDisplayItemSubtotalCents(transaction);
  if (beforeTaxCents === null || itemSubtotalCents === null) {
    return order.discountsCents;
  }

  const inferredDiscountsCents = beforeTaxCents - itemSubtotalCents - (order.shippingCents ?? 0);
  return inferredDiscountsCents === 0 ? order.discountsCents : inferredDiscountsCents;
}

function createAmazonSplitDrafts(transaction: EditableTransactionRow, incomeCategoryId: string): SplitDraft[] {
  if (
    !transaction.amazon_match ||
    transaction.amazon_match.isRefund ||
    transaction.amount_cents <= 0 ||
    transaction.amazon_match.items.length === 0
  ) {
    return [];
  }

  const validItems = transaction.amazon_match.items.flatMap((item) => {
    const totalCents = getAmazonItemTotalCents(item.priceCents, item.quantity);
    if (totalCents === null || totalCents <= 0) {
      return [];
    }

    return [
      {
        item,
        totalCents,
      },
    ];
  });

  const allocation = allocateAmazonSplitAmounts(
    validItems.map(({ item, totalCents }) => ({ id: item.id, amountCents: totalCents })),
    transaction.amount_cents,
    transaction.amazon_match.order?.grandTotalCents ?? null
  );
  if (!allocation) {
    return [];
  }

  const allocatedAmountByItemId = new Map(allocation.itemAmounts.map((item) => [item.id, item.amountCents]));
  const itemSplits: SplitDraft[] = validItems.map(({ item }) => ({
    amount: stripCurrencySymbol(formatCurrency(allocatedAmountByItemId.get(item.id) ?? 0)),
    categoryId: '',
    notes: item.title,
    tagIds: [],
    tagNames: [],
  }));

  if (allocation.creditCents > 0) {
    itemSplits.push({
      amount: stripCurrencySymbol(formatCurrency(-allocation.creditCents)),
      categoryId: incomeCategoryId,
      notes: 'Amazon gift card or promotional credit',
      tagIds: [],
      tagNames: [],
    });
  }

  return itemSplits.length >= 2 ? itemSplits : [];
}

function getSingleAmazonItem(items: NonNullable<EditableTransactionRow['amazon_match']>['items']) {
  return items.length === 1 ? items[0] : null;
}

export default function CategorizationModeButton({
  transactions,
  categories,
  tags,
  budgetGroups,
  initialTransaction, onEditorClose, onSaved, accounts,
}: CategorizationModeButtonProps) {
  const router = useRouter();
  const [tagOptions, setTagOptions] = useState(tags);
  const [budgetGroupOptions, setBudgetGroupOptions] = useState(budgetGroups);
  const [isOpen, setIsOpen] = useState(Boolean(initialTransaction));
  const [sessionTransactions, setSessionTransactions] = useState<EditableTransactionRow[]>(() => initialTransaction ? transactions.slice(transactions.findIndex((transaction) => transaction.id === initialTransaction.id)) : []);
  const [currentTransaction, setCurrentTransaction] = useState<EditableTransactionRow | undefined>(initialTransaction);
  const [completedIds, setCompletedIds] = useState<Set<string>>(new Set());
  const [skippedIds, setSkippedIds] = useState<Set<string>>(new Set());
  const [skippedHistory, setSkippedHistory] = useState<EditableTransactionRow[]>([]);
  const [draft, setDraft] = useState<Draft>(() => createDraft(initialTransaction));
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolvedPassThroughIds, setResolvedPassThroughIds] = useState<Set<string>>(new Set());
  const categoryInputRef = useRef<HTMLInputElement | null>(null);
  const [discardAction, setDiscardAction] = useState<(() => void) | null>(null);
  const dirty = JSON.stringify(draft) !== JSON.stringify(createDraft(currentTransaction));

  useEffect(() => {
    if (!isOpen || !dirty) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, isOpen]);

  function withDiscard(action: () => void) {
    if (isSaving) return;
    if (dirty) setDiscardAction(() => action);
    else action();
  }

  function finishEditing() {
    setIsOpen(false);
    onEditorClose?.();
    router.refresh();
  }

  const incomeCategoryId =
    categories.find((category) => category.is_income && category.name.toLowerCase() === 'income transfers')?.id ??
    categories.find((category) => category.is_income)?.id ??
    '';
  const amazonItems = currentTransaction?.amazon_match?.items ?? [];
  const inferredRefundItemIds =
    currentTransaction?.amazon_match?.isRefund && amazonItems.length > 0
      ? findUniqueAmazonRefundItemIds(
          amazonItems.flatMap((item) => {
            const amountCents = getAmazonItemTotalCents(item.priceCents, item.quantity);
            return amountCents !== null && amountCents > 0 ? [{ id: item.id, amountCents }] : [];
          }),
          currentTransaction.amazon_match.amountCents,
          currentTransaction.amazon_match.order?.grandTotalCents ?? null
        )
      : null;
  const amazonDisplayItems = inferredRefundItemIds
    ? amazonItems.filter((item) => inferredRefundItemIds.includes(item.id))
    : amazonItems;
  const amazonRefundItemsFiltered = Boolean(
    currentTransaction?.amazon_match?.isRefund &&
      inferredRefundItemIds &&
      amazonDisplayItems.length < amazonItems.length
  );
  const amazonRefundItemsAmbiguous = Boolean(
    currentTransaction?.amazon_match?.isRefund &&
      amazonItems.length > 1 &&
      inferredRefundItemIds === null
  );
  const amazonRefundItemMatchFound = Boolean(
    currentTransaction?.amazon_match?.isRefund && inferredRefundItemIds
  );
  const amazonSplitDrafts = currentTransaction ? createAmazonSplitDrafts(currentTransaction, incomeCategoryId) : [];
  const singleAmazonItem = getSingleAmazonItem(amazonDisplayItems);
  const amazonDisplayItemSubtotalCents = currentTransaction ? getAmazonDisplayItemSubtotalCents(currentTransaction) : null;
  const amazonDisplayDiscountsCents = currentTransaction ? getAmazonDisplayDiscountsCents(currentTransaction) : null;
  const amazonBeforeTaxCents = currentTransaction ? getAmazonBeforeTaxCents(currentTransaction) : null;
  const amazonDisplayTaxCents = currentTransaction ? getAmazonDisplayTaxCents(currentTransaction) : null;
  const progressCount = completedIds.size;
  const totalCount = sessionTransactions.length;

  useEffect(() => {
    setBudgetGroupOptions(budgetGroups);
  }, [budgetGroups]);

  useEffect(() => {
    if (!isOpen || isSaving || !currentTransaction || draft.isSplit) {
      return;
    }

    const frameId = window.requestAnimationFrame(() => {
      categoryInputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frameId);
  }, [isOpen, isSaving, currentTransaction, draft.isSplit]);

  function openDialog() {
    const nextSessionTransactions = [...transactions];
    setSessionTransactions(nextSessionTransactions);
    setCurrentTransaction(nextSessionTransactions[0]);
    setCompletedIds(new Set());
    setSkippedIds(new Set());
    setSkippedHistory([]);
    setDraft(createDraft(nextSessionTransactions[0]));
    setError(null);
    setIsOpen(true);
  }

  function closeDialog() {
    withDiscard(finishEditing);
  }

  function moveToNext(nextCompletedIds: Set<string>, nextSkippedIds = skippedIds) {
    const nextTransaction = sessionTransactions.find(
      (transaction) => !nextCompletedIds.has(transaction.id)
    );

    setCompletedIds(nextCompletedIds);
    setSkippedIds(nextSkippedIds);
    setCurrentTransaction(nextTransaction);
    setDraft(createDraft(nextTransaction));

    if (!nextTransaction) {
      finishEditing();
    }
  }

  async function saveAndNext(advance = !initialTransaction) {
    if (!currentTransaction || isSaving) {
      return;
    }

    if (!initialTransaction && !draft.isSplit && !draft.categoryId) {
      setError('Choose a category before saving.');
      return;
    }

    let splitPayload:
      | Array<{
          amount_cents: number;
          category_id: string | null;
          notes: string | null;
          tag_ids: string[];
          tag_names: string[];
        }>
      | undefined;

    if (draft.isSplit) {
      if (draft.splits.length < 2) {
        setError('Add at least two split rows.');
        return;
      }

      try {
        splitPayload = draft.splits.map((split) => ({
          amount_cents: parseCurrencyToCents(split.amount),
          category_id: split.categoryId || null,
          notes: split.notes,
          tag_ids: split.tagIds,
          tag_names: split.tagNames,
        }));
      } catch {
        setError('Enter valid split amounts.');
        return;
      }

      if (splitPayload.some((split) => !split.category_id)) {
        setError('Choose a category for each split row.');
        return;
      }

      const splitTotal = splitPayload.reduce((total, split) => total + split.amount_cents, 0);
      if (splitTotal !== currentTransaction.amount_cents) {
        setError('Split amounts must equal the transaction amount.');
        return;
      }
    }

    setIsSaving(true);
    setError(null);

    try {
      const response = await fetch(`/api/transactions/${currentTransaction.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          budget_group_id: draft.budgetGroupId || null,
          budget_group_name:
            !draft.budgetGroupId && draft.budgetGroupName.trim()
              ? draft.budgetGroupName.trim()
              : null,
          category_id: draft.isSplit ? null : draft.categoryId || null,
          notes: draft.isSplit ? null : draft.notes,
          tag_ids: draft.isSplit ? [] : draft.tagIds,
          tag_names: draft.isSplit ? [] : draft.tagNames,
          splits: splitPayload ?? (currentTransaction.transaction_split_count > 0 ? [] : undefined),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        budget_group?: Pick<BudgetTransactionGroup, 'id' | 'name'> | null;
        error?: string;
        tags?: Pick<Tag, 'id' | 'name' | 'color'>[];
      };

      setIsSaving(false);

      if (!response.ok) {
        setError(data.error ?? 'Unable to save transaction.');
        return;
      }

      if (data.tags?.length) {
        setTagOptions((currentTags) => {
          const tagById = new Map(currentTags.map((tag) => [tag.id, tag]));
          data.tags?.forEach((tag) => tagById.set(tag.id, tag));
          return Array.from(tagById.values()).sort((a, b) => a.name.localeCompare(b.name));
        });
      }

      if (data.budget_group) {
        setBudgetGroupOptions((currentGroups) => {
          const groupById = new Map(currentGroups.map((group) => [group.id, group]));
          groupById.set(data.budget_group!.id, data.budget_group!);
          return Array.from(groupById.values()).sort((left, right) => left.name.localeCompare(right.name));
        });
      }

      onSaved?.(currentTransaction.id);
      if (advance) {
        const nextCompletedIds = new Set(completedIds);
        nextCompletedIds.add(currentTransaction.id);
        moveToNext(nextCompletedIds);
        router.refresh();
      } else finishEditing();
    } catch {
      setError('Unable to reach the server. Your changes are kept; try saving again.');
    } finally {
      setIsSaving(false);
    }
  }

  function skip() {
    if (!currentTransaction) {
      return;
    }

    const nextCompletedIds = new Set(completedIds);
    const nextSkippedIds = new Set(skippedIds);
    nextCompletedIds.add(currentTransaction.id);
    nextSkippedIds.add(currentTransaction.id);
    setSkippedHistory((currentSkippedHistory) => [...currentSkippedHistory, currentTransaction]);
    moveToNext(nextCompletedIds, nextSkippedIds);
  }

  function completeCurrentAfterPaymentLink(counterpartTransactionId: string) {
    if (!currentTransaction) {
      return;
    }

    if (dirty) { router.refresh(); return; }
    if (initialTransaction) { finishEditing(); return; }
    const nextCompletedIds = new Set(completedIds);
    nextCompletedIds.add(currentTransaction.id);
    nextCompletedIds.add(counterpartTransactionId);
    moveToNext(nextCompletedIds);
  }

  function completeCurrentAfterPaymentMark() {
    if (dirty) { router.refresh(); return; }
    if (initialTransaction) { finishEditing(); return; }
    if (!currentTransaction) {
      return;
    }

    const nextCompletedIds = new Set(completedIds);
    nextCompletedIds.add(currentTransaction.id);
    moveToNext(nextCompletedIds);
  }

  function handlePassThroughCounterpartExcluded(counterpartTransactionId: string) {
    if (currentTransaction) {
      setResolvedPassThroughIds((current) => new Set([...current, currentTransaction.id, counterpartTransactionId]));
    }
    if (!initialTransaction) {
      setCompletedIds((current) => new Set([...current, counterpartTransactionId]));
    }
  }

  async function quickLinkPassThrough(roleForCurrent: 'primary' | 'funding') {
    const match = currentTransaction?.pass_through_match;
    if (!currentTransaction || !match || isSaving) {
      return;
    }

    setIsSaving(true);
    setError(null);
    try {
      const response = await fetch('/api/pass-through-payment-links', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          primary_transaction_id: roleForCurrent === 'primary' ? currentTransaction.id : match.id,
          funding_transaction_id: roleForCurrent === 'funding' ? currentTransaction.id : match.id,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      setIsSaving(false);
      if (!response.ok) {
        setError(data.error ?? 'Unable to link pass-through payment.');
        return;
      }

      if (roleForCurrent === 'funding') {
        completeCurrentAfterPaymentMark();
        router.refresh();
      } else {
        handlePassThroughCounterpartExcluded(match.id);
        router.refresh();
      }
    } catch {
      setIsSaving(false);
      setError('Unable to reach the server. Try linking again.');
    }
  }

  function goBackToSkipped() {
    const skippedTransaction = skippedHistory[skippedHistory.length - 1];
    if (!skippedTransaction) {
      return;
    }

    const nextCompletedIds = new Set(completedIds);
    const nextSkippedIds = new Set(skippedIds);
    nextCompletedIds.delete(skippedTransaction.id);
    nextSkippedIds.delete(skippedTransaction.id);

    setSkippedHistory((currentSkippedHistory) => currentSkippedHistory.slice(0, -1));
    setCompletedIds(nextCompletedIds);
    setSkippedIds(nextSkippedIds);
    setCurrentTransaction(skippedTransaction);
    setDraft(createDraft(skippedTransaction));
    setError(null);
  }

  return (
    <>
      {!initialTransaction ? <Button
        variant="outlined"
        startIcon={<PlaylistAddCheckIcon />}
        disabled={transactions.length === 0}
        onClick={openDialog}
      >
        Categorize uncategorized ({transactions.length})
      </Button> : null}
      <Dialog
        open={isOpen}
        aria-labelledby="transaction-editor-title"
        onClose={closeDialog}
        fullWidth
        maxWidth="sm"
        PaperProps={{
          onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
            if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
              event.preventDefault();
              void saveAndNext();
            }
          },
        }}
      >
        <DialogTitle id="transaction-editor-title">
          {initialTransaction ? 'Edit transaction' : 'Categorize uncategorized'}
          {dirty ? <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 2 }}>Unsaved changes</Typography> : null}
        </DialogTitle>
        <DialogContent dividers>
          {currentTransaction ? (
            <Stack key={currentTransaction.id} component="fieldset" disabled={isSaving} spacing={2.5} sx={{ border: 0, p: 0, m: 0, minWidth: 0 }}>
              {!initialTransaction ? <Box>
                <Stack direction="row" justifyContent="space-between" spacing={2} sx={{ mb: 1 }}>
                  <Typography variant="body2" color="text.secondary">
                    {progressCount} of {totalCount} done
                  </Typography>
                  {skippedIds.size > 0 ? (
                    <Typography variant="body2" color="text.secondary">
                      {skippedIds.size} skipped
                    </Typography>
                  ) : null}
                </Stack>
                <LinearProgress variant="determinate" value={totalCount ? (progressCount / totalCount) * 100 : 0} />
              </Box> : null}

              <Box>
                <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2}>
                  <Box>
                    <Typography variant="h6">{currentTransaction.merchant_name ?? currentTransaction.description}</Typography>
                    {currentTransaction.merchant_name ? (
                      <Typography color="text.secondary">{currentTransaction.description}</Typography>
                    ) : null}
                  </Box>
                  <Stack spacing={0.25} alignItems="flex-end">
                    <Typography
                      variant="h6"
                      color={currentTransaction.amount_cents < 0 ? 'success.main' : 'text.primary'}
                    >
                      {formatCurrency(Math.abs(currentTransaction.amount_cents))}
                    </Typography>
                    <Chip
                      size="small"
                      color={currentTransaction.amount_cents < 0 ? 'success' : 'default'}
                      label={currentTransaction.amount_cents < 0 ? 'Credit · money back' : 'Debit · money out'}
                    />
                  </Stack>
                </Stack>
                <Stack direction="row" spacing={1} flexWrap="wrap" sx={{ mt: 1 }}>
                  <Chip size="small" label={currentTransaction.date} />
                  <Chip size="small" label={currentTransaction.accounts?.name ?? 'Account'} />
                  <Chip size="small" label={currentTransaction.pending ? 'Pending' : 'Posted'} />
                </Stack>
              </Box>

              {currentTransaction.amount_cents < 0 && !currentTransaction.pending ? (
                <IncomeSourceControl key={currentTransaction.id} transactionId={currentTransaction.id} />
              ) : null}

              {currentTransaction.amount_cents > 0 && !currentTransaction.pending ? (
                <RecurringLinkControl key={`recurring:${currentTransaction.id}`} transactionId={currentTransaction.id}
                  categoryId={draft.categoryId || undefined} />
              ) : null}

              {accounts && currentTransaction.source === 'manual' ? (
                <Box>
                  <ManualTransactionDialog accounts={accounts} categories={categories} transaction={currentTransaction} compact disabled={dirty || isSaving} onSaved={finishEditing} />
                  {dirty ? <Typography variant="caption" color="text.secondary">Save or cancel your changes before editing the manual date, amount, or account.</Typography> : null}
                </Box>
              ) : null}

              <CreditCardPaymentLinkButton
                transactionId={currentTransaction.id}
                ccLink={currentTransaction.credit_card_payment_link ?? null}
                transferLink={currentTransaction.internal_transfer_link ?? null}
                passThroughLink={currentTransaction.pass_through_link ?? null}
                exclusion={currentTransaction.budget_exclusion ?? null}
                defaultExclusionReason={inferDefaultBudgetExclusionReason({
                  amountCents: currentTransaction.amount_cents,
                  accountType: currentTransaction.accounts?.type,
                  accountSubtype: currentTransaction.accounts?.subtype,
                  description: currentTransaction.description,
                  merchantName: currentTransaction.merchant_name,
                })}
                pending={currentTransaction.pending}
                ccEligible={
                  !currentTransaction.pending &&
                  ((currentTransaction.accounts?.type === 'depository' && currentTransaction.amount_cents > 0) ||
                    (currentTransaction.accounts?.type === 'credit' && currentTransaction.amount_cents < 0))
                }
                transferEligible={
                  !currentTransaction.pending &&
                  currentTransaction.accounts?.type === 'depository' &&
                  currentTransaction.amount_cents !== 0
                }
                passThroughEligible={
                  !currentTransaction.pending && currentTransaction.amount_cents !== 0
                }
                onLinked={completeCurrentAfterPaymentLink}
                onExcluded={completeCurrentAfterPaymentMark}
                onPassThroughCounterpartExcluded={handlePassThroughCounterpartExcluded}
              />

              {currentTransaction.pass_through_match &&
              !currentTransaction.pending &&
              !currentTransaction.credit_card_payment_link &&
              !currentTransaction.internal_transfer_link &&
              !currentTransaction.pass_through_link &&
              !currentTransaction.budget_exclusion &&
              !resolvedPassThroughIds.has(currentTransaction.id) &&
              !resolvedPassThroughIds.has(currentTransaction.pass_through_match.id) ? (
                <Alert severity="info" variant="outlined">
                  <Stack spacing={1}>
                    <Typography variant="subtitle2">
                      Possible pass-through duplicate on {currentTransaction.pass_through_match.account_name}
                    </Typography>
                    <Typography variant="body2">
                      {currentTransaction.pass_through_match.date} ·{' '}
                      {currentTransaction.pass_through_match.merchant_name ??
                        currentTransaction.pass_through_match.description}{' '}
                      ({formatCurrency(currentTransaction.pass_through_match.amount_cents)})
                    </Typography>
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      <Button
                        size="small"
                        variant="contained"
                        disabled={isSaving}
                        onClick={() => void quickLinkPassThrough('funding')}
                      >
                        Exclude this as funding leg
                      </Button>
                      <Button
                        size="small"
                        variant="outlined"
                        disabled={isSaving}
                        onClick={() => void quickLinkPassThrough('primary')}
                      >
                        Keep this & exclude {currentTransaction.pass_through_match.account_name}
                      </Button>
                    </Stack>
                  </Stack>
                </Alert>
              ) : null}

              <FunMoneyAllocationButton
                transactionId={currentTransaction.id}
                transactionDate={currentTransaction.date}
                transactionAmountCents={currentTransaction.amount_cents}
                transactionDescription={currentTransaction.merchant_name ?? currentTransaction.description}
                categories={categories}
                allocations={currentTransaction.fun_money_allocations}
                eligible={
                  !currentTransaction.pending &&
                  currentTransaction.amount_cents < 0 &&
                  !currentTransaction.credit_card_payment_link &&
                  !currentTransaction.internal_transfer_link &&
                  currentTransaction.pass_through_link?.role !== 'funding' &&
                  !currentTransaction.budget_exclusion
                }
              />

              {currentTransaction.amazon_match ? (
                <Box
                  sx={{
                    border: 1,
                    borderColor: currentTransaction.amazon_match.isRefund ? 'success.main' : 'divider',
                    borderRadius: 1,
                    p: 1.5,
                    bgcolor: currentTransaction.amazon_match.isRefund
                      ? 'rgba(46, 125, 50, 0.06)'
                      : 'rgba(109, 255, 46, 0.05)',
                  }}
                >
                  <Stack spacing={1.25}>
                    {currentTransaction.amazon_match.isRefund ? (
                      <Alert severity="success" variant="filled">
                        <Typography variant="subtitle2">Refund credit — not a purchase</Typography>
                        <Typography variant="body2">
                          Amazon links refunds to the original order. Order totals and items below are reference
                          details for identifying what was returned; they are not a new debit.
                        </Typography>
                      </Alert>
                    ) : null}

                    <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={1}>
                      <Box>
                        <Typography variant="subtitle2">
                          {currentTransaction.amazon_match.isRefund ? 'Amazon refund match' : 'Amazon purchase match'}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Order #{currentTransaction.amazon_match.orderId}
                          {currentTransaction.amazon_match.transactionDate
                            ? ` - ${currentTransaction.amazon_match.transactionDate}`
                            : ''}
                        </Typography>
                      </Box>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Chip
                          size="small"
                          color={currentTransaction.amazon_match.isRefund ? 'success' : 'default'}
                          label={`${currentTransaction.amazon_match.isRefund ? 'Refund credit' : 'Purchase debit'} ${formatCurrency(
                            Math.abs(currentTransaction.amazon_match.amountCents)
                          )}`}
                        />
                        {currentTransaction.amazon_match.order?.orderDetailUrl ? (
                          <Button
                            component="a"
                            href={currentTransaction.amazon_match.order.orderDetailUrl}
                            target="_blank"
                            rel="noreferrer"
                            size="small"
                            endIcon={<OpenInNewIcon fontSize="small" />}
                          >
                            {currentTransaction.amazon_match.isRefund ? 'Original order' : 'Order'}
                          </Button>
                        ) : null}
                      </Stack>
                    </Stack>

                    {currentTransaction.amazon_match.order ? (
                      <Stack spacing={0.5}>
                        {currentTransaction.amazon_match.isRefund ? (
                          <Typography variant="caption" color="text.secondary" sx={{ fontWeight: 700 }}>
                            Original order totals (reference only)
                          </Typography>
                        ) : null}
                        <Stack direction="row" spacing={1} flexWrap="wrap">
                          {amazonDisplayItemSubtotalCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Items ${formatCurrency(amazonDisplayItemSubtotalCents)}`}
                            />
                          ) : null}
                          {currentTransaction.amazon_match.order.shippingCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Shipping ${formatCurrency(currentTransaction.amazon_match.order.shippingCents)}`}
                            />
                          ) : null}
                          {amazonDisplayDiscountsCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Discounts ${formatCurrency(amazonDisplayDiscountsCents)}`}
                            />
                          ) : null}
                          {amazonBeforeTaxCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Before tax ${formatCurrency(amazonBeforeTaxCents)}`}
                            />
                          ) : null}
                          {amazonDisplayTaxCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Estimated tax ${formatCurrency(amazonDisplayTaxCents)}`}
                            />
                          ) : null}
                          {currentTransaction.amazon_match.order.grandTotalCents !== null ? (
                            <Chip
                              size="small"
                              variant="outlined"
                              label={`Order total ${formatCurrency(currentTransaction.amazon_match.order.grandTotalCents)}`}
                            />
                          ) : null}
                        </Stack>
                      </Stack>
                    ) : null}

                    {amazonRefundItemsAmbiguous ? (
                      <Alert severity="warning">
                        Amazon did not identify a unique returned item from the refund amount. The list below is the
                        full original order, not a list of newly purchased items. Confirm the return in Amazon before
                        categorizing it.
                      </Alert>
                    ) : amazonRefundItemsFiltered ? (
                      <Typography variant="body2" color="text.secondary">
                        The likely returned {amazonDisplayItems.length === 1 ? 'item was' : 'items were'} inferred by
                        matching the refund amount after tax and discounts.
                      </Typography>
                    ) : null}

                    {amazonDisplayItems.length > 0 ? (
                      <Stack spacing={0.75}>
                        {currentTransaction.amazon_match.isRefund ? (
                          <Typography variant="subtitle2">
                            {amazonRefundItemMatchFound
                              ? `Likely returned ${amazonDisplayItems.length === 1 ? 'item' : 'items'}`
                              : 'Original order items (reference only)'}
                          </Typography>
                        ) : null}
                        {amazonDisplayItems.map((item) => {
                          const itemTotalCents = getAmazonItemTotalCents(item.priceCents, item.quantity);
                          return (
                            <Box
                              key={item.id}
                              sx={{
                                display: 'grid',
                                gridTemplateColumns: { xs: '1fr', sm: 'minmax(0, 1fr) auto' },
                                gap: 1,
                                alignItems: 'start',
                              }}
                            >
                              <Box sx={{ minWidth: 0 }}>
                                <Typography variant="body2" sx={{ fontWeight: 600 }}>
                                  {item.title}
                                </Typography>
                                <Typography variant="caption" color="text.secondary">
                                  {item.asin ?? 'No ASIN'}
                                  {item.quantity && item.quantity > 1 ? ` - Qty ${item.quantity}` : ''}
                                </Typography>
                              </Box>
                              <Typography variant="body2" sx={{ whiteSpace: 'nowrap', textAlign: { sm: 'right' } }}>
                                {itemTotalCents === null
                                  ? '-'
                                  : item.quantity && item.quantity > 1
                                    ? `${formatCurrency(item.priceCents ?? 0)} x ${item.quantity} = ${formatCurrency(
                                        itemTotalCents
                                      )}`
                                    : formatCurrency(itemTotalCents)}
                              </Typography>
                            </Box>
                          );
                        })}
                      </Stack>
                    ) : (
                      <Typography variant="body2" color="text.secondary">
                        No Amazon item rows imported for this order yet.
                      </Typography>
                    )}

                    {amazonSplitDrafts.length > 0 ? (
                      <Box>
                        <Button
                          size="small"
                          variant="outlined"
                          startIcon={<PlaylistAddCheckIcon />}
                          onClick={() =>
                            setDraft((current) => ({
                              ...current,
                              isSplit: true,
                              splits: amazonSplitDrafts,
                            }))
                          }
                        >
                          Use items as splits
                        </Button>
                      </Box>
                    ) : singleAmazonItem ? (
                      <Box>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() =>
                            setDraft((current) => ({
                              ...current,
                              notes: singleAmazonItem.title,
                            }))
                          }
                        >
                          Use item as note
                        </Button>
                      </Box>
                    ) : null}
                  </Stack>
                </Box>
              ) : null}

              <Divider />

              <Stack spacing={2}>
                {!draft.isSplit ? (
                  <>
                    <Box>
                      <CategoryPicker
                        categories={categories}
                        label="Transaction category"
                        autoFocus
                        inputRef={categoryInputRef}
                        value={draft.categoryId}
                        onChange={(categoryId) => setDraft((current) => ({ ...current, categoryId }))}
                        onEnterWhenClosed={() => {
                          if (draft.categoryId) {
                            void saveAndNext(!initialTransaction);
                          }
                        }}
                        emptyLabel="Choose category"
                      />
                      {currentTransaction.category_suggestion ? (
                        currentTransaction.category_suggestion.autoFillCategoryId &&
                        draft.categoryId ===
                          currentTransaction.category_suggestion.autoFillCategoryId ? (
                          <Typography
                            variant="caption"
                            color="text.secondary"
                            sx={{ display: 'block', mt: 0.75 }}
                          >
                            Suggested from {currentTransaction.category_suggestion.totalMatches} past{' '}
                            {currentTransaction.category_suggestion.totalMatches === 1
                              ? 'transaction'
                              : 'transactions'}{' '}
                            · Press Enter to confirm or type to change
                          </Typography>
                        ) : currentTransaction.category_suggestion.candidates.length > 0 ? (
                          <Stack
                            direction="row"
                            spacing={0.75}
                            alignItems="center"
                            flexWrap="wrap"
                            useFlexGap
                            sx={{ mt: 1 }}
                          >
                            <Typography variant="caption" color="text.secondary">
                              Suggested:
                            </Typography>
                            {currentTransaction.category_suggestion.candidates.map((candidate) => {
                              const categoryName = categories.find(
                                (category) => category.id === candidate.categoryId
                              )?.name;
                              if (!categoryName) {
                                return null;
                              }
                              const isSelected = draft.categoryId === candidate.categoryId;
                              return (
                                <Chip
                                  key={candidate.categoryId}
                                  size="small"
                                  clickable
                                  color={isSelected ? 'primary' : 'default'}
                                  variant={isSelected ? 'filled' : 'outlined'}
                                  label={`${categoryName} · ${candidate.count}×`}
                                  onClick={() => {
                                    setDraft((current) => ({
                                      ...current,
                                      categoryId: candidate.categoryId,
                                    }));
                                    categoryInputRef.current?.focus();
                                  }}
                                />
                              );
                            })}
                          </Stack>
                        ) : null
                      ) : null}
                    </Box>

                    <Box>
                      <BudgetGroupPicker
                        groups={budgetGroupOptions}
                        groupId={draft.budgetGroupId}
                        newGroupName={draft.budgetGroupName}
                        onChange={({ groupId, newGroupName }) =>
                          setDraft((current) => ({
                            ...current,
                            budgetGroupId: groupId,
                            budgetGroupName: newGroupName,
                          }))
                        }
                        onEnterWhenClosed={() => {
                          if (draft.categoryId) {
                            void saveAndNext(!initialTransaction);
                          }
                        }}
                      />
                      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                        Linked transactions share one cell in the monthly budget.
                      </Typography>
                    </Box>

                    <TagAutocomplete
                      tags={tagOptions}
                      selectedTagIds={draft.tagIds}
                      newTagNames={draft.tagNames}
                      onChange={({ tagIds, tagNames }) =>
                        setDraft((current) => ({
                          ...current,
                          tagIds,
                          tagNames,
                        }))
                      }
                    />

                    <TextField
                      size="small"
                      fullWidth
                      multiline
                      minRows={3}
                      label="Notes"
                      value={draft.notes}
                      onChange={(event) => setDraft((current) => ({ ...current, notes: event.target.value }))}
                      placeholder="Note"
                    />

                    <Button variant="outlined" onClick={() => setDraft((current) => startSplitDraft(current, currentTransaction.amount_cents))}>
                      Split transaction
                    </Button>
                  </>
                ) : (
                  <Stack spacing={1.5}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                      <Typography variant="subtitle2">Splits</Typography>
                      <Stack direction="row" spacing={1} alignItems="center">
                        <Typography
                          variant="body2"
                          color={
                            getSplitTotalCents(draft.splits) === currentTransaction.amount_cents
                              ? 'success.main'
                              : 'error.main'
                          }
                        >
                          {formatCurrency(getSplitTotalCents(draft.splits))} / {formatCurrency(currentTransaction.amount_cents)}
                        </Typography>
                        <Button
                          size="small"
                          color="inherit"
                          startIcon={<CloseIcon />}
                          onClick={() => setDraft((current) => cancelSplitDraft(current))}
                        >
                          Cancel split
                        </Button>
                      </Stack>
                    </Stack>

                    {draft.splits.map((split, index) => (
                      <Box key={index} sx={{ border: 1, borderColor: 'divider', borderRadius: 1, p: 1.5 }}>
                        <Stack spacing={1.25}>
                          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                            <TextField
                              size="small"
                              label="Amount"
                              value={split.amount}
                              onChange={(event) =>
                                setDraft((current) => ({
                                  ...current,
                                  splits: current.splits.map((currentSplit, splitIndex) =>
                                    splitIndex === index ? { ...currentSplit, amount: event.target.value } : currentSplit
                                  ),
                                }))
                              }
                              sx={{ width: { xs: '100%', sm: 130 } }}
                            />
                            <CategoryPicker
                              categories={categories}
                              label={`Category for split ${index + 1}`}
                              autoFocus={index === 0}
                              value={split.categoryId}
                              onChange={(categoryId) =>
                                setDraft((current) => ({
                                  ...current,
                                  splits: current.splits.map((currentSplit, splitIndex) =>
                                    splitIndex === index ? { ...currentSplit, categoryId } : currentSplit
                                  ),
                                }))
                              }
                              emptyLabel="Choose category"
                            />
                          </Stack>
                          <TagAutocomplete
                            tags={tagOptions}
                            selectedTagIds={split.tagIds}
                            newTagNames={split.tagNames}
                            onChange={({ tagIds, tagNames }) =>
                              setDraft((current) => ({
                                ...current,
                                splits: current.splits.map((currentSplit, splitIndex) =>
                                  splitIndex === index ? { ...currentSplit, tagIds, tagNames } : currentSplit
                                ),
                              }))
                            }
                          />
                          <TextField
                            size="small"
                            fullWidth
                            value={split.notes}
                            onChange={(event) =>
                              setDraft((current) => ({
                                ...current,
                                splits: current.splits.map((currentSplit, splitIndex) =>
                                  splitIndex === index ? { ...currentSplit, notes: event.target.value } : currentSplit
                                ),
                              }))
                            }
                            placeholder="Split note"
                          />
                          <Stack direction="row" spacing={1} justifyContent="space-between">
                            <Button
                              size="small"
                              onClick={() =>
                                setDraft((current) => ({
                                  ...current,
                                  splits: current.splits.map((currentSplit, splitIndex) =>
                                    splitIndex === index
                                      ? {
                                          ...currentSplit,
                                          amount: formatCurrency(
                                            getSplitRemainderCents(currentTransaction.amount_cents, current.splits, index)
                                          ).replace('$', ''),
                                        }
                                      : currentSplit
                                  ),
                                }))
                              }
                            >
                              Fill remainder
                            </Button>
                            <Button
                              size="small"
                              color="error"
                              startIcon={<DeleteIcon />}
                              disabled={draft.splits.length <= 1}
                              onClick={() =>
                                setDraft((current) => ({
                                  ...current,
                                  splits: current.splits.filter((_, splitIndex) => splitIndex !== index),
                                }))
                              }
                            >
                              Remove
                            </Button>
                          </Stack>
                        </Stack>
                      </Box>
                    ))}

                    <Button
                      variant="outlined"
                      startIcon={<AddIcon />}
                      onClick={() =>
                        setDraft((current) => ({
                          ...current,
                          splits: [
                            ...current.splits,
                            {
                              amount: '0.00',
                              categoryId: '',
                              notes: '',
                              tagIds: [],
                              tagNames: [],
                            },
                          ],
                        }))
                      }
                    >
                      Add split
                    </Button>
                  </Stack>
                )}
              </Stack>

              {error ? <Alert severity="error">{error}</Alert> : null}
            </Stack>
          ) : (
            <Alert severity="success">No uncategorized transactions left.</Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ flexWrap: 'wrap', gap: 1 }}>
          {!initialTransaction && currentTransaction && !draft.isSplit ? (
            <Typography variant="caption" color="text.secondary" sx={{ mr: 'auto', pl: 1 }}>
              Type to search · Enter or Tab to pick · Enter again (or ⌘↵) to save
            </Typography>
          ) : null}
          <Button onClick={closeDialog} disabled={isSaving}>{initialTransaction ? 'Cancel' : 'Close'}</Button>
          {!initialTransaction ? <>
          <Button
            startIcon={<KeyboardBackspaceIcon />}
            onClick={() => withDiscard(goBackToSkipped)}
            disabled={skippedHistory.length === 0 || isSaving}
          >
            Back
          </Button>
          <Button startIcon={<SkipNextIcon />} onClick={() => withDiscard(skip)} disabled={!currentTransaction || isSaving}>
            Skip
          </Button>
          </> : null}
          {initialTransaction ? <Button variant="contained" onClick={() => void saveAndNext(false)} disabled={!currentTransaction || isSaving}>
            {isSaving ? 'Saving…' : 'Save changes'}
          </Button> : null}
          {!initialTransaction ? <Button
            variant="contained"
            startIcon={<CheckIcon />}
            onClick={() => void saveAndNext()}
            disabled={!currentTransaction || isSaving}
          >
            {isSaving ? 'Saving...' : 'Save and next'}
          </Button> : null}
        </DialogActions>
      </Dialog>
      <Dialog open={Boolean(discardAction)} onClose={() => setDiscardAction(null)} aria-labelledby="discard-editor-title">
        <DialogTitle id="discard-editor-title">Discard unsaved changes?</DialogTitle>
        <DialogContent>Your changes to this transaction have not been saved.</DialogContent>
        <DialogActions>
          <Button onClick={() => setDiscardAction(null)}>Keep editing</Button>
          <Button color="error" onClick={() => { const action = discardAction; setDiscardAction(null); action?.(); }}>Discard changes</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
