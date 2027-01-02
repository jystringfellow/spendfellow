'use server';

import { revalidatePath } from 'next/cache';
import { parseCurrencyToCents } from '@/lib/money';
import { getSupersededPeriodIds } from '@/lib/constantPeriods';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import { hasSupabaseEnv } from '@/lib/supabaseEnv';
import { getCurrentHousehold } from '@/lib/households';
import { getPlanningBehavior } from '@/lib/budgetPlanning';
import { getIncomeSourceMatchKeys } from '@/lib/incomeSourceSuggestions';
import { createServiceSupabaseClient } from '@/lib/supabaseService';

const HEX_COLOR_PATTERN = /^#[0-9a-fA-F]{6}$/;
const RGB_COLOR_PATTERN = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i;
const RECURRING_FREQUENCIES = new Set(['weekly', 'biweekly', 'twice_monthly', 'monthly', 'every_two_months', 'quarterly', 'semiannual', 'yearly']);
const RECURRING_PLANNING_ROLES = new Set(['none', 'regular_income', 'variable_income', 'savings']);

function getRecurringPlanningInput(formData: FormData) {
  const planningRole = getOptionalString(formData, 'planningRole') ?? 'none';
  const billingFrequency = getRequiredString(formData, 'billingFrequency');
  const amount = getOptionalString(formData, 'amount');
  if (!RECURRING_PLANNING_ROLES.has(planningRole) || !RECURRING_FREQUENCIES.has(billingFrequency)) {
    throw new Error('Invalid recurring planning settings');
  }
  if (planningRole === 'variable_income' && billingFrequency !== 'yearly') {
    throw new Error('Variable income estimates must be annual');
  }
  if (amount === null && planningRole !== 'variable_income') {
    throw new Error('Enter an amount');
  }
  const amountCents = amount === null ? 0 : parseCurrencyToCents(amount);
  if (planningRole !== 'none' && amountCents < 0) throw new Error('Planning amounts cannot be negative');
  return {
    billing_frequency: billingFrequency,
    planning_role: planningRole,
    include_in_baseline: planningRole === 'regular_income' && formData.get('includeInBaseline') === 'on',
    estimate_specified: planningRole !== 'variable_income' || amount !== null,
    amount_cents: amountCents,
  };
}

function getRequiredString(formData: FormData, key: string): string {
  const value = formData.get(key);

  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Missing required value: ${key}`);
  }

  return value.trim();
}

function getOptionalString(formData: FormData, key: string): string | null {
  const value = formData.get(key);

  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }

  return value.trim();
}

function getOptionalColor(formData: FormData, key: string): string | null {
  const color = getOptionalString(formData, key);

  if (!color) {
    return null;
  }

  if (!HEX_COLOR_PATTERN.test(color)) {
    const rgbMatch = color.match(RGB_COLOR_PATTERN);

    if (!rgbMatch) {
      throw new Error('Colors must use a hex value like #9900ff or RGB like rgb(153, 0, 255)');
    }

    const rgbValues = rgbMatch.slice(1).map((value) => Number(value));
    if (rgbValues.some((value) => !Number.isInteger(value) || value < 0 || value > 255)) {
      throw new Error('RGB colors must use values between 0 and 255');
    }

    return `#${rgbValues.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }

  return color.toLowerCase();
}

function getOptionalPercent(formData: FormData, key: string): number | null {
  const value = getOptionalString(formData, key);

  if (!value) {
    return null;
  }

  const percent = Number(value);
  if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
    throw new Error('Target percent must be between 0 and 100');
  }

  return percent;
}

function getRequiredMonth(formData: FormData): number {
  const startMonth = Number(getRequiredString(formData, 'startMonth'));

  if (!Number.isInteger(startMonth) || startMonth < 1 || startMonth > 12) {
    throw new Error('Invalid start month');
  }

  return startMonth;
}

function getRequiredYear(formData: FormData): number {
  const year = Number(getRequiredString(formData, 'year'));

  if (!Number.isInteger(year) || year < 2000 || year > 2100) {
    throw new Error('Invalid year');
  }

  return year;
}

