import type { TransactionBudgetExclusionReason } from '@/types/database';

export type TransactionDirection = 'expense' | 'income';

export const TRANSACTION_BUDGET_EXCLUSION_REASONS: {
  value: TransactionBudgetExclusionReason;
  label: string;
  shortLabel: string;
  description: string;
}[] = [
  {
    value: 'credit_card_payment',
    label: 'Credit card payment',
    shortLabel: 'CC payment',
    description: 'Paying off a credit card balance from a bank account.',
  },
  {
    value: 'internal_transfer',
    label: 'Internal transfer / reimbursement',
    shortLabel: 'Internal transfer',
    description: 'Moving money between your own accounts, including HSA reimbursements.',
  },
  {
    value: 'payroll_contribution',
    label: 'Payroll / employer contribution',
    shortLabel: 'Payroll contribution',
    description: 'Pre-tax or employer deposits (such as HSA payroll contributions).',
  },
  {
    value: 'account_growth',
    label: 'Interest / account growth',
    shortLabel: 'Account growth',
    description: 'Interest, dividends, or growth that is not spendable cash flow.',
  },
  {
    value: 'other',
    label: 'Other non-budget transaction',
    shortLabel: 'Excluded',
    description: 'Any other transaction you want to keep in the ledger but omit from budgets.',
  },
];

export function isBudgetExclusionReason(value: unknown): value is TransactionBudgetExclusionReason {
  return TRANSACTION_BUDGET_EXCLUSION_REASONS.some((option) => option.value === value);
}

export function getBudgetExclusionReasonLabel(reason: TransactionBudgetExclusionReason): string {
  return (
    TRANSACTION_BUDGET_EXCLUSION_REASONS.find((option) => option.value === reason)?.label ??
    'Excluded from budget'
  );
}

export function getBudgetExclusionReasonShortLabel(reason: TransactionBudgetExclusionReason): string {
  return (
    TRANSACTION_BUDGET_EXCLUSION_REASONS.find((option) => option.value === reason)?.shortLabel ??
    'Excluded'
  );
}

export function inferDefaultBudgetExclusionReason(transaction: {
  amountCents: number;
  accountType?: string | null;
  accountSubtype?: string | null;
  description?: string | null;
  merchantName?: string | null;
}): TransactionBudgetExclusionReason {
  const text = `${transaction.merchantName ?? ''} ${transaction.description ?? ''}`.toLowerCase();
  if (/\b(interest|dividend|yield|apy)\b/.test(text)) {
    return 'account_growth';
  }

  if (transaction.accountType === 'credit' && transaction.amountCents < 0) {
    return 'credit_card_payment';
  }

  if (
    transaction.accountType === 'depository' &&
    transaction.accountSubtype?.toLowerCase() === 'hsa' &&
    transaction.amountCents < 0
  ) {
    return 'payroll_contribution';
  }

  if (transaction.accountType === 'depository') {
    return 'internal_transfer';
  }

  return 'other';
}

export interface CreditCardPaymentTransactionShape {
  id: string;
  amountCents: number;
  accountType: string;
  pending?: boolean;
}

export interface InternalTransferTransactionShape {
  id: string;
  accountId: string;
  amountCents: number;
  accountType: string;
  pending?: boolean;
}

export function isCreditCardPaymentTransaction(
  transaction: Pick<CreditCardPaymentTransactionShape, 'amountCents' | 'accountType' | 'pending'>
): boolean {
  if (transaction.pending) {
    return false;
  }

  return (
    (transaction.accountType === 'depository' && transaction.amountCents > 0) ||
    (transaction.accountType === 'credit' && transaction.amountCents < 0)
  );
}

export function isInternalTransferTransaction(
  transaction: Pick<InternalTransferTransactionShape, 'amountCents' | 'accountType' | 'pending'>
): boolean {
  if (transaction.pending) {
    return false;
  }

  return transaction.accountType === 'depository' && transaction.amountCents !== 0;
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

export function normalizeLedgerText(value: unknown, maxLength: number): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value.replace(/\s+/g, ' ').trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

export function applyTransactionDirection(amountCents: number, direction: TransactionDirection): number {
  const magnitude = Math.abs(amountCents);
  return direction === 'income' ? -magnitude : magnitude;
}

export function getCreditCardPaymentRoles(
  first: CreditCardPaymentTransactionShape,
  second: CreditCardPaymentTransactionShape
): { checkingTransactionId: string; creditTransactionId: string } | null {
  const checking = [first, second].find(
    (transaction) =>
      transaction.accountType === 'depository' && isCreditCardPaymentTransaction(transaction)
  );
  const credit = [first, second].find(
    (transaction) => transaction.accountType === 'credit' && isCreditCardPaymentTransaction(transaction)
  );

  if (!checking || !credit || checking.amountCents + credit.amountCents !== 0) {
    return null;
  }

  return {
    checkingTransactionId: checking.id,
    creditTransactionId: credit.id,
  };
}

export function getInternalTransferRoles(
  first: InternalTransferTransactionShape,
  second: InternalTransferTransactionShape
): { sourceTransactionId: string; destinationTransactionId: string } | null {
  if (
    !isInternalTransferTransaction(first) ||
    !isInternalTransferTransaction(second) ||
    first.accountId === second.accountId ||
    first.amountCents + second.amountCents !== 0
  ) {
    return null;
  }

  const source = [first, second].find((transaction) => transaction.amountCents > 0);
  const destination = [first, second].find((transaction) => transaction.amountCents < 0);

  if (!source || !destination) {
    return null;
  }

  return {
    sourceTransactionId: source.id,
    destinationTransactionId: destination.id,
  };
}

export interface PassThroughTransactionShape {
  id: string;
  accountId: string;
  amountCents: number;
  pending?: boolean;
}

export function isPassThroughTransaction(
  transaction: Pick<PassThroughTransactionShape, 'amountCents' | 'pending'>
): boolean {
  return !transaction.pending && transaction.amountCents !== 0;
}

export function isValidPassThroughPair(
  primary: PassThroughTransactionShape,
  funding: PassThroughTransactionShape
): boolean {
  return (
    isPassThroughTransaction(primary) &&
    isPassThroughTransaction(funding) &&
    primary.id !== funding.id &&
    primary.accountId !== funding.accountId &&
    primary.amountCents === funding.amountCents
  );
}

export function addDaysToIsoDate(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}
