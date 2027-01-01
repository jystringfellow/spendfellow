import { getAccountBalanceCategory } from '@/lib/accountBalanceCategories';
import { resolveCategoryLayout } from '@/lib/categoryLayouts';
import { resolveCategoryBudgetAmount } from '@/lib/constantPeriods';
import type { Account, Category, CategoryBudgetPeriod, CategoryLayoutPeriod } from '@/types/database';

export type PlanningBehavior = 'recurring' | 'savings' | 'tracking' | 'income';

export function getPlanningBehavior(group: Pick<Category, 'planning_behavior' | 'group_key' | 'is_income' | 'name'>): PlanningBehavior {
  if (group.planning_behavior) return group.planning_behavior;
  const key = group.group_key?.toLowerCase();
  const name = group.name.toLowerCase();
  if (group.is_income || key === 'income' || name.includes('income')) return 'income';
  if (key === 'savings' || name.includes('savings')) return 'savings';
  if (key === 'bigwants' || (name.includes('big') && name.includes('want'))) return 'tracking';
  return 'recurring';
}

export function getGroupBudgetCents(
  groupId: string,
  categories: Category[],
  layouts: CategoryLayoutPeriod[],
  periods: CategoryBudgetPeriod[],
  year: number,
  month: number
): number {
  const resolved = resolveCategoryLayout(categories, layouts, year, month);
  if (!resolved.some((layout) => layout.category.id === groupId && layout.isVisible)) return 0;
  return resolved
    .filter((layout) => layout.isVisible && !layout.category.is_group && layout.parentCategoryId === groupId)
    .reduce((sum, { category }) => sum + resolveCategoryBudgetAmount(
      category.id, category.default_monthly_budget_cents, periods, year, month
    ).amount_cents, 0);
}

export function getAnnualGroupBudgetCents(
  groupId: string,
  categories: Category[],
  layouts: CategoryLayoutPeriod[],
  periods: CategoryBudgetPeriod[],
  year: number
): number {
  return Array.from({ length: 12 }, (_, index) =>
    getGroupBudgetCents(groupId, categories, layouts, periods, year, index + 1)
  ).reduce((sum, amount) => sum + amount, 0);
}

export function getReservePlanning(accounts: Account[], monthlyBudgetCents: number, months: number) {
  const included = accounts.filter((account) =>
    account.is_active && ['checking', 'savings', 'ccDebt'].includes(getAccountBalanceCategory(account) ?? '')
  );
  const complete = included.length > 0 && included.every((account) => account.current_balance_cents !== null);
  const sum = (category: 'checking' | 'savings' | 'ccDebt') => included
    .filter((account) => getAccountBalanceCategory(account) === category)
    .reduce((total, account) => {
      const balance = account.current_balance_cents ?? 0;
      return total + (category === 'ccDebt' ? Math.abs(balance) : balance);
    }, 0);
  const checkingCents = sum('checking');
  const savingsCents = sum('savings');
  const debtCents = sum('ccDebt');
  const reserveCents = monthlyBudgetCents * months;
  const liquidCents = checkingCents + savingsCents - debtCents;
  return {
    included,
    complete,
    checkingCents,
    savingsCents,
    debtCents,
    reserveCents,
    liquidCents,
    capacityCents: Math.max(0, liquidCents - reserveCents),
    shortfallCents: Math.max(0, reserveCents - liquidCents),
  };
}
