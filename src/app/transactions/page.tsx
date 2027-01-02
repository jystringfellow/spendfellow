import { redirect } from 'next/navigation';
import {
  Box,
  Button,
  Container,
  Divider,
  Paper,
  Stack,
  Typography,
} from '@mui/material';
import Link from '@/components/common/Link';
import TransactionFilters from '@/components/transactions/TransactionFilters';
import CategorizationModeButton from '@/components/transactions/CategorizationModeButton';
import PotentialLinksButton from '@/components/transactions/PotentialLinksButton';
import TransactionsTable, { AmazonTransactionMatch, EditableTransactionRow } from '@/components/transactions/TransactionsTable';
import ManualTransactionDialog, { type ManualTransactionAccountOption } from '@/components/transactions/ManualTransactionDialog';
import type {
  CreditCardPaymentLinkSummary,
  PassThroughLinkSummary,
} from '@/components/transactions/CreditCardPaymentLinkButton';
import type { FunMoneyAllocationSummary } from '@/components/transactions/FunMoneyAllocationButton';
import { getCurrentHousehold } from '@/lib/households';
import { loadAllRows } from '@/lib/loadAllRows';
import { matchAmazonPaymentsToTransactions } from '@/lib/amazonTransactionMatching';
import {
  buildCategorySuggestions,
  type CategorySuggestionSummary,
  type HistoricalCategorizedTransaction,
} from '@/lib/categorySuggestions';
import {
  findPotentialTransactionLinks,
  type PotentialLinkTransaction,
} from '@/lib/potentialLinks';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import type {
  AmazonOrder,
  AmazonOrderItem,
  AmazonPaymentTransaction,
  BudgetTransactionGroup,
  BudgetTransactionGroupMember,
  Category,
  Tag,
  TransactionBudgetExclusion,
  TransactionTag,
} from '@/types/database';

const PAGE_SIZE = 50;
const SORT_COLUMNS = ['date', 'amount_cents', 'merchant_name', 'description'] as const;

interface TransactionsPageProps {
  searchParams?: Promise<{
    accountId?: string;
    categoryId?: string;
    incomeSourceId?: string;
    dir?: string;
    from?: string;
    page?: string;
    q?: string;
    sort?: string;
    to?: string;
  }>;
}

function getSelectedPage(pageParam: string | undefined) {
  const parsedPage = Number(pageParam);
  return Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
}

function getSortColumn(sortParam: string | undefined): (typeof SORT_COLUMNS)[number] {
  return SORT_COLUMNS.includes(sortParam as (typeof SORT_COLUMNS)[number])
    ? (sortParam as (typeof SORT_COLUMNS)[number])
    : 'date';
}

function getSortDirection(dirParam: string | undefined): 'asc' | 'desc' {
  return dirParam === 'asc' ? 'asc' : 'desc';
}

function isIsoDate(value: string | undefined): value is string {
  return Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));
}

function getSearchText(value: string | undefined) {
  return value?.replace(/[%,]/g, ' ').trim() ?? '';
}

function buildTransactionsHref(
  currentParams: Awaited<TransactionsPageProps['searchParams']>,
  updates: Record<string, string | number | null>
) {
  const params = new URLSearchParams();
  Object.entries(currentParams ?? {}).forEach(([key, value]) => {
    if (value) {
      params.set(key, value);
    }
  });
  Object.entries(updates).forEach(([key, value]) => {
    if (value === null || value === '') {
      params.delete(key);
    } else {
      params.set(key, String(value));
    }
  });
  const queryString = params.toString();
  return queryString ? `/transactions?${queryString}` : '/transactions';
}

function addDays(date: string, days: number) {
  const parsedDate = new Date(`${date}T00:00:00`);
  parsedDate.setDate(parsedDate.getDate() + days);
  return parsedDate.toISOString().slice(0, 10);
}

function getAmazonMatchAmountCandidates(amountCents: number) {
  return Array.from(new Set([amountCents, -amountCents]));
}

function createAmazonMatch(
  payment: AmazonPaymentTransaction,
  orderById: Map<string, AmazonOrder>,
  itemsByOrderId: Map<string, AmazonOrderItem[]>
): AmazonTransactionMatch {
  const order = orderById.get(payment.order_id) ?? null;
  return {
    paymentTransactionId: payment.id,
    orderId: payment.order_id,
    transactionDate: payment.transaction_date,
    amountCents: payment.amount_cents,
    merchantText: payment.merchant_text,
    isRefund: payment.is_refund,
    order: order
      ? {
          orderDetailUrl: order.order_detail_url,
          itemSubtotalCents: order.item_subtotal_cents,
          shippingCents: order.shipping_cents,
          discountsCents: order.discounts_cents,
          taxCents: order.tax_cents,
          grandTotalCents: order.grand_total_cents,
        }
      : null,
    items: (itemsByOrderId.get(payment.order_id) ?? []).map((item) => ({
      id: item.id,
      title: item.title,
      priceCents: item.price_cents,
      asin: item.asin,
      quantity: item.quantity,
      sortOrder: item.sort_order,
    })),
  };
}

