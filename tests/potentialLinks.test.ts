import assert from 'node:assert/strict';
import test from 'node:test';
import {
  findPotentialTransactionLinks,
  type PotentialLinkTransaction,
} from '../src/lib/potentialLinks';

function makeTx(
  id: string,
  overrides: Partial<PotentialLinkTransaction> = {}
): PotentialLinkTransaction {
  return {
    id,
    account_id: 'checking',
    account_name: 'Checking',
    account_type: 'depository',
    date: '2026-12-02',
    amount_cents: 10_000,
    merchant_name: null,
    description: 'Payment',
    category_id: null,
    category_name: null,
    pending: false,
    ...overrides,
  };
}

test('detects pass-through wallet duplicates, prioritizes double-counted pairs, and recommends keeping the descriptive row', () => {
  const pairs = findPotentialTransactionLinks([
    makeTx('checking-venmo', {
      account_id: 'checking',
      account_name: 'Checking',
      date: '2026-12-02',
      amount_cents: 10_000,
      merchant_name: 'Venmo',
      description: 'VENMO PAYMENT',
      category_id: 'dependents',
      category_name: 'Dependents',
    }),
    makeTx('wallet-purchase', {
      account_id: 'wallet',
      account_name: 'Wallet',
      date: '2026-12-01',
      amount_cents: 10_000,
      merchant_name: 'School Application Fee',
      description: 'Preschool waitlist',
      category_id: 'dependents',
      category_name: 'Dependents',
    }),
    makeTx('cc-checking', {
      account_id: 'checking',
      account_name: 'Checking',
      date: '2026-12-05',
      amount_cents: 50_000,
      description: 'CARD AUTOPAY',
    }),
    makeTx('cc-card', {
      account_id: 'credit-1',
      account_name: 'Rewards Card',
      account_type: 'credit',
      date: '2026-12-06',
      amount_cents: -50_000,
      description: 'PAYMENT THANK YOU',
    }),
  ]);

  assert.equal(pairs.length, 2);
  // Double-counted pair sorts first.
  assert.equal(pairs[0].kind, 'pass_through_payment');
  assert.equal(pairs[0].bothCategorized, true);
  assert.equal(pairs[0].primary.id, 'wallet-purchase');
  assert.equal(pairs[0].secondary.id, 'checking-venmo');
  assert.equal(pairs[0].dayDifference, 1);

  assert.equal(pairs[1].kind, 'credit_card_payment');
  assert.equal(pairs[1].primary.id, 'cc-checking');
  assert.equal(pairs[1].secondary.id, 'cc-card');
});

test('ignores pending rows, same-account pairs, out-of-window pairs, and avoids double-matching', () => {
  const pairs = findPotentialTransactionLinks([
    makeTx('same-acct-1', { account_id: 'checking', date: '2026-12-01', amount_cents: 2500 }),
    makeTx('same-acct-2', { account_id: 'checking', date: '2026-12-02', amount_cents: 2500 }),
    makeTx('pending-1', { account_id: 'wallet', date: '2026-12-02', amount_cents: 2500, pending: true }),
    makeTx('too-far-1', { account_id: 'checking', date: '2026-12-01', amount_cents: 3300 }),
    makeTx('too-far-2', { account_id: 'wallet', date: '2026-12-15', amount_cents: 3300 }),
    makeTx('one-to-one-a', { account_id: 'wallet', date: '2026-12-10', amount_cents: 4400, description: 'Dinner' }),
    makeTx('one-to-one-b', { account_id: 'checking', date: '2026-12-10', amount_cents: 4400, merchant_name: 'Venmo', description: 'VENMO' }),
    makeTx('one-to-one-c', { account_id: 'card-1', account_type: 'credit', date: '2026-12-12', amount_cents: 4400, description: 'Other $44 charge' }),
  ]);

  assert.equal(pairs.length, 1);
  assert.equal(pairs[0].primary.id, 'one-to-one-a');
  assert.equal(pairs[0].secondary.id, 'one-to-one-b');
});
