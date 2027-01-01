import { NextRequest, NextResponse } from 'next/server';
import { getIncomeSourceMatchKeys, suggestIncomeSource } from '@/lib/incomeSourceSuggestions';
import { getCurrentHousehold } from '@/lib/households';
import { createServerSupabaseClient } from '@/lib/supabaseServer';

type RouteParams = { params: Promise<{ transactionId: string }> };

async function getMatches(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, householdId: string, keys: string[]
) {
  const rows: { match_key: string; income_source_id: string }[] = [];
  let count = 0;
  do {
    const result = await supabase.from('income_source_matches').select('match_key, income_source_id', { count: 'exact' })
      .eq('household_id', householdId).in('match_key', keys)
      .order('match_key').order('income_source_id').order('transaction_id').range(rows.length, rows.length + 999);
    if (result.error) return { data: [], error: result.error };
    if (result.count === null || (!result.data?.length && rows.length < result.count)) {
      return { data: [], error: { message: 'Unable to load source suggestions.' } };
    }
    rows.push(...(result.data ?? []));
    count = result.count;
  } while (rows.length < count);
  return { data: rows, error: null };
}

async function getContext(transactionId: string) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return null;
  const household = await getCurrentHousehold(supabase);
  if (!household) return null;
  const { data: transaction, error } = await supabase.from('transactions')
    .select('id, amount_cents, pending, merchant_name, description')
    .eq('household_id', household.id).eq('id', transactionId).maybeSingle();
  if (error) throw new Error(error.message);
  if (!transaction || transaction.amount_cents >= 0 || transaction.pending) return null;
  return { supabase, household, transaction };
}

export async function GET(_request: NextRequest, { params }: RouteParams) {
  const { transactionId } = await params;
  const context = await getContext(transactionId);
  if (!context) return NextResponse.json({ error: 'Posted deposit not found.' }, { status: 404 });
  const { supabase, household, transaction } = context;
  const keys = getIncomeSourceMatchKeys(transaction.merchant_name, transaction.description);
  const [sources, assignment, matches] = await Promise.all([
    supabase.from('income_sources').select('id, name').eq('household_id', household.id).order('name'),
    supabase.from('transaction_income_sources').select('income_source_id').eq('household_id', household.id)
      .eq('transaction_id', transactionId).maybeSingle(),
    keys.length ? getMatches(supabase, household.id, keys) : Promise.resolve({ data: [], error: null }),
  ]);
  const error = sources.error ?? assignment.error ?? matches.error;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({
    sources: sources.data ?? [],
    sourceId: assignment.data?.income_source_id ?? null,
    suggestedId: suggestIncomeSource(keys, matches.data ?? []),
  });
}

export async function PUT(request: NextRequest, { params }: RouteParams) {
  const { transactionId } = await params;
  const context = await getContext(transactionId);
  if (!context) return NextResponse.json({ error: 'Posted deposit not found.' }, { status: 404 });
  const body: unknown = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || !('name' in body) ||
      (body.name !== null && typeof body.name !== 'string') ||
      (typeof body.name === 'string' && body.name.trim().length > 80)) {
    return NextResponse.json({ error: 'Enter an income source name of at most 80 characters.' }, { status: 400 });
  }
  const { supabase, household, transaction } = context;
  const { error } = await supabase.rpc('set_transaction_income_source', {
    target_household_id: household.id,
    target_transaction_id: transactionId,
    source_name: body.name?.trim() || null,
    match_keys: getIncomeSourceMatchKeys(transaction.merchant_name, transaction.description),
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true });
}
