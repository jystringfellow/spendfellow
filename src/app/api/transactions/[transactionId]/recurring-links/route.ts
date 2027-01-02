import { NextRequest, NextResponse } from 'next/server';
import { resolveRecurringValueAmount } from '@/lib/constantPeriods';
import { getCurrentHousehold } from '@/lib/households';
import { getCoverageMonths } from '@/lib/recurringCharges';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import type { RecurringChargeLink, RecurringFrequency, RecurringValue, RecurringValuePeriod } from '@/types/database';

type RouteParams = { params: Promise<{ transactionId: string }> };

const FREQUENCIES = new Set<string>(['weekly', 'biweekly', 'twice_monthly', 'monthly', 'every_two_months', 'quarterly', 'semiannual', 'yearly']);

async function getContext(transactionId: string) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const household = await getCurrentHousehold(supabase);
  if (!household) return null;
  const { data: transaction, error } = await supabase.from('transactions_with_budget_status')
    .select('id, amount_cents, pending, merchant_name, description, date, category_id, is_budget_excluded')
    .eq('household_id', household.id).eq('id', transactionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!transaction || transaction.amount_cents <= 0 || transaction.pending) return null;
  return { supabase, household, transaction };
}

const notFound = () => NextResponse.json({ error: 'Posted expense not found.' }, { status: 404 });

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { transactionId } = await params;
  const context = await getContext(transactionId);
  if (!context) return notFound();
  const { supabase, household, transaction } = context;
  const [items, periods, links, splits, categories] = await Promise.all([
    supabase.from('recurring_values').select('*').eq('household_id', household.id).eq('kind', 'fixed')
      .eq('is_active', true).order('name'),
    supabase.from('recurring_value_periods').select('*').eq('household_id', household.id).neq('planning_role', 'none'),
    supabase.from('recurring_charge_links').select('*').eq('household_id', household.id).eq('transaction_id', transactionId),
    supabase.from('transaction_splits').select('category_id, amount_cents').eq('transaction_id', transactionId),
    supabase.from('categories').select('id, name').eq('household_id', household.id).eq('is_group', false).order('name'),
  ]);
  const error = items.error ?? periods.error ?? links.error ?? splits.error ?? categories.error;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  // Income and savings assumptions share the table but are not expenses.
  const planningIds = new Set((periods.data as RecurringValuePeriod[]).map((period) => period.recurring_value_id));
  const itemNames = new Map((items.data as RecurringValue[]).map((item) => [item.id, item.name]));
  const linkRows = links.data as RecurringChargeLink[];
  const splitRows = splits.data ?? [];
  const lines = new Map<string | null, number>();
  for (const line of splitRows.length ? splitRows : [transaction]) {
    lines.set(line.category_id, (lines.get(line.category_id) ?? 0) + line.amount_cents);
  }
  return NextResponse.json({
    excluded: transaction.is_budget_excluded,
    amountCents: transaction.amount_cents,
    suggestedName: (transaction.merchant_name || transaction.description).slice(0, 80),
    suggestedStart: transaction.date.slice(0, 7),
    items: (items.data as RecurringValue[]).filter((item) => !planningIds.has(item.id)).map(({ id, name }) => ({ id, name })),
    links: linkRows.map((link) => ({
      id: link.id, name: itemNames.get(link.recurring_value_id) ?? 'Recurring item', amountCents: link.amount_cents,
      coverageStart: link.coverage_start, coverageMonths: link.coverage_months,
    })),
    lines: [...lines].filter(([, amountCents]) => amountCents > 0).map(([categoryId, amountCents]) => ({
      categoryId,
      amountCents,
      remainingCents: splitRows.length
        ? amountCents - linkRows.filter((link) => link.category_id === categoryId).reduce((sum, link) => sum + link.amount_cents, 0)
        : transaction.amount_cents - linkRows.reduce((sum, link) => sum + link.amount_cents, 0),
    })),
    categories: categories.data,
  });
}

export async function POST(request: NextRequest, { params }: RouteParams) {
  const { transactionId } = await params;
  const context = await getContext(transactionId);
  if (!context) return notFound();
  const { supabase, household } = context;
  const body = await request.json().catch(() => null);
  const recurringValueId: string | null = typeof body?.recurringValueId === 'string' ? body.recurringValueId : null;
  if (!body || !Number.isInteger(body.amountCents) || body.amountCents <= 0 ||
      typeof body.coverageStart !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(body.coverageStart) ||
      (!recurringValueId && (typeof body.name !== 'string' || !body.name.trim() || body.name.trim().length > 80 ||
        !FREQUENCIES.has(body.frequency)))) {
    return NextResponse.json({ error: 'Check the item, amount, and start month.' }, { status: 400 });
  }

  let frequency = body.frequency as RecurringFrequency;
  if (recurringValueId) {
    const [item, periods] = await Promise.all([
      supabase.from('recurring_values').select('billing_frequency').eq('household_id', household.id)
        .eq('id', recurringValueId).maybeSingle(),
      supabase.from('recurring_value_periods').select('*').eq('household_id', household.id)
        .eq('recurring_value_id', recurringValueId),
    ]);
    const error = item.error ?? periods.error;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    if (!item.data) return NextResponse.json({ error: 'Recurring expense not found' }, { status: 404 });
    const [year, month] = body.coverageStart.split('-').map(Number);
    frequency = resolveRecurringValueAmount(recurringValueId, 0, periods.data as RecurringValuePeriod[], year, month)
      .period?.billing_frequency ?? item.data.billing_frequency;
  }

  const { error } = await supabase.rpc('link_recurring_charge', {
    target_household_id: household.id,
    target_transaction_id: transactionId,
    target_recurring_value_id: recurringValueId,
    new_item_name: recurringValueId ? null : body.name.trim(),
    new_item_frequency: recurringValueId ? null : frequency,
    new_item_category_id: recurringValueId ? null : body.newItemCategoryId || null,
    link_amount_cents: body.amountCents,
    link_category_id: body.categoryId || null,
    link_coverage_start: `${body.coverageStart}-01`,
    link_coverage_months: getCoverageMonths(frequency),
  });
  // P0001 is a rule raised by the function and is safe to show.
  if (error) return NextResponse.json(
    { error: error.code === 'P0001' ? error.message : 'Unable to link this charge.' },
    { status: error.code === 'P0001' ? 400 : 500 });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: RouteParams) {
  const { transactionId } = await params;
  const context = await getContext(transactionId);
  if (!context) return notFound();
  const linkId = request.nextUrl.searchParams.get('linkId');
  if (!linkId) return NextResponse.json({ error: 'Choose a link to remove.' }, { status: 400 });
  const { error } = await context.supabase.from('recurring_charge_links').delete()
    .eq('household_id', context.household.id).eq('transaction_id', transactionId).eq('id', linkId);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
