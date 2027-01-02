import { getPlanningBehavior } from './budgetPlanning';
import { resolveCategoryLayout } from './categoryLayouts';
import { getIncomeSourceMatchKeys } from './incomeSourceSuggestions';
import type { Category, CategoryLayoutPeriod } from '@/types/database';

export interface PastDeposit {
  id: string;
  account_id: string;
  category_id: string | null;
  has_splits: boolean;
  date: string;
  amount_cents: number;
  merchant_name: string | null;
  description: string;
}

export interface ReviewDepositGroup {
  key: string;
  label: string;
  deposits: (PastDeposit & { sourceId: string | null })[];
  totalCents: number;
  latestDate: string;
  suggestedSourceId: string | null;
}

export interface IncomeSourceTotal {
  sourceId: string;
  count: number;
  totalCents: number;
}

export function getRecordedBankMonths(
  transactions: { date: string; account_id: string; pending: boolean }[],
  depositoryAccountIds: ReadonlySet<string>,
  year: number
): number[] {
  const months = new Set<number>();
  for (const transaction of transactions) {
    if (transaction.pending || !depositoryAccountIds.has(transaction.account_id)) continue;
    const match = /^(\d{4})-(\d{2})-\d{2}$/.exec(transaction.date);
    if (!match || Number(match[1]) !== year) continue;
    const month = Number(match[2]);
    if (month >= 1 && month <= 12) months.add(month);
  }
  return [...months].sort((a, b) => a - b);
}

export function getIncomeCategoryIdsByMonth(
  categories: Category[], layouts: CategoryLayoutPeriod[], year: number
): Set<string>[] {
  const incomeGroups = new Set(categories.filter((category) =>
    category.is_group && getPlanningBehavior(category) === 'income').map((category) => category.id));
  return Array.from({ length: 12 }, (_, index) => new Set(
    resolveCategoryLayout(categories, layouts, year, index + 1)
      .filter((layout) => !layout.category.is_group && layout.parentCategoryId !== null &&
        incomeGroups.has(layout.parentCategoryId))
      .map((layout) => layout.category.id)));
}

export interface DepositSplit {
  transaction_id: string;
  category_id: string | null;
  amount_cents: number;
}

/**
 * Keeps uncategorized and income-category amounts, so refunds filed under spending are not counted.
 * Split deposits contribute only their qualifying lines.
 */
export function filterIncomeDeposits(
  deposits: PastDeposit[], incomeByMonth: Set<string>[], depositoryAccountIds: Set<string>,
  splits: DepositSplit[] = []
): PastDeposit[] {
  return deposits.flatMap((deposit) => {
    if (!depositoryAccountIds.has(deposit.account_id)) return [];
    const income = incomeByMonth[Number(deposit.date.slice(5, 7)) - 1];
    const qualifies = (categoryId: string | null) => categoryId === null || Boolean(income?.has(categoryId));
    if (!deposit.has_splits) return qualifies(deposit.category_id) ? [deposit] : [];
    const amount = splits
      .filter((split) => split.transaction_id === deposit.id && qualifies(split.category_id))
      .reduce((sum, split) => sum + split.amount_cents, 0);
    return amount < 0 ? [{ ...deposit, amount_cents: amount }] : [];
  });
}

export function summarizePastIncome(
  deposits: PastDeposit[], sourceByTransaction: Map<string, string>, needsCategory: boolean,
  dismissedIds: ReadonlySet<string> = new Set()
) {
  const totals = new Map<string, IncomeSourceTotal>();
  const groups = new Map<string, ReviewDepositGroup>();
  const learned = new Map<string, Set<string>>();
  for (const deposit of deposits) {
    const key = getIncomeSourceMatchKeys(deposit.merchant_name, deposit.description)[0] ?? `id:${deposit.id}`;
    const amount = -deposit.amount_cents;
    const sourceId = sourceByTransaction.get(deposit.id) ?? null;
    if (sourceId) {
      const total = totals.get(sourceId) ?? { sourceId, count: 0, totalCents: 0 };
      totals.set(sourceId, { sourceId, count: total.count + 1, totalCents: total.totalCents + amount });
      learned.set(key, (learned.get(key) ?? new Set()).add(sourceId));
      if (!needsCategory || deposit.category_id || deposit.has_splits) continue;
    }
    if (dismissedIds.has(deposit.id)) continue;
    const group = groups.get(key) ?? {
      key, label: deposit.merchant_name || deposit.description, deposits: [], totalCents: 0,
      latestDate: deposit.date, suggestedSourceId: null,
    };
    group.deposits.push({ ...deposit, sourceId });
    group.totalCents += amount;
    if (deposit.date > group.latestDate) group.latestDate = deposit.date;
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const sourceIds = learned.get(group.key);
    if (sourceIds?.size === 1) group.suggestedSourceId = [...sourceIds][0];
  }
  return {
    totals: [...totals.values()].sort((first, second) => second.totalCents - first.totalCents),
    review: [...groups.values()].sort((first, second) => second.totalCents - first.totalCents),
  };
}
