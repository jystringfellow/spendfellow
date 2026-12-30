import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addDaysToIsoDate,
  applyTransactionDirection,
  getBudgetExclusionReasonLabel,
  getBudgetExclusionReasonShortLabel,
  getCreditCardPaymentRoles,
  getInternalTransferRoles,
  inferDefaultBudgetExclusionReason,
  isBudgetExclusionReason,
  isCreditCardPaymentTransaction,
  isInternalTransferTransaction,
  isIsoDate,
  isPassThroughTransaction,
  isValidPassThroughPair,
  normalizeLedgerText,
} from '../src/lib/transactionLedger';

test('stores expenses as positive and income as negative ledger amounts', () => {
  assert.equal(applyTransactionDirection(2_500, 'expense'), 2_500);
  assert.equal(applyTransactionDirection(2_500, 'income'), -2_500);
  assert.equal(applyTransactionDirection(-2_500, 'expense'), 2_500);
});

test('recognizes an equal-and-opposite checking to credit-card payment', () => {
  assert.deepEqual(
    getCreditCardPaymentRoles(
      { id: 'credit-side', amountCents: -12_345, accountType: 'credit' },
      { id: 'checking-side', amountCents: 12_345, accountType: 'depository' }
    ),
    { checkingTransactionId: 'checking-side', creditTransactionId: 'credit-side' }
  );
});

test('recognizes either posted ledger side as eligible for a one-sided CC payment mark', () => {
  assert.equal(isCreditCardPaymentTransaction({ amountCents: 12_345, accountType: 'depository' }), true);
  assert.equal(isCreditCardPaymentTransaction({ amountCents: -12_345, accountType: 'credit' }), true);
  assert.equal(isCreditCardPaymentTransaction({ amountCents: -12_345, accountType: 'depository' }), false);
  assert.equal(isCreditCardPaymentTransaction({ amountCents: 12_345, accountType: 'credit' }), false);
});

test('does not allow pending transactions to be linked or marked as credit-card payments', () => {
  assert.equal(
    isCreditCardPaymentTransaction({ amountCents: 12_345, accountType: 'depository', pending: true }),
    false
  );
  assert.equal(
    getCreditCardPaymentRoles(
      { id: 'credit-side', amountCents: -12_345, accountType: 'credit', pending: true },
      { id: 'checking-side', amountCents: 12_345, accountType: 'depository', pending: false }
    ),
    null
  );
});

test('rejects mismatched amounts and incorrect account roles', () => {
  assert.equal(
    getCreditCardPaymentRoles(
      { id: 'checking', amountCents: 10_000, accountType: 'depository' },
      { id: 'credit', amountCents: -9_999, accountType: 'credit' }
    ),
    null
  );
  assert.equal(
    getCreditCardPaymentRoles(
      { id: 'checking-one', amountCents: 10_000, accountType: 'depository' },
      { id: 'checking-two', amountCents: -10_000, accountType: 'depository' }
    ),
    null
  );
});

test('normalizes ledger input and date windows', () => {
  assert.equal(normalizeLedgerText('  Farmers   Market  ', 100), 'Farmers Market');
  assert.equal(normalizeLedgerText('   ', 100), null);
  assert.equal(isIsoDate('2026-07-21'), true);
  assert.equal(isIsoDate('07/21/2026'), false);
  assert.equal(addDaysToIsoDate('2026-07-21', -14), '2026-07-07');
  assert.equal(addDaysToIsoDate('2026-07-21', 14), '2026-08-04');
});

test('recognizes equal-and-opposite internal transfers across different depository accounts', () => {
  assert.deepEqual(
    getInternalTransferRoles(
      { id: 'checking-deposit', accountId: 'checking', amountCents: -25_000, accountType: 'depository' },
      { id: 'hsa-withdrawal', accountId: 'hsa', amountCents: 25_000, accountType: 'depository' }
    ),
    { sourceTransactionId: 'hsa-withdrawal', destinationTransactionId: 'checking-deposit' }
  );
  assert.equal(
    isInternalTransferTransaction({ amountCents: -25_000, accountType: 'depository' }),
    true
  );
  assert.equal(
    isInternalTransferTransaction({ amountCents: -25_000, accountType: 'depository', pending: true }),
    false
  );
  assert.equal(
    isInternalTransferTransaction({ amountCents: -25_000, accountType: 'credit' }),
    false
  );
});

