import { NextRequest, NextResponse } from 'next/server';
import { getCurrentHousehold } from '@/lib/households';
import { isBudgetExclusionReason } from '@/lib/transactionLedger';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import { createServiceSupabaseClient } from '@/lib/supabaseService';
import type { TransactionBudgetExclusionReason } from '@/types/database';

interface CreateExclusionPayload {
  transaction_id?: string;
  reason?: TransactionBudgetExclusionReason;
}

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => ({}))) as CreateExclusionPayload;
  if (!payload.transaction_id || !isBudgetExclusionReason(payload.reason)) {
    return NextResponse.json({ error: 'Choose a transaction and valid exclusion reason.' }, { status: 400 });
  }

  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  const household = user && !userError ? await getCurrentHousehold(supabase) : null;

  if (!user) {
    return NextResponse.json({ error: 'You must be signed in to exclude transactions.' }, { status: 401 });
  }
  if (!household) {
    return NextResponse.json({ error: 'Create a household before excluding transactions.' }, { status: 400 });
  }

  const serviceSupabase = createServiceSupabaseClient();
  const [
    { data: transaction, error: transactionError },
    { data: existingCcLinks, error: ccLinksError },
    { data: existingTransferLinks, error: transferLinksError },
    { data: existingPassThroughFundingLinks, error: passThroughLinksError },
  ] = await Promise.all([
    serviceSupabase
      .from('transactions')
      .select('id, pending')
      .eq('id', payload.transaction_id)
      .eq('household_id', household.id)
      .maybeSingle(),
    serviceSupabase
      .from('credit_card_payment_links')
      .select('id')
      .eq('household_id', household.id)
      .or(
        `checking_transaction_id.eq.${payload.transaction_id},credit_transaction_id.eq.${payload.transaction_id}`
      )
      .limit(1),
    serviceSupabase
      .from('internal_transfer_links')
      .select('id')
      .eq('household_id', household.id)
      .or(
        `source_transaction_id.eq.${payload.transaction_id},destination_transaction_id.eq.${payload.transaction_id}`
      )
      .limit(1),
    serviceSupabase
      .from('pass_through_payment_links')
      .select('id')
      .eq('household_id', household.id)
      .eq('funding_transaction_id', payload.transaction_id)
      .limit(1),
  ]);

  const lookupError =
    transactionError ?? ccLinksError ?? transferLinksError ?? passThroughLinksError;
  if (lookupError) {
    return NextResponse.json({ error: lookupError.message }, { status: 500 });
  }
  if (!transaction) {
    return NextResponse.json({ error: 'Transaction not found.' }, { status: 404 });
  }
  if (
    (existingCcLinks ?? []).length > 0 ||
    (existingTransferLinks ?? []).length > 0 ||
    (existingPassThroughFundingLinks ?? []).length > 0
  ) {
    return NextResponse.json(
      { error: 'This transaction is already part of a linked payment or transfer.' },
      { status: 409 }
    );
  }
  if (transaction.pending) {
    return NextResponse.json(
      { error: 'Only posted transactions can be excluded from the budget.' },
      { status: 400 }
    );
  }

  const { data: exclusion, error } = await serviceSupabase
    .from('transaction_budget_exclusions')
    .upsert(
      {
        transaction_id: transaction.id,
        household_id: household.id,
        reason: payload.reason,
        created_by: user.id,
      },
      { onConflict: 'transaction_id' }
    )
    .select('*')
    .single();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json({ exclusion }, { status: 201 });
}