function getRolloverSettings(formData: FormData): {
  rollover_enabled: boolean;
  rollover_start_date: string | null;
} {
  const rolloverEnabled = formData.get('rolloverEnabled') === 'on';
  const rolloverStartDate = getOptionalString(formData, 'rolloverStartDate');

  if (
    rolloverEnabled &&
    (!rolloverStartDate || !/^\d{4}-\d{2}-\d{2}$/.test(rolloverStartDate))
  ) {
    throw new Error('Choose a valid rollover start date');
  }

  return {
    rollover_enabled: rolloverEnabled,
    rollover_start_date: rolloverEnabled ? rolloverStartDate : null,
  };
}

async function getCurrentUserId(): Promise<string> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error) {
    throw new Error(error.message);
  }

  if (!user) {
    throw new Error('You must be signed in');
  }

  return user.id;
}

function revalidateSettingsPaths() {
  revalidatePath('/settings');
  revalidatePath('/transactions');
  revalidatePath('/budgets');
}

export async function seedWorkbookConstants() {
  if (!hasSupabaseEnv()) {
    return;
  }

  const supabase = await createServerSupabaseClient();
  const rolloverStartDate = `${new Date().getFullYear()}-01-01`;
  const { error } = await supabase.rpc('seed_workbook_constants');

  if (error) {
    throw new Error(error.message);
  }

  const { error: rolloverError } = await supabase
    .from('categories')
    .update({
      rollover_enabled: true,
      rollover_start_date: rolloverStartDate,
    })
    .eq('group_key', 'wants')
    .neq('name', 'Entertainment');

  if (rolloverError) {
    throw new Error(rolloverError.message);
  }

  revalidateSettingsPaths();
}

export async function updateCategorySettings(formData: FormData) {
  const categoryId = getRequiredString(formData, 'categoryId');
  const householdId = getRequiredString(formData, 'householdId');
  const parentCategoryId = getRequiredString(formData, 'parentCategoryId');
  const name = getRequiredString(formData, 'name');
  const year = getRequiredYear(formData);
  const startMonth = getRequiredMonth(formData);
  const amountCents = parseCurrencyToCents(getRequiredString(formData, 'amount'));
  const rolloverSettings = getRolloverSettings(formData);
  const supabase = await createServerSupabaseClient();

  const { data: parentCategory, error: parentError } = await supabase
    .from('categories')
    .select('id, color, group_key, is_income')
    .eq('id', parentCategoryId)
    .eq('household_id', householdId)
    .eq('is_group', true)
    .single();

  if (parentError) {
    throw new Error(parentError.message);
  }

  if (!parentCategory) {
    throw new Error('Category group not found');
  }

  const { data: currentCategory, error: currentCategoryError } = await supabase
    .from('categories')
    .select('sort_order')
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', false)
    .single();

  if (currentCategoryError) {
    throw new Error(currentCategoryError.message);
  }

  const { error: updateError } = await supabase
    .from('categories')
    .update({
      name,
      color: parentCategory.color,
      parent_category_id: parentCategoryId,
      group_key: parentCategory.group_key,
      is_income: Boolean(parentCategory.is_income),
      default_monthly_budget_cents: amountCents,
      ...rolloverSettings,
    })
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', false);

  if (updateError) {
    throw new Error(updateError.message);
  }

  const { error: periodError } = await supabase.from('category_budget_periods').upsert(
    {
      household_id: householdId,
      category_id: categoryId,
      year,
      start_month: startMonth,
      amount_cents: amountCents,
    },
    { onConflict: 'household_id,category_id,year,start_month' }
  );

  if (periodError) {
    throw new Error(periodError.message);
  }

  const { data: laterPeriodRows, error: laterPeriodsError } = await supabase
    .from('category_budget_periods')
    .select('id, year, start_month')
    .eq('household_id', householdId)
    .eq('category_id', categoryId)
    .gte('year', year);

  if (laterPeriodsError) {
    throw new Error(laterPeriodsError.message);
  }

  const supersededPeriodIds = getSupersededPeriodIds(laterPeriodRows ?? [], year, startMonth);
  if (supersededPeriodIds.length > 0) {
    const { error: deleteLaterPeriodsError } = await supabase
      .from('category_budget_periods')
      .delete()
      .eq('household_id', householdId)
      .eq('category_id', categoryId)
      .in('id', supersededPeriodIds);

    if (deleteLaterPeriodsError) {
      throw new Error(deleteLaterPeriodsError.message);
    }
  }

  const { error: layoutPeriodError } = await supabase.from('category_layout_periods').upsert(
    {
      household_id: householdId,
      category_id: categoryId,
      parent_category_id: parentCategoryId,
      start_year: year,
      start_month: startMonth,
      sort_order: Number(currentCategory?.sort_order ?? 0),
      is_visible: true,
    },
    { onConflict: 'household_id,category_id,start_year,start_month' }
  );

  if (layoutPeriodError) {
    throw new Error(layoutPeriodError.message);
  }

  revalidateSettingsPaths();
}