test('rejects invalid internal transfer pairs', () => {
  assert.equal(
    getInternalTransferRoles(
      { id: 'a', accountId: 'same-account', amountCents: 10_000, accountType: 'depository' },
      { id: 'b', accountId: 'same-account', amountCents: -10_000, accountType: 'depository' }
    ),
    null
  );
  assert.equal(
    getInternalTransferRoles(
      { id: 'a', accountId: 'checking', amountCents: 10_000, accountType: 'depository' },
      { id: 'b', accountId: 'card', amountCents: -10_000, accountType: 'credit' }
    ),
    null
  );
  assert.equal(
    getInternalTransferRoles(
      { id: 'a', accountId: 'checking', amountCents: 10_000, accountType: 'depository' },
      { id: 'b', accountId: 'hsa', amountCents: -9_999, accountType: 'depository' }
    ),
    null
  );
});

test('validates and labels generalized budget exclusion reasons', () => {
  assert.equal(isBudgetExclusionReason('credit_card_payment'), true);
  assert.equal(isBudgetExclusionReason('internal_transfer'), true);
  assert.equal(isBudgetExclusionReason('payroll_contribution'), true);
  assert.equal(isBudgetExclusionReason('account_growth'), true);
  assert.equal(isBudgetExclusionReason('other'), true);
  assert.equal(isBudgetExclusionReason('unknown_reason'), false);
  assert.equal(getBudgetExclusionReasonShortLabel('payroll_contribution'), 'Payroll contribution');
  assert.equal(getBudgetExclusionReasonLabel('account_growth'), 'Interest / account growth');
});

test('infers sensible default budget exclusion reasons from generic account and text cues', () => {
  assert.equal(
    inferDefaultBudgetExclusionReason({
      amountCents: -125,
      accountType: 'depository',
      accountSubtype: 'hsa',
      description: 'Monthly Interest Paid',
    }),
    'account_growth'
  );
  assert.equal(
    inferDefaultBudgetExclusionReason({
      amountCents: -25_000,
      accountType: 'depository',
      accountSubtype: 'hsa',
      description: 'Employer Contribution',
    }),
    'payroll_contribution'
  );
  assert.equal(
    inferDefaultBudgetExclusionReason({
      amountCents: -50_000,
      accountType: 'credit',
      description: 'Payment Thank You',
    }),
    'credit_card_payment'
  );
  assert.equal(
    inferDefaultBudgetExclusionReason({
      amountCents: 20_000,
      accountType: 'depository',
      accountSubtype: 'hsa',
      description: 'Online Reimbursement',
    }),
    'internal_transfer'
  );
  assert.equal(
    inferDefaultBudgetExclusionReason({
      amountCents: 4_500,
      accountType: 'credit',
      description: 'Merchant Charge',
    }),
    'other'
  );
});

test('validates same-sign, equal-amount pass-through pairs across different accounts', () => {
  assert.equal(isPassThroughTransaction({ amountCents: 10_000, pending: false }), true);
  assert.equal(isPassThroughTransaction({ amountCents: 10_000, pending: true }), false);
  assert.equal(isPassThroughTransaction({ amountCents: 0, pending: false }), false);
  assert.equal(
    isValidPassThroughPair(
      { id: 'wallet', accountId: 'acct-wallet', amountCents: 10_000 },
      { id: 'checking', accountId: 'acct-checking', amountCents: 10_000 }
    ),
    true
  );
  assert.equal(
    isValidPassThroughPair(
      { id: 'a', accountId: 'same', amountCents: 10_000 },
      { id: 'b', accountId: 'same', amountCents: 10_000 }
    ),
    false
  );
  assert.equal(
    isValidPassThroughPair(
      { id: 'a', accountId: 'acct-1', amountCents: 10_000 },
      { id: 'b', accountId: 'acct-2', amountCents: -10_000 }
    ),
    false
  );
});
