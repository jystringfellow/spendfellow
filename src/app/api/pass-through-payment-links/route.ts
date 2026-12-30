import { NextRequest, NextResponse } from 'next/server';
import { getCurrentHousehold } from '@/lib/households';
import {
  addDaysToIsoDate,
  isPassThroughTransaction,
  isValidPassThroughPair,
} from '@/lib/transactionLedger';
import { createServerSupabaseClient } from '@/lib/supabaseServer';
import { createServiceSupabaseClient } from '@/lib/supabaseService';

interface LinkTransactionRow {
  id: string;
  household_id: string | null;
  account_id: string;
  date: string;
  amount_cents: number;
  pending: boolean;
  merchant_name: string | null;
  description: string;
  accounts: {
    name: string;
    type: string;
  } | null;
}

interface CreatePassThroughLinkPayload {
  primary_transaction_id?: string;
  funding_transaction_id?: string;
}

async function getAuthenticatedHousehold() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();
  const household = user && !userError ? await getCurrentHousehold(supabase) : null;

  return { user, household };
}

export async function GET(request: NextRequest) {
  const transactionId = request.nextUrl.searchParams.get('transactionId');
  if (!transactionId) {
    return NextResponse.json({ error: 'transactionId is required.' }, { status: 400 });
  }

  const { user, household } = await getAuthenticatedHousehold();
  if (!user) {
    return NextResponse.json({ error: 'You must be signed in to link pass-through payments.' }, { status: 401 });
  }
  if (!household) {
    return NextResponse.json({ error: 'Create a household before linking pass-through payments.' }, { status: 400 });
  }

  const serviceSupabase = createServiceSupabaseClient();
  const { data: transaction, error: transactionError } = await serviceSupabase
    .from('transactions')
    .select('id, household_id, account_id, date, amount_cents, merchant_name, description, pending, accounts(name, type)')
    .eq('id', transactionId)
    .eq('household_id', household.id)
    .maybeSingle();

  if (transactionError) {
    return NextResponse.json({ error: transactionError.message }, { status: 500 });
  }
  if (!transaction) {
    return NextResponse.json({ error: 'Transaction not found.' }, { status: 404 });
  }

  const source = transaction as unknown as LinkTransactionRow;
  if (!isPassThroughTransaction({ amountCents: source.amount_cents, pending: source.pending })) {
    return NextResponse.json({ candidates: [] });
  }

  const [
    { data: existingPassThroughLinks, error: passThroughError },
    { data: existingCcLinks, error: ccError },
    { data: existingTransferLinks, error: transferError },
  ] = await Promise.all([
    serviceSupabase
      .from('pass_through_payment_links')
      .select('id')
      .eq('household_id', household.id)
      .or(`primary_transaction_id.eq.${transactionId},funding_transaction_id.eq.${transactionId}`)
      .limit(1),
    serviceSupabase
      .from('credit_card_payment_links')
      .select('id')
      .eq('household_id', household.id)
      .or(`checking_transaction_id.eq.${transactionId},credit_transaction_id.eq.${transactionId}`)
      .limit(1),
    serviceSupabase
      .from('internal_transfer_links')
      .select('id')
      .eq('household_id', household.id)
      .or(`source_transaction_id.eq.${transactionId},destination_transaction_id.eq.${transactionId}`)
      .limit(1),
  ]);

  const existingError = passThroughError ?? ccError ?? transferError;
  if (existingError) {
    return NextResponse.json({ error: existingError.message }, { status: 500 });
  }
  if (
    (existingPassThroughLinks ?? []).length > 0 ||
    (existingCcLinks ?? []).length > 0 ||
    (existingTransferLinks ?? []).length > 0
  ) {
    return NextResponse.json({ error: 'This transaction is already linked.' }, { status: 409 });
  }

  const { data: candidateRows, error: candidatesError } = await serviceSupabase
    .from('transactions')
    .select('id, household_id, account_id, date, amount_cents, merchant_name, description, pending, accounts(name, type)')
    .eq('household_id', household.id)
    .eq('amount_cents', source.amount_cents)
    .eq('pending', false)
    .neq('id', source.id)
    .neq('account_id', source.account_id)
    .gte('date', addDaysToIsoDate(source.date, -14))
    .lte('date', addDaysToIsoDate(source.date, 14))
    .order('date', { ascending: false })
    .limit(50);

  if (candidatesError) {
    return NextResponse.json({ error: candidatesError.message }, { status: 500 });
  }

  const candidates = (candidateRows ?? []) as unknown as LinkTransactionRow[];
  const candidateIds = candidates.map((candidate) => candidate.id);
  const [
    { data: candidatePassThroughLinks, error: candidatePassThroughError },
    { data: candidateCcLinks, error: candidateCcError },
    { data: candidateTransferLinks, error: candidateTransferError },
  ] =
    candidateIds.length > 0
      ? await Promise.all([
          serviceSupabase
            .from('pass_through_payment_links')
            .select('primary_transaction_id, funding_transaction_id')
            .eq('household_id', household.id)
            .or(
              `primary_transaction_id.in.(${candidateIds.join(',')}),funding_transaction_id.in.(${candidateIds.join(',')})`
            ),
          serviceSupabase
            .from('credit_card_payment_links')
            .select('checking_transaction_id, credit_transaction_id')
            .eq('household_id', household.id)
            .or(
              `checking_transaction_id.in.(${candidateIds.join(',')}),credit_transaction_id.in.(${candidateIds.join(',')})`
            ),
          serviceSupabase
            .from('internal_transfer_links')
            .select('source_transaction_id, destination_transaction_id')
            .eq('household_id', household.id)
            .or(
              `source_transaction_id.in.(${candidateIds.join(',')}),destination_transaction_id.in.(${candidateIds.join(',')})`
            ),
        ])
      : [
          { data: [], error: null },
          { data: [], error: null },
          { data: [], error: null },
        ];

  const candidateLinksError =
    candidatePassThroughError ?? candidateCcError ?? candidateTransferError;
  if (candidateLinksError) {
    return NextResponse.json({ error: candidateLinksError.message }, { status: 500 });
  }

  const alreadyLinkedIds = new Set([
    ...(candidatePassThroughLinks ?? []).flatMap((link) => [
      link.primary_transaction_id,
      link.funding_transaction_id,
    ]),
    ...(candidateCcLinks ?? []).flatMap((link) => [
      link.checking_transaction_id,
      link.credit_transaction_id,
    ]),
    ...(candidateTransferLinks ?? []).flatMap((link) => [
      link.source_transaction_id,
      link.destination_transaction_id,
    ]),
  ]);

  return NextResponse.json({
    candidates: candidates
      .filter((candidate) => !alreadyLinkedIds.has(candidate.id))
      .map((candidate) => ({
        id: candidate.id,
        date: candidate.date,
        amount_cents: candidate.amount_cents,
        description: candidate.description,
        merchant_name: candidate.merchant_name,
        account_name: candidate.accounts?.name ?? 'Unknown account',
      })),
  });
}