export async function updateCategoryGroupTarget(formData: FormData) {
  const categoryId = getRequiredString(formData, 'categoryId');
  const householdId = getRequiredString(formData, 'householdId');
  const targetPercent = getOptionalPercent(formData, 'targetPercent');
  const planningBehavior = getRequiredString(formData, 'planningBehavior');
  if (!['recurring', 'savings', 'tracking'].includes(planningBehavior)) {
    throw new Error('Invalid group planning behavior');
  }
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase
    .from('categories')
    .update({ target_percent: targetPercent, planning_behavior: planningBehavior })
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', true);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function updateReserveSettings(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const enabled = formData.get('reserveEnabled') === 'on';
  const months = Number(getRequiredString(formData, 'reserveMonths'));
  const groupIds = Array.from(new Set(formData.getAll('reserveGroupId').filter(
    (value): value is string => typeof value === 'string' && value.length > 0
  )));
  if (!Number.isInteger(months) || months < 1 || months > 120) {
    throw new Error('Reserve duration must be between 1 and 120 months');
  }
  if (enabled && groupIds.length === 0) {
    throw new Error('Choose at least one group to protect');
  }
  const supabase = await createServerSupabaseClient();
  const household = await getCurrentHousehold(supabase);
  if (!household || household.id !== householdId) {
    throw new Error('Household not found');
  }
  if (groupIds.length) {
    const { data: groups, error } = await supabase.from('categories')
      .select('id, name, is_income, group_key, planning_behavior')
      .eq('household_id', householdId).eq('is_group', true).in('id', groupIds);
    if (error) throw new Error(error.message);
    if (groups.length !== groupIds.length || groups.some((group) => getPlanningBehavior(group) !== 'recurring')) {
      throw new Error('Choose recurring spending groups from this household');
    }
  }
  const { error } = await supabase.from('households').update({
    reserve_enabled: enabled,
    reserve_months: months,
    reserve_group_ids: groupIds,
  }).eq('id', householdId);
  if (error) throw new Error(error.message);
  revalidateSettingsPaths();
}

