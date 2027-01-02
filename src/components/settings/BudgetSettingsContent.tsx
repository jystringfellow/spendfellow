import {
  Alert,
  Box,
  Button,
  Chip,
  Container,
  MenuItem,
  Paper,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from '@mui/material';
import { redirect } from 'next/navigation';
import Link from '@/components/common/Link';
import { formatCurrency } from '@/lib/money';
import { resolveCategoryLayout } from '@/lib/categoryLayouts';
import { getAnnualGroupBudgetCents, getPlanningBehavior, getReservePlanning } from '@/lib/budgetPlanning';
import { getIncomePlanForMonth, hasScenarioIncome, scenarioIncomeCents, type IncomeScenario } from '@/lib/incomePlanning';
import {
  clampMonth,
  getAnnualFrequency,
  isRecurringValueEnded,
  monthOptions,
  resolveCategoryBudgetAmount,
} from '@/lib/constantPeriods';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import { loadAllRows } from '@/lib/loadAllRows';
import { loadRecurringHistory, type RecurringHistoryEntry } from '@/lib/recurringHistory';
import { formatCoverage } from '@/lib/recurringCharges';
import { hasSupabaseEnv } from '@/lib/supabaseEnv';
import { getCurrentHousehold } from '@/lib/households';
import { formatFormulaDescription, resolveRecurringValues } from '@/lib/recurringValues';
import {
  ACCOUNT_BALANCE_CATEGORY_OPTIONS,
  getAccountBalanceCategory,
  getAccountBalanceCategoryLabel,
  type AccountBalanceCategory,
} from '@/lib/accountBalanceCategories';
import type { ResolvedRecurringValue } from '@/lib/recurringValues';
import type {
  Category,
  CategoryBudgetPeriod,
  RecurringValue,
  RecurringValueDependency,
  RecurringValuePeriod,
  Tag,
  Account,
  CategoryLayoutPeriod,
} from '@/types/database';
import {
  CategoryDialogButton,
  FormulaDialogButton,
  GroupTargetDialogButton,
  RecurringValueDialogButton,
  TagDialogButton,
} from '@/components/settings/SettingsDialogs';
import {
  createCategory,
  createRecurringFormula,
  createRecurringValue,
  createTag,
  deleteCategory,
  deleteRecurringValue,
  deleteTag,
  seedWorkbookConstants,
  setRecurringValueEnded,
  updateCategoryGroupTarget,
  updateCategorySettings,
  updateReserveSettings,
  updateFixedRecurringValue,
  updateRecurringFormula,
  updateTag,
} from '@/app/constants/actions';
import type { ReactNode } from 'react';
import ReserveOverview from '@/components/settings/ReserveOverview';
import PastIncomeCard from '@/components/settings/PastIncomeCard';

interface RecurringValueRow extends ResolvedRecurringValue {
  categoryName: string;
  groupName: string;
}

interface ConstantsPageProps {
  searchParams?: {
    year?: string;
    month?: string;
    scenario?: string;
  };
  embedded?: boolean;
  section?: 'budget' | 'recurring' | 'tags';
  trailingContent?: ReactNode;
}

function getMonthLabel(month: number | null): string {
  if (!month) {
    return 'Base';
  }

  return monthOptions.find((option) => option.value === month)?.label ?? 'Base';
}

function getGroupTotalCents(
  group: Category,
  categories: Category[],
  periods: CategoryBudgetPeriod[],
  year: number,
  month: number
): number {
  return categories
    .filter((category) => category.parent_category_id === group.id)
    .reduce((total, category) => {
      const amount = resolveCategoryBudgetAmount(
        category.id,
        category.default_monthly_budget_cents,
        periods,
        year,
        month
      );
      return total + amount.amount_cents;
    }, 0);
}

function getTotalBudgetCents(
  groups: Category[],
  categories: Category[],
  periods: CategoryBudgetPeriod[],
  year: number,
  month: number
): number {
  return groups.reduce((total, group) => total + getGroupTotalCents(group, categories, periods, year, month), 0);
}

function isIncomeGroup(group: Category): boolean {
  return getPlanningBehavior(group) === 'income';
}

function isBudgetGroup(group: Category): boolean {
  return !isIncomeGroup(group);
}

function buildRecurringRows(
  recurringValues: RecurringValue[],
  dependencies: RecurringValueDependency[],
  periods: RecurringValuePeriod[],
  year: number,
  month: number,
  categories: Category[]
): RecurringValueRow[] {
  const categoryById = new Map(categories.map((category) => [category.id, category]));
  const resolvedRecurringValues = resolveRecurringValues(recurringValues, dependencies, periods, year, month);

  return resolvedRecurringValues.map((value) => {
    const category = value.category_id ? categoryById.get(value.category_id) : undefined;
    const group = category?.parent_category_id ? categoryById.get(category.parent_category_id) : undefined;

    return {
      ...value,
      categoryName: category?.name ?? '',
      groupName: group?.name ?? '',
    };
  });
}

function getBalanceCategoryTotalCents(accounts: Account[], category: AccountBalanceCategory): number {
  return accounts
    .filter((account) => getAccountBalanceCategory(account) === category)
    .reduce((total, account) => {
      const amount = Math.abs(account.current_balance_cents ?? 0);
      return total + (category === 'ccDebt' ? -amount : amount);
    }, 0);
}

export async function BudgetSettingsContent({ searchParams, embedded = false, trailingContent, section }: ConstantsPageProps) {
  const now = new Date();
  const selectedYear = Number(searchParams?.year) || now.getFullYear();
  const selectedMonth = clampMonth(Number(searchParams?.month) || now.getMonth() + 1);
  const scenario: IncomeScenario = searchParams?.scenario === 'baseline' || searchParams?.scenario === 'projected'
    ? searchParams.scenario : 'regular';

  if (!hasSupabaseEnv()) {
    const content = (
      <Box sx={{ my: embedded ? 0 : 4 }}>
        <Alert severity="warning">
          Supabase is not configured. Add the Supabase environment variables before loading database-backed
          constants.
        </Alert>
      </Box>
    );

    return embedded ? content : (
      <Container maxWidth="lg">
        {content}
      </Container>
    );
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect('/login');
  }

  const household = await getCurrentHousehold(supabase);

  const [
    { data: categoryData, error: categoriesError },
    { data: categoryLayoutData, error: categoryLayoutsError },
    { data: recurringData, error: recurringError },
    { data: dependencyData, error: dependenciesError },
    { data: categoryPeriodData, error: categoryPeriodsError },
    { data: recurringPeriodData, error: recurringPeriodsError },
    { data: tagData, error: tagsError },
    { data: accountData, error: accountsError },
  ] = household
    ? await Promise.all([
        supabase
          .from('categories')
          .select('*')
          .eq('household_id', household.id)
          .order('sort_order', { ascending: true }),
        supabase
          .from('category_layout_periods')
          .select('*')
          .eq('household_id', household.id),
        supabase
          .from('recurring_values')
          .select('*')
          .eq('household_id', household.id)
          .eq('is_active', true)
          .order('name', { ascending: true }),
        supabase.from('recurring_value_dependencies').select('*'),
        supabase
          .from('category_budget_periods')
          .select('*')
          .eq('household_id', household.id)
          .eq('year', selectedYear),
        loadAllRows<RecurringValuePeriod>((from, to) => supabase
          .from('recurring_value_periods')
          .select('*')
          .eq('household_id', household.id)
          .lte('year', selectedYear)
          .order('id')
          .range(from, to)).then((data) => ({ data, error: null as { message: string } | null })),
        supabase.from('tags').select('*').eq('household_id', household.id).order('name', { ascending: true }),
        supabase.from('accounts').select('*').eq('household_id', household.id).eq('is_active', true),
      ])
    : [
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
        { data: [], error: null },
      ];

  if (categoriesError) {
    throw new Error(categoriesError.message);
  }

  if (categoryLayoutsError) {
    throw new Error(categoryLayoutsError.message);
  }

  if (recurringError) {
    throw new Error(recurringError.message);
  }

  if (dependenciesError) {
    throw new Error(dependenciesError.message);
  }

  if (categoryPeriodsError) {
    throw new Error(categoryPeriodsError.message);
  }

  if (recurringPeriodsError) {
    throw new Error(recurringPeriodsError.message);
  }

  if (tagsError) {
    throw new Error(tagsError.message);
  }

  if (accountsError) {
    throw new Error(accountsError.message);
  }

  const categories = (categoryData ?? []) as Category[];
  const categoryLayouts = (categoryLayoutData ?? []) as CategoryLayoutPeriod[];
  const effectiveCategoryLayouts = resolveCategoryLayout(categories, categoryLayouts, selectedYear, selectedMonth).filter(
    (layout) => layout.isVisible
  );
  const effectiveCategories = effectiveCategoryLayouts
    .map((layout) => ({
      ...layout.category,
      parent_category_id: layout.parentCategoryId,
      sort_order: layout.sortOrder,
    }))
    .sort((first, second) => (first.sort_order ?? 0) - (second.sort_order ?? 0));
  const recurringValues = (recurringData ?? []) as RecurringValue[];
  const dependencies = (dependencyData ?? []) as RecurringValueDependency[];
  const categoryPeriods = (categoryPeriodData ?? []) as CategoryBudgetPeriod[];
  const recurringPeriods = (recurringPeriodData ?? []) as RecurringValuePeriod[];
  const recurringHistory = household ? await loadRecurringHistory(supabase, household.id) : new Map();
  const tags = (tagData ?? []) as Tag[];
  const accounts = (accountData ?? []) as Account[];
  const groups = effectiveCategories.filter((category) => category.is_group);
  const budgetGroups = groups.filter(isBudgetGroup);
  const transferGroups = groups.filter((group) => !isBudgetGroup(group));
  const childCategories = effectiveCategories.filter((category) => !category.is_group);
  const recurringGroups = budgetGroups.filter((group) => getPlanningBehavior(group) === 'recurring');
  const totalBudgetCents = getTotalBudgetCents(recurringGroups, effectiveCategories, categoryPeriods, selectedYear, selectedMonth);
  const annualBudgetCents = categories.filter((group) => group.is_group && getPlanningBehavior(group) === 'recurring').reduce((total, group) =>
    total + getAnnualGroupBudgetCents(group.id, categories, categoryLayouts, categoryPeriods, selectedYear), 0);
  const reserveGroupIds = household?.reserve_group_ids ?? [];
  const reserveGroups = recurringGroups.filter((group) => reserveGroupIds.includes(group.id));
  const reserveSettingsValid = reserveGroupIds.length > 0 && reserveGroups.length === reserveGroupIds.length;
  const reserveMonthlyCents = getTotalBudgetCents(reserveGroups, effectiveCategories, categoryPeriods, selectedYear, selectedMonth);
  const reserve = getReservePlanning(accounts, reserveMonthlyCents, household?.reserve_months ?? 12);
  const hiddenBalanceAccounts = accounts.filter((account) => getAccountBalanceCategory(account) === 'hidden');
  const visibleBalanceCategories = ACCOUNT_BALANCE_CATEGORY_OPTIONS.map((option) => ({
    ...option,
    totalCents: getBalanceCategoryTotalCents(accounts, option.value),
  }));
  const recurringRows = buildRecurringRows(
    recurringValues,
    dependencies,
    recurringPeriods,
    selectedYear,
    selectedMonth,
    effectiveCategories
  );
  const recurringInputRows = recurringRows.filter((value) => value.kind === 'fixed');
  const ordinaryRecurringRows = recurringInputRows.filter((value) => value.planning_role === 'none');
  const recurringFormulaRows = recurringRows.filter((value) => value.kind === 'formula');
  // Recurring commitments are part of their category budget, not an addition to it.
  const committedByCategory = ordinaryRecurringRows.reduce((totals, value) => {
    if (value.category_id && value.calculated_amount_cents > 0) {
      totals.set(value.category_id, (totals.get(value.category_id) ?? 0) + value.calculated_amount_cents);
    }
    return totals;
  }, new Map<string, number>());
  const monthlyPlan = getIncomePlanForMonth(recurringValues, recurringPeriods, selectedYear, selectedMonth);
  const annualPlans = Array.from({ length: 12 }, (_, index) =>
    getIncomePlanForMonth(recurringValues, recurringPeriods, selectedYear, index + 1));
  const monthlyIncome = scenarioIncomeCents(monthlyPlan, scenario);
  const annualIncome = annualPlans.reduce((sum, plan) => sum + scenarioIncomeCents(plan, scenario), 0);
  const annualSavings = annualPlans.reduce((sum, plan) => sum + plan.savingsCents, 0);
  const hasIncome = hasScenarioIncome(monthlyPlan, scenario);
  const hasAnnualIncome = annualPlans.some((plan) => hasScenarioIncome(plan, scenario));
  const unspecifiedVariable = annualPlans.some((plan) => plan.unspecifiedVariableSources > 0);

  const content = (
    <Box sx={{ my: embedded ? 0 : 4, '& .MuiTableCell-head': { whiteSpace: 'nowrap' }, '& .MuiTableCell-root': { fontVariantNumeric: 'tabular-nums' } }}>
        {!embedded ? <>
        <Typography variant="h4" component="h1" gutterBottom>
          Budget Settings
        </Typography>
        <Typography variant="body1" color="text.secondary" sx={{ maxWidth: 780 }}>
          Manage category budgets, recurring planning values, account balance buckets, formulas, and tags.
        </Typography>
        {household && <Chip label={household.name} sx={{ mt: 2 }} />}

        </> : null}

        {section !== 'tags' ? <Paper
          component="form"
          sx={{ p: 2, mt: 3, display: 'flex', flexWrap: 'wrap', gap: 2, alignItems: 'center' }}
        >
          {section ? <input type="hidden" name="section" value={section} /> : null}
          <Typography variant="subtitle2">Planning period</Typography>
          <TextField
            name="year"
            label="Year"
            type="number"
            size="small"
            defaultValue={selectedYear}
            sx={{ width: 120 }}
            InputLabelProps={{ shrink: true }}
          />
          <TextField
            select
            name="month"
            label="Month"
            size="small"
            defaultValue={selectedMonth}
            sx={{ width: 120 }}
            InputLabelProps={{ shrink: true }}
          >
            {monthOptions.map((month) => (
              <MenuItem key={month.value} value={month.value}>
                {month.label}
              </MenuItem>
            ))}
          </TextField>
          <Button type="submit" variant="outlined">
            Update period
          </Button>
        </Paper> : null}

        {groups.length === 0 && section !== 'tags' && (
          <Paper sx={{ p: 3, mt: 3 }}>
              <Typography variant="h6" component="h2" gutterBottom>
                Set up your budget
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
              Add the category groups, default budgets, and recurring values from your current workbook.
            </Typography>
            <Box component="form" action={seedWorkbookConstants}>
              <Button type="submit" variant="contained">
                Create starter budget
              </Button>
            </Box>
          </Paper>
        )}

        {(groups.length > 0 || section === 'tags') && (
          <Box sx={{ display: 'grid', gap: 3, mt: 3 }}>
            {(!section || section === 'budget') ? (
            <Paper component="details" open={Boolean(searchParams?.scenario)} sx={{ p: { xs: 2, sm: 3 } }}>
              <Typography component="summary" variant="subtitle1" sx={{ cursor: 'pointer' }}>Income planning (optional)</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ my: 2 }}>
                Compare expected take-home income with spending and savings. These estimates do not change your budget or reserve.
              </Typography>
              <Box component="form" sx={{ display: 'flex', flexWrap: 'wrap', gap: 1, mb: 2 }}>
                {section ? <input type="hidden" name="section" value={section} /> : null}
                <input type="hidden" name="year" value={selectedYear} />
                <input type="hidden" name="month" value={selectedMonth} />
                <TextField select name="scenario" label="Income to include" size="small" defaultValue={scenario}
                  sx={{ minWidth: 220 }}>
                  <MenuItem value="baseline">Core income only</MenuItem>
                  <MenuItem value="regular">All regular income</MenuItem>
                  <MenuItem value="projected">Regular + variable estimates</MenuItem>
                </TextField>
                <Button type="submit" variant="outlined">Compare</Button>
              </Box>
              {!hasIncome ? (
                <Alert severity="info" sx={{ mb: 2 }}>
                  No expected income for this choice and month. Add it under <Box component="a" href="#planning-assumptions" sx={{ color: 'inherit' }}>Expected amounts</Box> below.
                </Alert>
              ) : null}
              {scenario === 'projected' && unspecifiedVariable ? (
                <Alert severity="info" sx={{ mb: 2 }}>Some variable income estimates are unspecified and are not included.</Alert>
              ) : null}
              <TableContainer>
                <Table size="small" aria-label="income and commitments">
                  <TableHead><TableRow><TableCell>Plan</TableCell><TableCell align="right">Selected month</TableCell><TableCell align="right">{selectedYear} total</TableCell></TableRow></TableHead>
                  <TableBody>
                    {[
                      ['Expected income', hasIncome ? monthlyIncome : null, hasAnnualIncome ? annualIncome : null],
                      ['Recurring spending', totalBudgetCents, annualBudgetCents],
                      ['Planned cash savings', monthlyPlan.savingsCents, annualSavings],
                      ['Total recurring commitments', totalBudgetCents + monthlyPlan.savingsCents, annualBudgetCents + annualSavings],
                      ['Surplus / shortfall', hasIncome ? monthlyIncome - totalBudgetCents - monthlyPlan.savingsCents : null, hasAnnualIncome ? annualIncome - annualBudgetCents - annualSavings : null],
                    ].map(([label, monthly, annual]) => (
                      <TableRow key={label as string}>
                        <TableCell>{label}</TableCell>
                        <TableCell align="right">{monthly === null ? '—' : formatCurrency(monthly as number)}</TableCell>
                        <TableCell align="right">{annual === null ? '—' : formatCurrency(annual as number)}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
                Annual amounts add up each month; other frequencies are shown as monthly averages.
              </Typography>
              {!monthlyPlan.savingsSources ? (
                <Typography variant="body2" color="text.secondary">No cash savings inputs are designated for this month.</Typography>
              ) : null}
              {hasAnnualIncome && annualPlans.some((plan) => !hasScenarioIncome(plan, scenario)) ? (
                <Typography variant="body2" color="text.secondary">Months without a source contribute zero to the annual income estimate.</Typography>
              ) : null}
              {budgetGroups.some((group) => group.target_percent !== null) ? (
                <Box component="details" sx={{ mt: 2 }}>
                  <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>Target guidelines</Typography>
                  <Typography variant="body2" color="text.secondary">
                    These targets are reference amounts, not required spending or reserve capacity.
                  </Typography>
                  <Table size="small" aria-label="income-based guidelines">
                    <TableHead><TableRow><TableCell>Group</TableCell><TableCell align="right">Target</TableCell><TableCell align="right">Monthly guideline</TableCell><TableCell align="right">Annual guideline</TableCell></TableRow></TableHead>
                    <TableBody>
                      {budgetGroups.filter((group) => group.target_percent !== null).map((group) => (
                        <TableRow key={group.id}>
                          <TableCell>{group.name}</TableCell>
                          <TableCell align="right">{group.target_percent}%</TableCell>
                          <TableCell align="right">{hasIncome ? formatCurrency(monthlyIncome * (group.target_percent ?? 0) / 100) : '—'}</TableCell>
                          <TableCell align="right">{hasAnnualIncome ? formatCurrency(annualIncome * (group.target_percent ?? 0) / 100) : '—'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </Box>
              ) : null}
              {household ? (
            <Box id="planning-assumptions" sx={{ mt: 3, scrollMarginTop: 80 }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5 }}>
                <Typography variant="h6" component="h2">Expected amounts</Typography>
                <RecurringValueDialogButton planning mode="add" action={createRecurringValue}
                  householdId={household.id} year={selectedYear} startMonth={selectedMonth} categories={childCategories} />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 1, mb: 2 }}>
                Income and savings you expect. These are not recorded transactions.
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="planning assumptions">
                  <TableHead><TableRow><TableCell>Name</TableCell><TableCell>Planning use</TableCell><TableCell align="right">Monthly average</TableCell><TableCell align="right">Action</TableCell></TableRow></TableHead>
                  <TableBody>
                    {recurringInputRows.filter((value) => value.planning_role !== 'none').map((value) => (
                      <TableRow key={value.id}>
                        <TableCell>{value.name}</TableCell>
        <TableCell>{value.planning_role === 'regular_income' ? (value.include_in_baseline ? 'Regular income · core' : 'Regular income') : value.planning_role === 'variable_income' ? 'Variable income' : 'Cash savings'}</TableCell>
                        <TableCell align="right">{value.planning_role === 'variable_income' && !value.estimate_specified ? 'Not specified' : formatCurrency(value.calculated_amount_cents)}</TableCell>
                        <TableCell align="right"><RecurringValueDialogButton planning mode="edit" action={updateFixedRecurringValue}
                          deleteAction={deleteRecurringValue} householdId={household.id} year={selectedYear}
                          startMonth={selectedMonth} categories={childCategories} value={value}
                          key={JSON.stringify([value.id, value.effective_bill_amount_cents, value.effective_billing_frequency, value.planning_role, value.include_in_baseline, value.estimate_specified])} /></TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
              {ordinaryRecurringRows.length ? (
                <Box component="details" sx={{ mt: 2 }}>
                  <Typography component="summary" variant="body2" sx={{ cursor: 'pointer' }}>Use an existing recurring input</Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ my: 1 }}>Choose an input and assign it a planning use; it won&apos;t be duplicated.</Typography>
                  <Table size="small" aria-label="existing recurring inputs">
                    <TableBody>{ordinaryRecurringRows.map((value) => (
                      <TableRow key={value.id}>
                        <TableCell>{value.name}</TableCell>
                        <TableCell align="right">{formatCurrency(value.calculated_amount_cents)} / month</TableCell>
                        <TableCell align="right"><RecurringValueDialogButton planning mode="edit" action={updateFixedRecurringValue}
                          deleteAction={recurringHistory.has(value.id) ? undefined : deleteRecurringValue} householdId={household.id} year={selectedYear}
                          startMonth={selectedMonth} categories={childCategories} value={value}
                          key={JSON.stringify([value.id, value.effective_bill_amount_cents, value.effective_billing_frequency, value.planning_role])} /></TableCell>
                      </TableRow>
                    ))}</TableBody>
                  </Table>
                </Box>
              ) : null}
            </Box>
              ) : null}
            </Paper>
            ) : null}
            {(!section || section === 'budget') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Typography variant="h6" component="h2" gutterBottom>Budget Groups</Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Targets are guidelines. Tracking-only groups are not recurring spending plans.
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="budget group targets">
                  <TableHead>
                    <TableRow>
                      <TableCell>Group</TableCell>
                      <TableCell>Planning behavior</TableCell>
                      <TableCell align="right">Target % of Income</TableCell>
                      <TableCell align="right">Current Monthly Budget</TableCell>
                      <TableCell align="right">Annual Budget</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {budgetGroups.map((group) => {
                      const groupTotalCents = getGroupTotalCents(
                        group,
                        effectiveCategories,
                        categoryPeriods,
                        selectedYear,
                        selectedMonth
                      );
                      const behavior = getPlanningBehavior(group);

                      return (
                        <TableRow key={group.id}>
                          <TableCell
                            sx={{
                              borderLeft: `8px solid ${group.color ?? '#9e9e9e'}`,
                              fontWeight: 700,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {group.name}
                          </TableCell>
                          <TableCell>{behavior === 'recurring' ? 'Recurring spending' : behavior === 'savings' ? 'Savings commitment' : 'Track spending only'}</TableCell>
                          <TableCell align="right">
                            {group.target_percent === null ? '' : `${group.target_percent}%`}
                          </TableCell>
                          <TableCell align="right">{behavior === 'recurring' ? formatCurrency(groupTotalCents) : '—'}</TableCell>
                          <TableCell align="right">{behavior === 'recurring' ? formatCurrency(getAnnualGroupBudgetCents(group.id, categories, categoryLayouts, categoryPeriods, selectedYear)) : '—'}</TableCell>
                          <TableCell align="right">
                            <GroupTargetDialogButton
                              action={updateCategoryGroupTarget}
                              householdId={household?.id ?? ''}
                              group={group}
                            />
                          </TableCell>
                        </TableRow>
                      );
                    })}
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>Recurring spending total</TableCell>
                      <TableCell />
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        —
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        {formatCurrency(totalBudgetCents)}
                      </TableCell>
                      <TableCell align="right" sx={{ fontWeight: 700 }}>
                        {formatCurrency(annualBudgetCents)}
                      </TableCell>
                      <TableCell />
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
            ) : null}

            {(!section || section === 'budget') && household ? (
            <ReserveOverview action={updateReserveSettings} householdId={household.id}
              enabled={household.reserve_enabled ?? false} months={household.reserve_months ?? 12}
              groups={recurringGroups.map(({ id, name }) => ({ id, name }))} selectedGroupIds={reserveGroupIds}
              settingsValid={reserveSettingsValid} monthlyCents={reserveMonthlyCents}
              periodLabel={`${getMonthLabel(selectedMonth)} ${selectedYear}`} reserve={reserve} now={now} />
            ) : null}
            {(!section || section === 'budget') && household ? (
              <PastIncomeCard supabase={supabase} householdId={household.id} year={selectedYear}
                month={selectedMonth} categories={categories} categoryLayouts={categoryLayouts} />
            ) : null}

            {(!section || section === 'budget') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: { xs: 'flex-start', sm: 'center' },
                  flexDirection: { xs: 'column', sm: 'row' },
                  gap: 1,
                  mb: 2,
                }}
              >
                <Box>
                  <Typography variant="h6" component="h2">
                    Budget Balance Categories
                  </Typography>
                  <Typography variant="body2" color="text.secondary">
                    These are the account balance buckets shown on Accounts and the budget sheet.
                  </Typography>
                </Box>
                <Button component={Link} href="/accounts" variant="outlined">
                  Assign accounts
                </Button>
              </Box>
              <TableContainer>
                <Table size="small" aria-label="budget balance categories">
                  <TableHead>
                    <TableRow>
                      <TableCell>Category</TableCell>
                      <TableCell>Included in balance cards</TableCell>
                      <TableCell align="right">Current balance</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {visibleBalanceCategories.map((category) => (
                      <TableRow key={category.value}>
                        <TableCell sx={{ fontWeight: 700 }}>{category.label}</TableCell>
                        <TableCell>Yes</TableCell>
                        <TableCell align="right">{formatCurrency(category.totalCents)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell sx={{ fontWeight: 700 }}>{getAccountBalanceCategoryLabel('hidden')}</TableCell>
                      <TableCell>No</TableCell>
                      <TableCell align="right">{hiddenBalanceAccounts.length ? 'Hidden' : '-'}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
            ) : null}

            {(!section || section === 'budget') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Box
                sx={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: { xs: 'flex-start', sm: 'center' },
                  flexDirection: { xs: 'column', sm: 'row' },
                  gap: 1,
                  mb: 2,
                }}
              >
                <Typography variant="h6" component="h2">
                  Category Budgets
                </Typography>
                <CategoryDialogButton
                  mode="add"
                  action={createCategory}
                  householdId={household?.id ?? ''}
                  year={selectedYear}
                  startMonth={selectedMonth}
                  groups={groups}
                />
              </Box>

              <TableContainer>
                <Table size="small" aria-label="category budget constants">
                  <TableHead>
                    <TableRow>
                      <TableCell>Group</TableCell>
                      <TableCell>Category</TableCell>
                      <TableCell align="right">Monthly Budget</TableCell>
                      <TableCell align="right">Effective From</TableCell>
                      <TableCell align="right">Rollover</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {[...budgetGroups, ...transferGroups].map((group) => {
                      const groupCategories = childCategories.filter(
                        (category) => category.parent_category_id === group.id
                      );
                      const groupTotalCents = getGroupTotalCents(
                        group,
                        effectiveCategories,
                        categoryPeriods,
                        selectedYear,
                        selectedMonth
                      );

                      return [
                        <TableRow key={`${group.id}:total`}>
                          <TableCell
                            sx={{
                              borderLeft: `8px solid ${group.color ?? '#9e9e9e'}`,
                              fontWeight: 700,
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {group.name}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 700 }}>Group total</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>
                            {getPlanningBehavior(group) === 'recurring' ? formatCurrency(groupTotalCents) : '—'}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>
                            {group.target_percent === null ? '' : `Target ${group.target_percent}%`}
                          </TableCell>
                          <TableCell />
                          <TableCell />
                        </TableRow>,
                        ...groupCategories.map((category) => {
                          const resolvedAmount = resolveCategoryBudgetAmount(
                            category.id,
                            category.default_monthly_budget_cents,
                            categoryPeriods,
                            selectedYear,
                            selectedMonth
                          );

                          return (
                            <TableRow key={category.id}>
                              <TableCell />
                              <TableCell>{category.name}</TableCell>
                              <TableCell align="right">
                                {getPlanningBehavior(group) === 'recurring' ? formatCurrency(resolvedAmount.amount_cents) : '—'}
                                {getPlanningBehavior(group) === 'recurring' && committedByCategory.has(category.id) ? (
                                  <Typography variant="caption" component="div" color={
                                    committedByCategory.get(category.id)! > resolvedAmount.amount_cents ? 'warning.main' : 'text.secondary'
                                  }>
                                    {formatCurrency(committedByCategory.get(category.id)!)} recurring
                                    {committedByCategory.get(category.id)! > resolvedAmount.amount_cents ? ' · more than budgeted' : ''}
                                  </Typography>
                                ) : null}
                              </TableCell>
                              <TableCell align="right">{getMonthLabel(resolvedAmount.effective_start_month)}</TableCell>
                              <TableCell align="right">
                                {category.rollover_enabled ? (
                                  <Chip size="small" color="success" label="Carries forward" />
                                ) : (
                                  'Monthly'
                                )}
                              </TableCell>
                              <TableCell align="right">
                                <CategoryDialogButton
                                  mode="edit"
                                  action={updateCategorySettings}
                                  deleteAction={deleteCategory}
                                  householdId={household?.id ?? ''}
                                  year={selectedYear}
                                  startMonth={selectedMonth}
                                  groups={groups}
                                  category={{
                                    id: category.id,
                                    name: category.name,
                                    parent_category_id: category.parent_category_id,
                                    amount_cents: resolvedAmount.amount_cents,
                                    rollover_enabled: category.rollover_enabled,
                                    rollover_start_date: category.rollover_start_date,
                                  }}
                                />
                              </TableCell>
                            </TableRow>
                          );
                        }),
                      ];
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
              <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 2 }}>
                <Chip label={`Recurring spending ${formatCurrency(totalBudgetCents)}`} color="primary" />
              </Box>
            </Paper>
            ) : null}

            {(!section || section === 'recurring') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
                <Typography variant="h6" component="h2">
                  Recurring Inputs
                </Typography>
                <RecurringValueDialogButton
                  mode="add"
                  action={createRecurringValue}
                  householdId={household?.id ?? ''}
                  year={selectedYear}
                  startMonth={selectedMonth}
                  categories={childCategories}
                />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {ordinaryRecurringRows.length ? 'Regular bills and other inputs used to calculate monthly amounts.' : 'No recurring inputs yet. Add a regular bill or other recurring item.'}
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="recurring input constants">
                  <TableHead>
                    <TableRow>
                      <TableCell>Name</TableCell>
                      <TableCell>Group</TableCell>
                      <TableCell>Category</TableCell>
                      <TableCell>Frequency</TableCell>
                      <TableCell align="right">Effective From</TableCell>
                      <TableCell align="right">Bill Amount</TableCell>
                      <TableCell align="right">Monthly Planning</TableCell>
                      <TableCell align="right">Yearly</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {ordinaryRecurringRows.map((value) => {
                      const history = recurringHistory.get(value.id) ?? [];
                      const ended = isRecurringValueEnded(value, selectedYear, selectedMonth);
                      return (
                      <TableRow key={value.id}>
                        <TableCell>
                          {value.name}
                          {value.ended_month ? (
                            <Typography variant="caption" component="div" color="text.secondary">
                              Ended from {getMonthLabel(Number(value.ended_month.slice(5, 7)))} {value.ended_month.slice(0, 4)}
                            </Typography>
                          ) : null}
                          {history.length ? (
                            <Typography variant="caption" component="div" color="text.secondary">
                              Last paid {formatCurrency(history[0].amount_cents)} on {history[0].date} · covers {formatCoverage(history[0].coverage_start, history[0].coverage_months)}
                            </Typography>
                          ) : null}
                          {history.flatMap((entry: RecurringHistoryEntry) => entry.notes.map((note) => (
                            <Typography key={`${entry.id}:${note}`} variant="caption" component="div" color="warning.main">
                              Review {entry.label} ({entry.date}): {note}
                            </Typography>
                          )))}
                        </TableCell>
                        <TableCell>{value.groupName}</TableCell>
                        <TableCell>{value.categoryName}</TableCell>
                        <TableCell>
                          {{ weekly: 'Weekly', biweekly: 'Biweekly', twice_monthly: 'Twice monthly', monthly: 'Monthly', every_two_months: 'Every 2 months', quarterly: 'Quarterly', semiannual: 'Every 6 months', yearly: 'Yearly' }[value.effective_billing_frequency]}
                        </TableCell>
                        <TableCell align="right">{getMonthLabel(value.effective_start_month)}{value.effective_start_year !== null && value.effective_start_year !== selectedYear ? ` ${value.effective_start_year}` : ''}</TableCell>
                        <TableCell align="right">{value.planning_role === 'variable_income' && !value.estimate_specified ? 'Not specified' : formatCurrency(value.effective_bill_amount_cents)}</TableCell>
                        <TableCell align="right">{value.planning_role === 'variable_income' && !value.estimate_specified ? '—' : formatCurrency(value.calculated_amount_cents)}</TableCell>
                        <TableCell align="right">{ended ? formatCurrency(0) : formatCurrency(value.effective_bill_amount_cents * getAnnualFrequency(value.effective_billing_frequency))}</TableCell>
                        <TableCell align="right">
                          <RecurringValueDialogButton
                            key={JSON.stringify([value.id, value.effective_bill_amount_cents, value.effective_billing_frequency, value.planning_role, value.include_in_baseline, value.estimate_specified])}
                            mode="edit"
                            action={updateFixedRecurringValue}
                            deleteAction={history.length ? undefined : deleteRecurringValue}
                            endAction={setRecurringValueEnded}
                            ended={Boolean(value.ended_month)}
                            householdId={household?.id ?? ''}
                            year={selectedYear}
                            startMonth={selectedMonth}
                            categories={childCategories}
                            value={value}
                          />
                        </TableCell>
                      </TableRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
            ) : null}

            {(!section || section === 'recurring') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
                <Typography variant="h6" component="h2">
                  Recurring Formulas
                </Typography>
                <FormulaDialogButton
                  mode="add"
                  action={createRecurringFormula}
                  householdId={household?.id ?? ''}
                  categories={childCategories}
                  fixedOptions={recurringInputRows}
                />
              </Box>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                {recurringFormulaRows.length ? 'Calculated values based on your recurring inputs.' : 'No formulas yet. Add one when a planning value depends on other recurring inputs.'}
              </Typography>
              <TableContainer>
                <Table size="small" aria-label="recurring formula constants">
                  <TableHead>
                    <TableRow>
                      <TableCell>Name</TableCell>
                      <TableCell>Group</TableCell>
                      <TableCell>Category</TableCell>
                      <TableCell>Formula</TableCell>
                      <TableCell align="right">Monthly Planning</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {recurringFormulaRows.map((value) => (
                      <TableRow key={value.id}>
                        <TableCell>{value.name}</TableCell>
                        <TableCell>{value.groupName}</TableCell>
                        <TableCell>{value.categoryName}</TableCell>
                        <TableCell>{formatFormulaDescription(value)}</TableCell>
                        <TableCell align="right">{formatCurrency(value.calculated_amount_cents)}</TableCell>
                        <TableCell align="right">
                          <FormulaDialogButton
                            mode="edit"
                            action={updateRecurringFormula}
                            deleteAction={deleteRecurringValue}
                            householdId={household?.id ?? ''}
                            categories={childCategories}
                            fixedOptions={recurringInputRows}
                            value={value}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
            ) : null}

            {(!section || section === 'tags') ? (
            <Paper sx={{ p: { xs: 2, sm: 3 } }}>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 1.5, mb: 2 }}>
                <Typography variant="h6" component="h2">
                  Tags
                </Typography>
                <TagDialogButton mode="add" action={createTag} householdId={household?.id ?? ''} />
              </Box>
              {tags.length === 0 ? <Typography color="text.secondary" sx={{ mb: 2 }}>No tags yet. Add a tag to organize transactions across categories.</Typography> : null}
              <TableContainer>
                <Table size="small" aria-label="tag settings">
                  <TableHead>
                    <TableRow>
                      <TableCell>Name</TableCell>
                      <TableCell>Color</TableCell>
                      <TableCell align="right">Action</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {tags.map((tag) => (
                      <TableRow key={tag.id}>
                        <TableCell>{tag.name}</TableCell>
                        <TableCell>
                          <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}>
                            <Box sx={{ width: 18, height: 18, borderRadius: 0.5, border: '1px solid', borderColor: 'divider', bgcolor: tag.color ?? 'background.default' }} />
                            {tag.color ?? ''}
                          </Box>
                        </TableCell>
                        <TableCell align="right">
                          <TagDialogButton
                            mode="edit"
                            action={updateTag}
                            deleteAction={deleteTag}
                            householdId={household?.id ?? ''}
                            tag={tag}
                          />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            </Paper>
            ) : null}
          </Box>
        )}
        {trailingContent ? <Box sx={{ mt: 3 }}>{trailingContent}</Box> : null}
      </Box>
  );

  return embedded ? content : (
    <Container maxWidth="lg">
      {content}
    </Container>
  );
}