export default async function TransactionsPage({ searchParams: searchParamsPromise }: TransactionsPageProps) {
  const searchParams = await searchParamsPromise;
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const household = await getCurrentHousehold(supabase);
  const selectedPage = getSelectedPage(searchParams?.page);
  const sortColumn = getSortColumn(searchParams?.sort);
  const sortDirection = getSortDirection(searchParams?.dir);
  const searchText = getSearchText(searchParams?.q);
  const fromDate = isIsoDate(searchParams?.from) ? searchParams?.from : '';
  const toDate = isIsoDate(searchParams?.to) ? searchParams?.to : '';
  const selectedAccountId = searchParams?.accountId ?? '';
  const selectedCategoryId = searchParams?.categoryId ?? '';
  const incomeSources = household ? await loadAllRows<{ id: string; name: string }>((from, to) => supabase
    .from('income_sources').select('id, name').eq('household_id', household.id)
    .order('name').order('id').range(from, to)) : [];
  const selectedIncomeSourceId = incomeSources.some((source) => source.id === searchParams?.incomeSourceId)
    ? searchParams!.incomeSourceId! : '';

  let transactionsQuery = household
    ? supabase
        .from('transactions_with_payer')
        .select('*', { count: 'exact' })
        .eq('household_id', household.id)
    : null;

  if (transactionsQuery && searchText) {
    transactionsQuery = transactionsQuery.or(`merchant_name.ilike.%${searchText}%,description.ilike.%${searchText}%`);
  }
  if (transactionsQuery && selectedAccountId) {
    transactionsQuery = transactionsQuery.eq('account_id', selectedAccountId);
  }
  if (transactionsQuery && selectedIncomeSourceId) {
    transactionsQuery = transactionsQuery.eq('income_source_id', selectedIncomeSourceId);
  }
  if (transactionsQuery && selectedCategoryId === 'uncategorized') {
    transactionsQuery = transactionsQuery
      .is('category_id', null)
      .eq('has_splits', false)
      .eq('is_budget_excluded', false);
  } else if (transactionsQuery && selectedCategoryId === 'excluded') {
    transactionsQuery = transactionsQuery.eq('is_budget_excluded', true);
  } else if (transactionsQuery && selectedCategoryId) {
    transactionsQuery = transactionsQuery.eq('category_id', selectedCategoryId);
  }
  if (transactionsQuery && fromDate) {
    transactionsQuery = transactionsQuery.gte('date', fromDate);
  }
  if (transactionsQuery && toDate) {
    transactionsQuery = transactionsQuery.lte('date', toDate);
  }

  const rangeFrom = (selectedPage - 1) * PAGE_SIZE;
  const rangeTo = rangeFrom + PAGE_SIZE - 1;
  const pagedTransactionsQuery = transactionsQuery
    ?.order(sortColumn, { ascending: sortDirection === 'asc', nullsFirst: false })
    .order('id', { ascending: true })
    .range(rangeFrom, rangeTo);

  const [
    transactionResult,
    { data: uncategorizedRows },
    { data: categoryRows },
    { data: tagRows },
    { data: accountRows },
    { data: budgetGroupRows },
  ] = household
    ? await Promise.all([
        pagedTransactionsQuery ?? Promise.resolve({ data: [], count: 0 }),
        supabase
          .from('transactions_with_budget_status')
          .select('*')
          .eq('household_id', household.id)
          .is('category_id', null)
          .eq('has_splits', false)
          .eq('is_budget_excluded', false)
          .order('date', { ascending: true }),
        supabase
          .from('categories')
          .select('id, name, is_income, rollover_enabled, rollover_start_date')
          .eq('household_id', household.id)
          .eq('is_group', false)
          .order('sort_order', { ascending: true })
          .order('name', { ascending: true }),
        supabase.from('tags').select('id, name, color').eq('household_id', household.id).order('name'),
        supabase
          .from('accounts')
          .select('id, name, official_name, type, subtype, source, plaid_item_id, plaid_environment')
          .eq('household_id', household.id)
          .eq('is_active', true)
          .order('name'),
        supabase
          .from('budget_transaction_groups')
          .select('*')
          .eq('household_id', household.id)
          .order('name', { ascending: true }),
      ])
    : [
        { data: [], count: 0 },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
        { data: [] },
      ];
  const transactionRows = transactionResult.data ?? [];
  const totalTransactionCount = transactionResult.count ?? transactionRows.length;
  const totalPages = Math.max(1, Math.ceil(totalTransactionCount / PAGE_SIZE));
  const transactionIds = [
    ...(transactionRows ?? []).map((transaction) => transaction.id),
    ...(uncategorizedRows ?? []).map((transaction) => transaction.id),
  ];
  const { data: transactionTagRows } =
    household && transactionIds.length > 0
      ? await supabase.from('transaction_tags').select('transaction_id, tag_id').in('transaction_id', transactionIds)
      : { data: [] };
  const { data: transactionSplitRows, error: transactionSplitsError } =
    household && transactionIds.length > 0
      ? await supabase.from('transaction_splits').select('id, transaction_id, amount_cents, category_id, notes, sort_order').in('transaction_id', transactionIds).order('sort_order')
      : { data: [], error: null };
  if (transactionSplitsError) throw new Error(transactionSplitsError.message);
  const splitIds = (transactionSplitRows ?? []).map((split) => split.id);
  const { data: splitTagRows, error: splitTagsError } = splitIds.length > 0
    ? await supabase.from('transaction_split_tags').select('transaction_split_id, tag_id').in('transaction_split_id', splitIds)
    : { data: [], error: null };
  if (splitTagsError) throw new Error(splitTagsError.message);
  const splitsByTransactionId = new Map<string, NonNullable<EditableTransactionRow['transaction_splits']>>();
  (transactionSplitRows ?? []).forEach((split) => {
    splitsByTransactionId.set(split.transaction_id, [...(splitsByTransactionId.get(split.transaction_id) ?? []), {
      ...split, tag_ids: (splitTagRows ?? []).filter((tag) => tag.transaction_split_id === split.id).map((tag) => tag.tag_id),
    }]);
  });
  const tagIdsByTransactionId = new Map<string, string[]>();
  ((transactionTagRows ?? []) as TransactionTag[]).forEach((transactionTag) => {
    const currentTagIds = tagIdsByTransactionId.get(transactionTag.transaction_id) ?? [];
    tagIdsByTransactionId.set(transactionTag.transaction_id, [...currentTagIds, transactionTag.tag_id]);
  });
  const splitCountByTransactionId = new Map<string, number>();
  (transactionSplitRows ?? []).forEach((transactionSplit) => {
    splitCountByTransactionId.set(
      transactionSplit.transaction_id,
      (splitCountByTransactionId.get(transactionSplit.transaction_id) ?? 0) + 1
    );
  });
  const accountSubtypeById = new Map<string, string | null>(
    ((accountRows ?? []) as Array<{ id: string; subtype: string | null }>).map((account) => [
      account.id,
      account.subtype,
    ])
  );
  const mapViewRowToAccount = (row: {
    account_id?: string | null;
    account_name?: string | null;
    account_type?: string | null;
    account_source?: 'plaid' | 'manual' | null;
  }) =>
    row.account_name
      ? {
          name: row.account_name,
          type: row.account_type ?? '',
          subtype: row.account_id ? accountSubtypeById.get(row.account_id) ?? null : null,
          source: row.account_source ?? ('plaid' as const),
        }
      : null;

  const transactions = (transactionRows ?? []).map((transaction) => ({
    ...transaction,
    accounts: mapViewRowToAccount(transaction),
    transaction_tag_ids: tagIdsByTransactionId.get(transaction.id) ?? [],
    transaction_split_count: splitCountByTransactionId.get(transaction.id) ?? 0,
    transaction_splits: splitsByTransactionId.get(transaction.id) ?? [],
    fun_money_allocations: [],
  })) as EditableTransactionRow[];
  const uncategorizedTransactions = (uncategorizedRows ?? [])
    .map((transaction) => ({
      ...transaction,
      accounts: mapViewRowToAccount(transaction),
      transaction_tag_ids: tagIdsByTransactionId.get(transaction.id) ?? [],
      transaction_split_count: splitCountByTransactionId.get(transaction.id) ?? 0,
      fun_money_allocations: [],
    }))
    .filter((transaction) => transaction.transaction_split_count === 0) as EditableTransactionRow[];
  const categories = (categoryRows ?? []) as Pick<
    Category,
    'id' | 'name' | 'is_income' | 'rollover_enabled' | 'rollover_start_date'
  >[];
  const tags = (tagRows ?? []) as Pick<Tag, 'id' | 'name' | 'color'>[];
  const accountOptions = ((accountRows ?? []) as Array<
    ManualTransactionAccountOption & {
      official_name: string | null;
      subtype: string | null;
      plaid_item_id: string | null;
      plaid_environment: string | null;
    }
  >).map(({ id, name, type, source }) => ({
    id,
    name,
    type,
    source,
  }));
  const resultStart = totalTransactionCount === 0 ? 0 : rangeFrom + 1;
  const resultEnd = Math.min(totalTransactionCount, rangeFrom + transactions.length);

  const loadedTransactionIds = Array.from(
    new Set([...transactions.map((transaction) => transaction.id), ...uncategorizedTransactions.map((transaction) => transaction.id)])
  );
  const budgetGroups = (budgetGroupRows ?? []) as BudgetTransactionGroup[];
  const { data: budgetGroupMemberRows } =
    household && loadedTransactionIds.length > 0
      ? await supabase
          .from('budget_transaction_group_members')
          .select('transaction_id, group_id, household_id, created_by, created_at')
          .eq('household_id', household.id)
          .in('transaction_id', loadedTransactionIds)
      : { data: [] };
  const budgetGroupById = new Map(budgetGroups.map((group) => [group.id, group]));
  const budgetGroupIdByTransactionId = new Map(
    ((budgetGroupMemberRows ?? []) as BudgetTransactionGroupMember[]).map((member) => [
      member.transaction_id,
      member.group_id,
    ])
  );
  const { data: funMoneyAllocationRows } =
    household && loadedTransactionIds.length > 0
      ? await supabase
          .from('category_balance_adjustments')
          .select('id, category_id, amount_cents, effective_date, description, source_transaction_id')
          .eq('household_id', household.id)
          .in('source_transaction_id', loadedTransactionIds)
          .eq('status', 'posted')
      : { data: [] };
  const funMoneyAllocationsByTransactionId = new Map<string, FunMoneyAllocationSummary[]>();
  (
    (funMoneyAllocationRows ?? []) as Array<
      FunMoneyAllocationSummary & { source_transaction_id: string }
    >
  ).forEach((allocation) => {
    funMoneyAllocationsByTransactionId.set(allocation.source_transaction_id, [
      ...(funMoneyAllocationsByTransactionId.get(allocation.source_transaction_id) ?? []),
      allocation,
    ]);
  });
  const [
    { data: paymentLinkRows },
    { data: transferLinkRows },
    { data: passThroughLinkRows },
    { data: budgetExclusionRows },
    { data: recentUnexcludedRows },
    { data: allPassThroughPrimaryRows },
    { data: plaidItemRows },
  ] = household
    ? await Promise.all([
        loadedTransactionIds.length > 0
          ? supabase
              .from('credit_card_payment_links')
              .select('id, checking_transaction_id, credit_transaction_id')
              .eq('household_id', household.id)
              .or(
                `checking_transaction_id.in.(${loadedTransactionIds.join(',')}),credit_transaction_id.in.(${loadedTransactionIds.join(',')})`
              )
          : Promise.resolve({ data: [] }),
        loadedTransactionIds.length > 0
          ? supabase
              .from('internal_transfer_links')
              .select('id, source_transaction_id, destination_transaction_id')
              .eq('household_id', household.id)
              .or(
                `source_transaction_id.in.(${loadedTransactionIds.join(',')}),destination_transaction_id.in.(${loadedTransactionIds.join(',')})`
              )
          : Promise.resolve({ data: [] }),
        loadedTransactionIds.length > 0
          ? supabase
              .from('pass_through_payment_links')
              .select('id, primary_transaction_id, funding_transaction_id')
              .eq('household_id', household.id)
              .or(
                `primary_transaction_id.in.(${loadedTransactionIds.join(',')}),funding_transaction_id.in.(${loadedTransactionIds.join(',')})`
              )
          : Promise.resolve({ data: [] }),
        loadedTransactionIds.length > 0
          ? supabase
              .from('transaction_budget_exclusions')
              .select('transaction_id, household_id, reason, created_by, created_at')
              .eq('household_id', household.id)
              .in('transaction_id', loadedTransactionIds)
          : Promise.resolve({ data: [] }),
        supabase
          .from('transactions_with_budget_status')
          .select('id, account_id, account_name, account_type, date, amount_cents, merchant_name, description, category_id, pending')
          .eq('household_id', household.id)
          .eq('pending', false)
          .eq('is_budget_excluded', false)
          .order('date', { ascending: false })
          .limit(2000),
        supabase
          .from('pass_through_payment_links')
          .select('primary_transaction_id')
          .eq('household_id', household.id),
        supabase
          .from('plaid_items')
          .select('plaid_item_id, plaid_environment, institution_name')
          .eq('household_id', household.id),
      ])
    : [{ data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }, { data: [] }];
  const paymentLinks = (paymentLinkRows ?? []) as Array<{
    id: string;
    checking_transaction_id: string;
    credit_transaction_id: string;
  }>;
  const transferLinks = (transferLinkRows ?? []) as Array<{
    id: string;
    source_transaction_id: string;
    destination_transaction_id: string;
  }>;
  const passThroughLinks = (passThroughLinkRows ?? []) as Array<{
    id: string;
    primary_transaction_id: string;
    funding_transaction_id: string;
  }>;
  const linkedTransactionIds = Array.from(
    new Set([
      ...paymentLinks.flatMap((link) => [link.checking_transaction_id, link.credit_transaction_id]),
      ...transferLinks.flatMap((link) => [
        link.source_transaction_id,
        link.destination_transaction_id,
      ]),
      ...passThroughLinks.flatMap((link) => [
        link.primary_transaction_id,
        link.funding_transaction_id,
      ]),
    ])
  );
  const { data: linkedTransactionRows } =
    household && linkedTransactionIds.length > 0
      ? await supabase
          .from('transactions')
          .select('id, date, amount_cents, description, merchant_name, accounts(name)')
          .eq('household_id', household.id)
          .in('id', linkedTransactionIds)
      : { data: [] };
  const linkedTransactionById = new Map(
    ((linkedTransactionRows ?? []) as unknown as Array<{
      id: string;
      date: string;
      amount_cents: number;
      description: string;
      merchant_name: string | null;
      accounts: { name: string } | null;
    }>).map((transaction) => [transaction.id, transaction])
  );
  const paymentLinkByTransactionId = new Map<string, CreditCardPaymentLinkSummary>();
  const transferLinkByTransactionId = new Map<string, CreditCardPaymentLinkSummary>();
  const passThroughLinkByTransactionId = new Map<string, PassThroughLinkSummary>();
  const budgetExclusionByTransactionId = new Map(
    ((budgetExclusionRows ?? []) as TransactionBudgetExclusion[]).map((exclusion) => [
      exclusion.transaction_id,
      exclusion,
    ])
  );
  paymentLinks.forEach((link) => {
    const checkingTransaction = linkedTransactionById.get(link.checking_transaction_id);
    const creditTransaction = linkedTransactionById.get(link.credit_transaction_id);
    if (!checkingTransaction || !creditTransaction) {
      return;
    }

    paymentLinkByTransactionId.set(link.checking_transaction_id, {
      id: link.id,
      counterpart: {
        ...creditTransaction,
        account_name: creditTransaction.accounts?.name ?? 'Unknown account',
      },
    });
    paymentLinkByTransactionId.set(link.credit_transaction_id, {
      id: link.id,
      counterpart: {
        ...checkingTransaction,
        account_name: checkingTransaction.accounts?.name ?? 'Unknown account',
      },
    });
  });
  transferLinks.forEach((link) => {
    const sourceTransaction = linkedTransactionById.get(link.source_transaction_id);
    const destinationTransaction = linkedTransactionById.get(link.destination_transaction_id);
    if (!sourceTransaction || !destinationTransaction) {
      return;
    }

    transferLinkByTransactionId.set(link.source_transaction_id, {
      id: link.id,
      counterpart: {
        ...destinationTransaction,
        account_name: destinationTransaction.accounts?.name ?? 'Unknown account',
      },
    });
    transferLinkByTransactionId.set(link.destination_transaction_id, {
      id: link.id,
      counterpart: {
        ...sourceTransaction,
        account_name: sourceTransaction.accounts?.name ?? 'Unknown account',
      },
    });
  });
  passThroughLinks.forEach((link) => {
    const primaryTransaction = linkedTransactionById.get(link.primary_transaction_id);
    const fundingTransaction = linkedTransactionById.get(link.funding_transaction_id);
    if (!primaryTransaction || !fundingTransaction) {
      return;
    }

    passThroughLinkByTransactionId.set(link.primary_transaction_id, {
      id: link.id,
      role: 'primary',
      counterpart: {
        ...fundingTransaction,
        account_name: fundingTransaction.accounts?.name ?? 'Unknown account',
      },
    });
    passThroughLinkByTransactionId.set(link.funding_transaction_id, {
      id: link.id,
      role: 'funding',
      counterpart: {
        ...primaryTransaction,
        account_name: primaryTransaction.accounts?.name ?? 'Unknown account',
      },
    });
  });

  const institutionNameByItemKey = new Map<string, string | null>(
    ((plaidItemRows ?? []) as Array<{
      plaid_item_id: string;
      plaid_environment: string | null;
      institution_name: string | null;
    }>).map((item) => [
      `${item.plaid_environment ?? 'unknown'}:${item.plaid_item_id}`,
      item.institution_name,
    ])
  );
  const accountLinkMetadataById = new Map<
    string,
    { official_name: string | null; institution_name: string | null }
  >(
    ((accountRows ?? []) as Array<{
      id: string;
      official_name: string | null;
      plaid_item_id: string | null;
      plaid_environment: string | null;
    }>).map((account) => [
      account.id,
      {
        official_name: account.official_name,
        institution_name: account.plaid_item_id
          ? institutionNameByItemKey.get(
              `${account.plaid_environment ?? 'unknown'}:${account.plaid_item_id}`
            ) ?? null
          : null,
      },
    ])
  );
  const categoryNameById = new Map(categories.map((category) => [category.id, category.name]));
  const alreadyLinkedPassThroughPrimaryIds = new Set(
    ((allPassThroughPrimaryRows ?? []) as Array<{ primary_transaction_id: string }>).map(
      (row) => row.primary_transaction_id
    )
  );
  const potentialLinks = findPotentialTransactionLinks(
    (
      (recentUnexcludedRows ?? []) as Array<{
        id: string;
        account_id: string;
        account_name: string | null;
        account_type: string | null;
        date: string;
        amount_cents: number;
        merchant_name: string | null;
        description: string;
        category_id: string | null;
        pending: boolean;
      }>
    )
      .filter((row) => !alreadyLinkedPassThroughPrimaryIds.has(row.id))
      .map((row) => {
        const accountMetadata = accountLinkMetadataById.get(row.account_id);
        return {
          id: row.id,
          account_id: row.account_id,
          account_name: row.account_name ?? 'Unknown account',
          account_type: row.account_type ?? '',
          account_official_name: accountMetadata?.official_name ?? null,
          account_institution_name: accountMetadata?.institution_name ?? null,
          date: row.date,
          amount_cents: row.amount_cents,
          merchant_name: row.merchant_name,
          description: row.description,
          category_id: row.category_id,
          category_name: row.category_id ? categoryNameById.get(row.category_id) ?? null : null,
          pending: row.pending,
        };
      })
  );
  const passThroughMatchByTransactionId = new Map<string, PotentialLinkTransaction>();
  potentialLinks.forEach((pair) => {
    if (pair.kind !== 'pass_through_payment') {
      return;
    }
    passThroughMatchByTransactionId.set(pair.primary.id, pair.secondary);
    passThroughMatchByTransactionId.set(pair.secondary.id, pair.primary);
  });

  const transactionsWithPaymentMetadata = transactions.map((transaction) => ({
    ...transaction,
    budget_group: budgetGroupById.get(budgetGroupIdByTransactionId.get(transaction.id) ?? '') ?? null,
    credit_card_payment_link: paymentLinkByTransactionId.get(transaction.id) ?? null,
    internal_transfer_link: transferLinkByTransactionId.get(transaction.id) ?? null,
    pass_through_link: passThroughLinkByTransactionId.get(transaction.id) ?? null,
    pass_through_match: passThroughMatchByTransactionId.get(transaction.id) ?? null,
    budget_exclusion: budgetExclusionByTransactionId.get(transaction.id) ?? null,
    fun_money_allocations: funMoneyAllocationsByTransactionId.get(transaction.id) ?? [],
  }));
  const uncategorizedTransactionsWithoutPayments = uncategorizedTransactions
    .map((transaction) => ({
      ...transaction,
      budget_group: budgetGroupById.get(budgetGroupIdByTransactionId.get(transaction.id) ?? '') ?? null,
      credit_card_payment_link: paymentLinkByTransactionId.get(transaction.id) ?? null,
      internal_transfer_link: transferLinkByTransactionId.get(transaction.id) ?? null,
      pass_through_link: passThroughLinkByTransactionId.get(transaction.id) ?? null,
      pass_through_match: passThroughMatchByTransactionId.get(transaction.id) ?? null,
      budget_exclusion: budgetExclusionByTransactionId.get(transaction.id) ?? null,
      fun_money_allocations: funMoneyAllocationsByTransactionId.get(transaction.id) ?? [],
    }))
    .filter(
      (transaction) =>
        !paymentLinkByTransactionId.has(transaction.id) &&
        !transferLinkByTransactionId.has(transaction.id) &&
        passThroughLinkByTransactionId.get(transaction.id)?.role !== 'funding' &&
        !budgetExclusionByTransactionId.has(transaction.id)
    );

  const amazonMatchByTransactionId = new Map<string, AmazonTransactionMatch>();
  const amazonCandidates = Array.from(new Map([
    ...uncategorizedTransactionsWithoutPayments,
    ...transactionsWithPaymentMetadata.filter((transaction) => /amazon|amzn|whole foods/i.test(transaction.merchant_name ?? transaction.description)),
  ].map((transaction) => [transaction.id, transaction])).values());
  if (household && amazonCandidates.length > 0) {
    const dates = amazonCandidates.map((transaction) => transaction.date).sort();
    const amountCandidates = Array.from(
      new Set(
        amazonCandidates.flatMap((transaction) =>
          getAmazonMatchAmountCandidates(transaction.amount_cents)
        )
      )
    );
    const startDate = addDays(dates[0], -5);
    const endDate = addDays(dates[dates.length - 1], 5);
    const { data: amazonPaymentRows } =
      amountCandidates.length > 0
        ? await supabase
            .from('amazon_payment_transactions')
            .select('*')
            .eq('household_id', household.id)
            .in('amount_cents', amountCandidates)
            .gte('transaction_date', startDate)
            .lte('transaction_date', endDate)
        : { data: [] };
    const amazonPayments = (amazonPaymentRows ?? []) as AmazonPaymentTransaction[];
    const orderIds = Array.from(new Set(amazonPayments.map((payment) => payment.order_id)));
    const [{ data: amazonOrderRows }, { data: amazonItemRows }] =
      orderIds.length > 0
        ? await Promise.all([
            supabase.from('amazon_orders').select('*').eq('household_id', household.id).in('order_id', orderIds),
            supabase
              .from('amazon_order_items')
              .select('*')
              .eq('household_id', household.id)
              .in('order_id', orderIds)
              .order('sort_order', { ascending: true }),
          ])
        : [{ data: [] }, { data: [] }];
    const orderById = new Map(((amazonOrderRows ?? []) as AmazonOrder[]).map((order) => [order.order_id, order]));
    const itemsByOrderId = new Map<string, AmazonOrderItem[]>();
    ((amazonItemRows ?? []) as AmazonOrderItem[]).forEach((item) => {
      itemsByOrderId.set(item.order_id, [...(itemsByOrderId.get(item.order_id) ?? []), item]);
    });

    const paymentIdByTransactionId = matchAmazonPaymentsToTransactions(
      amazonCandidates.map((transaction) => ({
        id: transaction.id,
        date: transaction.date,
        amountCents: transaction.amount_cents,
      })),
      amazonPayments.map((payment) => ({
        id: payment.id,
        transactionDate: payment.transaction_date,
        amountCents: payment.amount_cents,
        isRefund: payment.is_refund,
        plaidTransactionId: payment.plaid_transaction_id,
      }))
    );
    const paymentById = new Map(amazonPayments.map((payment) => [payment.id, payment]));

    amazonCandidates.forEach((transaction) => {
      const match = paymentById.get(paymentIdByTransactionId.get(transaction.id) ?? '');
      if (match) {
        amazonMatchByTransactionId.set(transaction.id, createAmazonMatch(match, orderById, itemsByOrderId));
      }
    });
  }

  const suggestionTargets = Array.from(
    new Map(
      [
        ...uncategorizedTransactionsWithoutPayments,
        ...transactionsWithPaymentMetadata.filter(
          (transaction) =>
            !transaction.category_id &&
            transaction.transaction_split_count === 0 &&
            !transaction.credit_card_payment_link &&
            !transaction.internal_transfer_link &&
            transaction.pass_through_link?.role !== 'funding' &&
            !transaction.budget_exclusion
        ),
      ].map((transaction) => [transaction.id, transaction])
    ).values()
  );
  const { data: historicalCategorizedRows } =
    household && suggestionTargets.length > 0
      ? await supabase
          .from('transactions')
          .select('merchant_name, description, amount_cents, category_id')
          .eq('household_id', household.id)
          .not('category_id', 'is', null)
          .order('date', { ascending: false })
          .limit(5000)
      : { data: [] };
  const suggestionByTransactionId: Map<string, CategorySuggestionSummary> =
    suggestionTargets.length > 0
      ? buildCategorySuggestions(
          suggestionTargets,
          (historicalCategorizedRows ?? []) as HistoricalCategorizedTransaction[],
          new Set(categories.map((category) => category.id))
        )
      : new Map();

  const uncategorizedTransactionsWithAmazonMatches = uncategorizedTransactionsWithoutPayments.map((transaction) => ({
    ...transaction,
    amazon_match: amazonMatchByTransactionId.get(transaction.id) ?? null,
    category_suggestion: suggestionByTransactionId.get(transaction.id) ?? null,
  }));

  return (
    <Container maxWidth="lg">
      <Box sx={{ my: 4 }}>
        <Stack direction={{ xs: 'column', sm: 'row' }} justifyContent="space-between" spacing={2} sx={{ mb: 3 }}>
          <Box>
            <Typography variant="h4" component="h1" gutterBottom>
              Transactions
            </Typography>
            <Typography variant="body1" color="text.secondary">
              Review uncategorized spend before it rolls into budget views.
            </Typography>
          </Box>
          {household ? (
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} alignItems={{ xs: 'stretch', sm: 'flex-start' }} flexWrap="wrap" useFlexGap>
              <ManualTransactionDialog accounts={accountOptions} categories={categories} />
              <PotentialLinksButton pairs={potentialLinks} />
              <CategorizationModeButton
                transactions={uncategorizedTransactionsWithAmazonMatches}
                categories={categories}
                tags={tags}
                budgetGroups={budgetGroups}
              />
            </Stack>
          ) : null}
        </Stack>

        <Paper sx={{ p: 0, overflow: 'hidden' }}>
          <Box sx={{ p: 3 }}>
            <Typography variant="h6">Latest transactions</Typography>
            <Typography variant="body2" color="text.secondary">
              Showing {resultStart}–{resultEnd} of {totalTransactionCount} transactions.
            </Typography>
            <Box sx={{ mt: 2 }}><TransactionFilters
              values={{ q: searchText, from: fromDate, to: toDate, accountId: selectedAccountId, categoryId: selectedCategoryId, incomeSourceId: selectedIncomeSourceId, sort: sortColumn, dir: sortDirection }}
              accounts={accountOptions} categories={categories} incomeSources={incomeSources}
            /></Box>
          </Box>
          <Divider />
          {transactions.length > 0 ? (
            <>
              <TransactionsTable
                transactions={transactionsWithPaymentMetadata.map((transaction) => ({
                  ...transaction,
                  amazon_match: amazonMatchByTransactionId.get(transaction.id) ?? null,
                  category_suggestion: suggestionByTransactionId.get(transaction.id) ?? null,
                }))}
                categories={categories}
                tags={tags}
                accounts={accountOptions}
                budgetGroups={budgetGroups}
                incomeSources={incomeSources}
              />
              <Stack direction="row" spacing={1} justifyContent="space-between" alignItems="center" sx={{ p: 2 }}>
                <Button
                  component={Link}
                  href={buildTransactionsHref(searchParams, { page: Math.max(1, selectedPage - 1) })}
                  variant="outlined"
                  disabled={selectedPage <= 1}
                >
                  Previous
                </Button>
                <Typography variant="body2" color="text.secondary">
                  Page {selectedPage} of {totalPages}
                </Typography>
                <Button
                  component={Link}
                  href={buildTransactionsHref(searchParams, { page: Math.min(totalPages, selectedPage + 1) })}
                  variant="outlined"
                  disabled={selectedPage >= totalPages}
                >
                  Next
                </Button>
              </Stack>
            </>
          ) : (
            <Box sx={{ p: 3 }}>
              <Typography color="text.secondary">
                {searchText || fromDate || toDate || selectedAccountId || selectedCategoryId ? 'No transactions match these filters.' : 'No transactions yet. Add a transaction or connect an account to get started.'}
              </Typography>
              <Button component={Link} href={searchText || fromDate || toDate || selectedAccountId || selectedCategoryId ? '/transactions' : '/accounts'} sx={{ mt: 1 }}>
                {searchText || fromDate || toDate || selectedAccountId || selectedCategoryId ? 'Clear filters' : 'Manage accounts'}
              </Button>
            </Box>
          )}
        </Paper>
      </Box>
    </Container>
  );
}