export async function POST(request: NextRequest) {
  const payload = (await request.json().catch(() => ({}))) as CreatePassThroughLinkPayload;
  if (!payload.primary_transaction_id || !payload.funding_transaction_id) {
    return NextResponse.json(
      { error: 'Choose both the kept transaction and the pass-through funding transaction.' },
      { status: 400 }
    );
  }

  const { user, household } = await getAuthenticatedHousehold();
  if (!user) {
    return NextResponse.json({ error: 'You must be signed in to link pass-through payments.' }, { status: 401 });
  }
  if (!household) {
    return NextResponse.json({ error: 'Create a household before linking pass-through payments.' }, { status: 400 });
  }

  const serviceSupabase = createServiceSupabaseClient();
  const { data: transactionRows, error: transactionsError } = await serviceSupabase
    .from('transactions')
    .select('id, household_id, account_id, amount_cents, pending')
    .eq('household_id', household.id)
    .in('id', [payload.primary_transaction_id, payload.funding_transaction_id]);

  if (transactionsError) {
    return NextResponse.json({ error: transactionsError.message }, { status: 500 });
  }
  if ((transactionRows ?? []).length !== 2) {
    return NextResponse.json({ error: 'One or both transactions were not found.' }, { status: 404 });
  }

  const primaryRow = transactionRows!.find((row) => row.id === payload.primary_transaction_id);
  const fundingRow = transactionRows!.find((row) => row.id === payload.funding_transaction_id);
  if (
    !primaryRow ||
    !fundingRow ||
    !isValidPassThroughPair(
      {
        id: primaryRow.id,
        accountId: primaryRow.account_id,
        amountCents: primaryRow.amount_cents,
        pending: primaryRow.pending,
      },
      {
        id: fundingRow.id,
        accountId: fundingRow.account_id,
        amountCents: fundingRow.amount_cents,
        pending: fundingRow.pending,
      }
    )
  ) {
    return NextResponse.json(
      { error: 'Pass-through links must pair equal, same-sign posted transactions across two different accounts.' },
      { status: 400 }
    );
  }

  const { data: link, error } = await serviceSupabase
    .from('pass_through_payment_links')
    .insert({
      household_id: household.id,
      primary_transaction_id: primaryRow.id,
      funding_transaction_id: fundingRow.id,
      created_by: user.id,
    })
    .select('*')
    .single();

  if (error) {
    const message = error.code === '23505' ? 'One of these transactions is already linked.' : error.message;
    return NextResponse.json({ error: message }, { status: error.code === '23505' ? 409 : 500 });
  }

  return NextResponse.json({ link }, { status: 201 });
}
