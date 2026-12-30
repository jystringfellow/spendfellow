import { getAccountBalanceCategory } from '@/lib/accountBalanceCategories';
import type { Account, AccountBalanceSnapshot, BudgetActualLine, MonthlySpending } from '@/types/database';

export type BudgetSectionRole = 'expense' | 'income' | 'savings';

export interface BalanceSummary {
  key: 'checking' | 'savings' | 'ccDebt' | 'investments';
  label: string;
  balanceCents: number;
}

export interface YearBalanceRow {
  label: string;
  values: number[];
}

export interface YearMonth {
  year: number;
  month: number;
}

const MONTH_COUNT = 12;

export function aggregateMonthlySpendingByCategory(
  rows: Array<Pick<MonthlySpending, 'category_id' | 'month' | 'total_cents'>>
): Map<string, number> {
  const spendingByCategoryMonth = new Map<string, number>();

  rows.forEach((row) => {
    const key = `${row.category_id}:${row.month}`;
    spendingByCategoryMonth.set(
      key,
      (spendingByCategoryMonth.get(key) ?? 0) + Number(row.total_cents ?? 0)
    );
  });

  return spendingByCategoryMonth;
}

export function getDisplayActualCents(cents: number, role: BudgetSectionRole = 'expense'): number {
  return role === 'expense' ? cents : Math.abs(cents);
}

export function getCategoryLinesActualCents(
  lines: Array<Pick<BudgetActualLine, 'amount_cents'>>,
  role: BudgetSectionRole = 'expense'
): number {
  const rawTotalCents = lines.reduce((total, line) => total + line.amount_cents, 0);
  return getDisplayActualCents(rawTotalCents, role);
}

export function getMonthStartDate(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, '0')}-01`;
}

function getBalanceSnapshotDistance(snapshot: AccountBalanceSnapshot, targetTime: number): number {
  return Math.abs(new Date(snapshot.recorded_at).getTime() - targetTime);
}

function getClosestBalanceSnapshots(
  snapshots: AccountBalanceSnapshot[],
  targetDate: string
): Map<string, AccountBalanceSnapshot> {
  const targetTime = new Date(`${targetDate}T00:00:00.000Z`).getTime();
  const closestByAccountId = new Map<string, AccountBalanceSnapshot>();

  snapshots.forEach((snapshot) => {
    const current = closestByAccountId.get(snapshot.account_id);
    if (!current || getBalanceSnapshotDistance(snapshot, targetTime) < getBalanceSnapshotDistance(current, targetTime)) {
      closestByAccountId.set(snapshot.account_id, snapshot);
    }
  });

  return closestByAccountId;
}

export function getMonthBalanceSnapshots(
  snapshots: AccountBalanceSnapshot[],
  year: number,
  month: number
): Map<string, AccountBalanceSnapshot> {
  const monthPrefix = `${year}-${String(month).padStart(2, '0')}-`;
  return getClosestBalanceSnapshots(
    snapshots.filter((snapshot) => snapshot.recorded_at.startsWith(monthPrefix)),
    getMonthStartDate(year, month)
  );
}

function getCurrentYearMonth(): YearMonth {
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
  };
}

function getAccountMonthBalanceCents(
  account: Account,
  snapshotByAccountId: Map<string, AccountBalanceSnapshot>,
  allowCurrentBalanceFallback: boolean
): number {
  const snapshot = snapshotByAccountId.get(account.id);
  if (snapshot) {
    return snapshot.current_balance_cents ?? 0;
  }

  return allowCurrentBalanceFallback ? (account.current_balance_cents ?? 0) : 0;
}

function sumAccountBalancesForMonth(
  accounts: Account[],
  snapshotByAccountId: Map<string, AccountBalanceSnapshot>,
  category: BalanceSummary['key'],
  allowCurrentBalanceFallback: boolean,
  sign: 'asset' | 'debt' = 'asset'
): number {
  const total = accounts
    .filter((account) => account.is_active && getAccountBalanceCategory(account) === category)
    .reduce(
      (sum, account) =>
        sum + Math.abs(getAccountMonthBalanceCents(account, snapshotByAccountId, allowCurrentBalanceFallback)),
      0
    );

  return sign === 'debt' ? -total : total;
}

export function getMonthlyBalanceSummaries(
  accounts: Account[],
  snapshots: AccountBalanceSnapshot[],
  year: number,
  month: number,
  currentYearMonth: YearMonth = getCurrentYearMonth()
): BalanceSummary[] {
  const snapshotByAccountId = getMonthBalanceSnapshots(snapshots, year, month);
  const allowCurrentBalanceFallback =
    year === currentYearMonth.year && month === currentYearMonth.month;

  return [
    {
      key: 'checking',
      label: 'Checking',
      balanceCents: sumAccountBalancesForMonth(
        accounts,
        snapshotByAccountId,
        'checking',
        allowCurrentBalanceFallback
      ),
    },
    {
      key: 'savings',
      label: 'Savings',
      balanceCents: sumAccountBalancesForMonth(
        accounts,
        snapshotByAccountId,
        'savings',
        allowCurrentBalanceFallback
      ),
    },
    {
      key: 'ccDebt',
      label: 'CC Debt',
      balanceCents: sumAccountBalancesForMonth(
        accounts,
        snapshotByAccountId,
        'ccDebt',
        allowCurrentBalanceFallback,
        'debt'
      ),
    },
    {
      key: 'investments',
      label: 'Investments',
      balanceCents: sumAccountBalancesForMonth(
        accounts,
        snapshotByAccountId,
        'investments',
        allowCurrentBalanceFallback
      ),
    },
  ];
}

export function getYearBalanceRows(
  accounts: Account[],
  snapshots: AccountBalanceSnapshot[],
  year: number,
  currentYearMonth: YearMonth = getCurrentYearMonth()
): YearBalanceRow[] {
  const monthlyValues = Array.from({ length: MONTH_COUNT }, (_value, monthIndex) => {
    const summaries = getMonthlyBalanceSummaries(
      accounts,
      snapshots,
      year,
      monthIndex + 1,
      currentYearMonth
    );
    const getBalance = (key: BalanceSummary['key']) =>
      summaries.find((summary) => summary.key === key)?.balanceCents ?? 0;

    const cash = getBalance('checking') + getBalance('savings');
    const ccDebt = getBalance('ccDebt');
    const liquid = cash + ccDebt;
    const investments = getBalance('investments');

    return { cash, ccDebt, liquid, investments, overall: liquid + investments };
  });

  return [
    { label: 'Cash Balance', values: monthlyValues.map((value) => value.cash) },
    { label: 'CC Debt', values: monthlyValues.map((value) => value.ccDebt) },
    { label: 'Liquid', values: monthlyValues.map((value) => value.liquid) },
    { label: 'Investment Balance', values: monthlyValues.map((value) => value.investments) },
    { label: 'Overall Balance', values: monthlyValues.map((value) => value.overall) },
  ];
}