export async function deleteCategory(formData: FormData) {
  const categoryId = getRequiredString(formData, 'categoryId');
  const householdId = getRequiredString(formData, 'householdId');
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase
    .from('categories')
    .delete()
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', false);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function updateFixedRecurringValue(formData: FormData) {
  const recurringValueId = getRequiredString(formData, 'recurringValueId');
  const householdId = getRequiredString(formData, 'householdId');
  const year = getRequiredYear(formData);
  const startMonth = getRequiredMonth(formData);
  const planningInput = getRecurringPlanningInput(formData);
  const name = getOptionalString(formData, 'name');
  const categoryId = getOptionalString(formData, 'categoryId');
  const supabase = await createServerSupabaseClient();

  const { data: recurringValue, error: recurringValueError } = await supabase
    .from('recurring_values')
    .select('kind')
    .eq('id', recurringValueId)
    .eq('kind', 'fixed')
    .single();

  if (recurringValueError) {
    throw new Error(recurringValueError.message);
  }

  if (!recurringValue) {
    throw new Error('Only fixed recurring values can be edited');
  }

  if (categoryId) {
    const { data: category, error: categoryError } = await supabase
      .from('categories')
      .select('id')
      .eq('id', categoryId)
      .eq('household_id', householdId)
      .eq('is_group', false)
      .single();

    if (categoryError) {
      throw new Error(categoryError.message);
    }

    if (!category) {
      throw new Error('Category not found');
    }
  }

  const recurringValueUpdates: Record<string, string | null> = {};

  if (name) {
    recurringValueUpdates.name = name;
  }

  if (formData.has('categoryId')) {
    recurringValueUpdates.category_id = categoryId;
  }

  const { error: frequencyError } = await supabase
    .from('recurring_values')
    .update(recurringValueUpdates)
    .eq('id', recurringValueId)
    .eq('household_id', householdId)
    .eq('kind', 'fixed');

  if (frequencyError) {
    throw new Error(frequencyError.message);
  }

  const { error } = await supabase.from('recurring_value_periods').upsert(
    {
      household_id: householdId,
      recurring_value_id: recurringValueId,
      year,
      start_month: startMonth,
      ...planningInput,
      carry_forward: true,
    },
    { onConflict: 'household_id,recurring_value_id,year,start_month' }
  );

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function deleteRecurringValue(formData: FormData) {
  const recurringValueId = getRequiredString(formData, 'recurringValueId');
  const householdId = getRequiredString(formData, 'householdId');
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase
    .from('recurring_values')
    .delete()
    .eq('id', recurringValueId)
    .eq('household_id', householdId);

  if (error) {
    throw new Error(error.code === '23503' ? 'This item has linked charges. End it instead of deleting it.' : error.message);
  }

  revalidateSettingsPaths();
}

/** Ends an item from the selected month, or resumes it; payment history is kept either way. */
export async function setRecurringValueEnded(formData: FormData) {
  const recurringValueId = getRequiredString(formData, 'recurringValueId');
  const householdId = getRequiredString(formData, 'householdId');
  const effectiveMonth = `${getRequiredYear(formData)}-${String(getRequiredMonth(formData)).padStart(2, '0')}-01`;
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase.rpc('set_recurring_value_ended', {
    target_household_id: householdId,
    target_recurring_value_id: recurringValueId,
    effective_month: effectiveMonth,
    should_end: formData.get('ended') === 'true',
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function updateRecurringFormula(formData: FormData) {
  const recurringValueId = getRequiredString(formData, 'recurringValueId');
  const householdId = getRequiredString(formData, 'householdId');
  const formulaOperator = getRequiredString(formData, 'formulaOperator');
  const name = getOptionalString(formData, 'name');
  const categoryId = getOptionalString(formData, 'categoryId');
  const dependencyIds = formData
    .getAll('dependencyIds')
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
  const supabase = await createServerSupabaseClient();

  if (formulaOperator !== 'sum' && formulaOperator !== 'negative_sum') {
    throw new Error('Invalid formula operator');
  }

  if (dependencyIds.includes(recurringValueId)) {
    throw new Error('A formula cannot depend on itself');
  }

  const { data: formulaValue, error: formulaValueError } = await supabase
    .from('recurring_values')
    .select('id')
    .eq('id', recurringValueId)
    .eq('household_id', householdId)
    .eq('kind', 'formula')
    .single();

  if (formulaValueError) {
    throw new Error(formulaValueError.message);
  }

  if (!formulaValue) {
    throw new Error('Only formula recurring values can be edited');
  }

  if (categoryId) {
    const { data: category, error: categoryError } = await supabase
      .from('categories')
      .select('id')
      .eq('id', categoryId)
      .eq('household_id', householdId)
      .eq('is_group', false)
      .single();

    if (categoryError) {
      throw new Error(categoryError.message);
    }

    if (!category) {
      throw new Error('Category not found');
    }
  }

  if (dependencyIds.length > 0) {
    const { data: dependencyRows, error: dependenciesError } = await supabase
      .from('recurring_values')
      .select('id')
      .eq('household_id', householdId)
      .eq('kind', 'fixed')
      .in('id', dependencyIds);

    if (dependenciesError) {
      throw new Error(dependenciesError.message);
    }

    if ((dependencyRows ?? []).length !== dependencyIds.length) {
      throw new Error('Formula dependencies must be fixed recurring values from this household');
    }
  }

  const formulaUpdates: Record<string, string> = {
    formula_operator: formulaOperator,
  };

  if (name) {
    formulaUpdates.name = name;
  }

  if (categoryId) {
    formulaUpdates.category_id = categoryId;
  }

  const { error: updateError } = await supabase
    .from('recurring_values')
    .update(formulaUpdates)
    .eq('id', recurringValueId)
    .eq('household_id', householdId)
    .eq('kind', 'formula');

  if (updateError) {
    throw new Error(updateError.message);
  }

  const { error: deleteError } = await supabase
    .from('recurring_value_dependencies')
    .delete()
    .eq('recurring_value_id', recurringValueId);

  if (deleteError) {
    throw new Error(deleteError.message);
  }

  if (dependencyIds.length > 0) {
    const { error: insertError } = await supabase.from('recurring_value_dependencies').insert(
      dependencyIds.map((dependencyId) => ({
        recurring_value_id: recurringValueId,
        depends_on_recurring_value_id: dependencyId,
      }))
    );

    if (insertError) {
      throw new Error(insertError.message);
    }
  }

  revalidateSettingsPaths();
}

export async function updateTag(formData: FormData) {
  const tagId = getRequiredString(formData, 'tagId');
  const householdId = getRequiredString(formData, 'householdId');
  const name = getRequiredString(formData, 'name');
  const color = getOptionalColor(formData, 'color');
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase.from('tags').update({ name, color }).eq('id', tagId).eq('household_id', householdId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function createTag(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const name = getRequiredString(formData, 'name');
  const color = getOptionalColor(formData, 'color');
  const userId = await getCurrentUserId();
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase.from('tags').insert({
    user_id: userId,
    household_id: householdId,
    name,
    color,
  });

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function deleteTag(formData: FormData) {
  const tagId = getRequiredString(formData, 'tagId');
  const householdId = getRequiredString(formData, 'householdId');
  const supabase = await createServerSupabaseClient();

  const { error } = await supabase.from('tags').delete().eq('id', tagId).eq('household_id', householdId);

  if (error) {
    throw new Error(error.message);
  }

  revalidateSettingsPaths();
}

export async function createCategory(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const parentCategoryId = getRequiredString(formData, 'parentCategoryId');
  const name = getRequiredString(formData, 'name');
  const year = getRequiredYear(formData);
  const startMonth = getRequiredMonth(formData);
  const amountCents = parseCurrencyToCents(getRequiredString(formData, 'amount'));
  const rolloverSettings = getRolloverSettings(formData);
  const userId = await getCurrentUserId();
  const supabase = await createServerSupabaseClient();

  const { data: parentCategory, error: parentError } = await supabase
    .from('categories')
    .select('id, color, group_key, is_income')
    .eq('id', parentCategoryId)
    .eq('household_id', householdId)
    .eq('is_group', true)
    .single();

  if (parentError) {
    throw new Error(parentError.message);
  }

  if (!parentCategory) {
    throw new Error('Category group not found');
  }

  const { data: sortRows, error: sortError } = await supabase
    .from('categories')
    .select('sort_order')
    .eq('household_id', householdId)
    .order('sort_order', { ascending: false })
    .limit(1);

  if (sortError) {
    throw new Error(sortError.message);
  }

  const nextSortOrder = Number(sortRows?.[0]?.sort_order ?? 0) + 10;
  const { data: category, error } = await supabase
    .from('categories')
    .insert({
      user_id: userId,
      household_id: householdId,
      name,
      color: parentCategory.color,
      parent_category_id: parentCategoryId,
      group_key: parentCategory.group_key,
      default_monthly_budget_cents: amountCents,
      ...rolloverSettings,
      is_income: Boolean(parentCategory.is_income),
      sort_order: nextSortOrder,
    })
    .select('id')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  const { error: periodError } = await supabase.from('category_budget_periods').insert({
    household_id: householdId,
    category_id: category.id,
    year,
    start_month: startMonth,
    amount_cents: amountCents,
  });

  if (periodError) {
    throw new Error(periodError.message);
  }

  const { error: layoutPeriodError } = await supabase.from('category_layout_periods').insert({
    household_id: householdId,
    category_id: category.id,
    parent_category_id: parentCategoryId,
    start_year: year,
    start_month: startMonth,
    sort_order: nextSortOrder,
    is_visible: true,
  });

  if (layoutPeriodError) {
    throw new Error(layoutPeriodError.message);
  }

  revalidateSettingsPaths();
}

async function setIncomeReviewDismissed(formData: FormData, dismissed: boolean) {
  const householdId = getRequiredString(formData, 'householdId');
  const ids = [...new Set(formData.getAll('transactionId').filter((id): id is string => typeof id === 'string' && Boolean(id)))];
  if (!ids.length) return;
  await getCurrentUserId();
  const supabase = await createServerSupabaseClient();
  const household = await getCurrentHousehold(supabase);
  if (household?.id !== householdId) throw new Error('Household not found');
  const { error } = await supabase.rpc('set_income_review_dismissed', {
    target_household_id: householdId, target_transaction_ids: ids, dismissed,
  });
  if (error) throw new Error(error.message);
  revalidatePath('/settings');
}

export async function dismissIncomeDeposits(formData: FormData) {
  await setIncomeReviewDismissed(formData, true);
}

export async function restoreIncomeDeposits(formData: FormData) {
  await setIncomeReviewDismissed(formData, false);
}

export async function labelIncomeDeposits(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const sourceName = getOptionalString(formData, 'sourceName');
  const categoryId = getOptionalString(formData, 'categoryId');
  const ids = formData.getAll('transactionId').filter((id): id is string => typeof id === 'string');
  if (!ids.length || (!sourceName && !categoryId)) return;
  await getCurrentUserId();
  const supabase = await createServerSupabaseClient();
  const household = await getCurrentHousehold(supabase);
  if (household?.id !== householdId) throw new Error('Household not found');

  if (categoryId) {
    const { data: category, error } = await supabase.from('categories').select('id')
      .eq('id', categoryId).eq('household_id', householdId).eq('is_group', false).maybeSingle();
    if (error) throw new Error(error.message);
    if (!category) throw new Error('Category not found');
  }

  for (let index = 0; index < ids.length; index += 100) {
    const batch = ids.slice(index, index + 100);
    const [transactions, assigned, splits] = await Promise.all([
      supabase.from('transactions').select('id, category_id, merchant_name, description')
        .eq('household_id', householdId).eq('pending', false).lt('amount_cents', 0).in('id', batch),
      supabase.from('transaction_income_sources').select('transaction_id').eq('household_id', householdId).in('transaction_id', batch),
      supabase.from('transaction_splits').select('transaction_id').in('transaction_id', batch),
    ]);
    const loadError = transactions.error ?? assigned.error ?? splits.error;
    if (loadError) throw new Error(loadError.message);
    const rows = transactions.data ?? [];

    // Only blanks are filled, so choices made since the page loaded are kept.
    if (categoryId) {
      const splitIds = new Set((splits.data ?? []).map((row) => row.transaction_id));
      const uncategorized = rows.filter((row) => !row.category_id && !splitIds.has(row.id)).map((row) => row.id);
      if (uncategorized.length) {
        const { error } = await createServiceSupabaseClient().from('transactions')
          .update({ category_id: categoryId }).eq('household_id', householdId).is('category_id', null).in('id', uncategorized);
        if (error) throw new Error(error.message);
      }
    }

    const labeled = new Set((assigned.data ?? []).map((row) => row.transaction_id));
    for (const transaction of sourceName ? rows.filter((row) => !labeled.has(row.id)) : []) {
      const { error } = await supabase.rpc('set_transaction_income_source', {
        target_household_id: householdId,
        target_transaction_id: transaction.id,
        source_name: sourceName,
        match_keys: getIncomeSourceMatchKeys(transaction.merchant_name, transaction.description),
      });
      if (error) throw new Error(error.message);
    }
  }

  revalidatePath('/settings');
  revalidatePath('/transactions');
  revalidatePath('/budget');
}

export async function createRecurringValue(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const categoryId = getOptionalString(formData, 'categoryId');
  const name = getRequiredString(formData, 'name');
  const year = getRequiredYear(formData);
  const startMonth = getRequiredMonth(formData);
  const planningInput = getRecurringPlanningInput(formData);
  const userId = await getCurrentUserId();
  const supabase = await createServerSupabaseClient();

  const { data: category, error: categoryError } = categoryId ? await supabase
    .from('categories')
    .select('id')
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', false)
    .single() : { data: null, error: null };

  if (categoryError) {
    throw new Error(categoryError.message);
  }

  if (categoryId && !category) {
    throw new Error('Category not found');
  }

  const { data: recurringValue, error } = await supabase
    .from('recurring_values')
    .insert({
      user_id: userId,
      household_id: householdId,
      category_id: categoryId,
      name,
      amount_cents: planningInput.amount_cents,
      kind: 'fixed',
      billing_frequency: planningInput.billing_frequency,
      is_active: true,
    })
    .select('id')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  const { error: periodError } = await supabase.from('recurring_value_periods').insert({
    household_id: householdId,
    recurring_value_id: recurringValue.id,
    year,
    start_month: startMonth,
    ...planningInput,
    carry_forward: true,
  });

  if (periodError) {
    throw new Error(periodError.message);
  }

  revalidateSettingsPaths();
}

export async function createRecurringFormula(formData: FormData) {
  const householdId = getRequiredString(formData, 'householdId');
  const categoryId = getRequiredString(formData, 'categoryId');
  const name = getRequiredString(formData, 'name');
  const formulaOperator = getRequiredString(formData, 'formulaOperator');
  const dependencyIds = formData
    .getAll('dependencyIds')
    .filter((value): value is string => typeof value === 'string' && Boolean(value.trim()));
  const userId = await getCurrentUserId();
  const supabase = await createServerSupabaseClient();

  if (formulaOperator !== 'sum' && formulaOperator !== 'negative_sum') {
    throw new Error('Invalid formula operator');
  }

  const { data: category, error: categoryError } = await supabase
    .from('categories')
    .select('id')
    .eq('id', categoryId)
    .eq('household_id', householdId)
    .eq('is_group', false)
    .single();

  if (categoryError) {
    throw new Error(categoryError.message);
  }

  if (!category) {
    throw new Error('Category not found');
  }

  if (dependencyIds.length > 0) {
    const { data: dependencyRows, error: dependenciesError } = await supabase
      .from('recurring_values')
      .select('id')
      .eq('household_id', householdId)
      .eq('kind', 'fixed')
      .in('id', dependencyIds);

    if (dependenciesError) {
      throw new Error(dependenciesError.message);
    }

    if ((dependencyRows ?? []).length !== dependencyIds.length) {
      throw new Error('Formula dependencies must be fixed recurring values from this household');
    }
  }

  const { data: recurringValue, error } = await supabase
    .from('recurring_values')
    .insert({
      user_id: userId,
      household_id: householdId,
      category_id: categoryId,
      name,
      amount_cents: 0,
      kind: 'formula',
      formula_operator: formulaOperator,
      billing_frequency: 'monthly',
      is_active: true,
    })
    .select('id')
    .single();

  if (error) {
    throw new Error(error.message);
  }

  if (dependencyIds.length > 0) {
    const { error: insertError } = await supabase.from('recurring_value_dependencies').insert(
      dependencyIds.map((dependencyId) => ({
        recurring_value_id: recurringValue.id,
        depends_on_recurring_value_id: dependencyId,
      }))
    );

    if (insertError) {
      throw new Error(insertError.message);
    }
  }

  revalidateSettingsPaths();
}
