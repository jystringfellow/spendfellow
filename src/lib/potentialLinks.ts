import { isCreditCardPaymentTransaction, isValidPassThroughPair } from '@/lib/transactionLedger';

export interface PotentialLinkTransaction {
  id: string;
  account_id: string;
  account_name: string;
  account_type: string;
  account_official_name?: string | null;
  account_institution_name?: string | null;
  date: string;
  amount_cents: number;
  merchant_name: string | null;
  description: string;
  category_id: string | null;
  category_name: string | null;
  pending: boolean;
}

export type PotentialLinkKind = 'pass_through_payment' | 'credit_card_payment';

export interface PotentialLinkPair {
  id: string;
  kind: PotentialLinkKind;
  dayDifference: number;
  bothCategorized: boolean;
  /** For pass-through pairs, the recommended transaction to keep in budgets. */
  primary: PotentialLinkTransaction;
  /** For pass-through pairs, the recommended funding leg to exclude. For CC payments, the credit side. */
  secondary: PotentialLinkTransaction;
}

const PASS_THROUGH_PROVIDERS: Array<{ id: string; pattern: RegExp }> = [
  { id: 'venmo', pattern: /\bvenmo\b/i },
  { id: 'paypal', pattern: /\bpaypal\b/i },
  { id: 'cashapp', pattern: /\bcash\s*app\b|\bsqc\*/i },
  { id: 'zelle', pattern: /\bzelle\b/i },
  { id: 'apple_cash', pattern: /\bapple\s*cash\b/i },
  { id: 'klarna', pattern: /\bklarna\b/i },
  { id: 'affirm', pattern: /\baffirm\b/i },
  { id: 'afterpay', pattern: /\bafterpay\b/i },
];
const CC_PAYMENT_CUE_PATTERN =
  /\b(payment|pymt|pmt|autopay|auto[\s-]?pay|epay|bill\s*pay|thank\s*you|credit\s*c(ar)?d|card\s*svcs?|online\s*pmt|ach\s*debit|crd\s*pmt)\b/i;
const GENERIC_ACCOUNT_TOKENS = new Set([
  'the',
  'and',
  'for',
  'bank',
  'card',
  'credit',
  'debit',
  'account',
  'checking',
  'savings',
  'online',
  'shopping',
  'rewards',
  'cash',
  'visa',
  'mastercard',
  'signature',
  'platinum',
  'preferred',
  'personal',
  'business',
]);
const PASS_THROUGH_MAX_DAYS = 4;
const CC_PAYMENT_MAX_DAYS = 14;

function isoDateToDays(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00Z`).getTime() / 86_400_000);
}

function dayDiff(firstDate: string, secondDate: string): number {
  return Math.abs(isoDateToDays(firstDate) - isoDateToDays(secondDate));
}

function getTransactionText(transaction: PotentialLinkTransaction): string {
  return `${transaction.merchant_name ?? ''} ${transaction.description}`.trim();
}

function getAccountText(transaction: PotentialLinkTransaction): string {
  return `${transaction.account_institution_name ?? ''} ${transaction.account_official_name ?? ''} ${transaction.account_name}`.trim();
}

function getMentionedPassThroughProvider(transaction: PotentialLinkTransaction): string | null {
  const label = getTransactionText(transaction);
  const match = PASS_THROUGH_PROVIDERS.find((provider) => provider.pattern.test(label));
  return match?.id ?? null;
}

function getAccountPassThroughProvider(transaction: PotentialLinkTransaction): string | null {
  const label = getAccountText(transaction);
  const match = PASS_THROUGH_PROVIDERS.find((provider) => provider.pattern.test(label));
  return match?.id ?? null;
}

function matchPassThroughOrientation(
  candidatePrimary: PotentialLinkTransaction,
  candidateFunding: PotentialLinkTransaction
): { primary: PotentialLinkTransaction; secondary: PotentialLinkTransaction; confidence: number } | null {
  const fundingProvider = getMentionedPassThroughProvider(candidateFunding);
  if (!fundingProvider) {
    return null;
  }

  // Funding leg should come from the backing bank/card account, not another account at the same wallet provider.
  const fundingAccountProvider = getAccountPassThroughProvider(candidateFunding);
  if (fundingAccountProvider === fundingProvider) {
    return null;
  }

  // Best signal: the kept transaction lives on an account belonging to the exact wallet provider named on the funding leg.
  const primaryAccountProvider = getAccountPassThroughProvider(candidatePrimary);
  if (primaryAccountProvider === fundingProvider) {
    return { primary: candidatePrimary, secondary: candidateFunding, confidence: 2 };
  }

  // Fallback for manual or metadata-less wallet accounts: only match when we don't have a conflicting
  // institution name, the primary side is not a generic credit card, and the primary side itself
  // does not look like another pass-through funding debit.
  const hasKnownInstitution = Boolean(candidatePrimary.account_institution_name?.trim());
  if (
    !hasKnownInstitution &&
    candidatePrimary.account_type !== 'credit' &&
    !getMentionedPassThroughProvider(candidatePrimary)
  ) {
    return { primary: candidatePrimary, secondary: candidateFunding, confidence: 1 };
  }

  return null;
}

function matchPassThroughPair(
  first: PotentialLinkTransaction,
  second: PotentialLinkTransaction
): { primary: PotentialLinkTransaction; secondary: PotentialLinkTransaction; confidence: number } | null {
  const firstAsPrimary = matchPassThroughOrientation(first, second);
  const secondAsPrimary = matchPassThroughOrientation(second, first);

  if (firstAsPrimary && !secondAsPrimary) {
    return firstAsPrimary;
  }
  if (secondAsPrimary && !firstAsPrimary) {
    return secondAsPrimary;
  }
  if (firstAsPrimary && secondAsPrimary) {
    if (firstAsPrimary.confidence !== secondAsPrimary.confidence) {
      return firstAsPrimary.confidence > secondAsPrimary.confidence
        ? firstAsPrimary
        : secondAsPrimary;
    }
    return first.date <= second.date ? firstAsPrimary : secondAsPrimary;
  }

  return null;
}

function looksLikeCreditCardPaymentPair(
  checking: PotentialLinkTransaction,
  credit: PotentialLinkTransaction
): boolean {
  const checkingText = getTransactionText(checking);
  const creditText = getTransactionText(credit);
  if (CC_PAYMENT_CUE_PATTERN.test(checkingText) || CC_PAYMENT_CUE_PATTERN.test(creditText)) {
    return true;
  }

  const creditAccountTokens = `${credit.account_institution_name ?? ''} ${credit.account_official_name ?? ''} ${credit.account_name}`
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length >= 3 && !GENERIC_ACCOUNT_TOKENS.has(token));
  const normalizedCheckingText = checkingText.toLowerCase();

  return creditAccountTokens.some((token) => normalizedCheckingText.includes(token));
}

export function findPotentialTransactionLinks(
  transactions: PotentialLinkTransaction[]
): PotentialLinkPair[] {
  const posted = transactions.filter((transaction) => !transaction.pending && transaction.amount_cents !== 0);
  const byAbsAmount = new Map<number, PotentialLinkTransaction[]>();

  posted.forEach((transaction) => {
    const absAmount = Math.abs(transaction.amount_cents);
    const bucket = byAbsAmount.get(absAmount);
    if (bucket) {
      bucket.push(transaction);
    } else {
      byAbsAmount.set(absAmount, [transaction]);
    }
  });

  interface ScoredCandidate {
    kind: PotentialLinkKind;
    dayDifference: number;
    walletMatchBonus: number;
    primary: PotentialLinkTransaction;
    secondary: PotentialLinkTransaction;
  }

  const candidates: ScoredCandidate[] = [];

  byAbsAmount.forEach((bucket) => {
    if (bucket.length < 2) {
      return;
    }

    for (let i = 0; i < bucket.length; i += 1) {
      const first = bucket[i];
      for (let j = i + 1; j < bucket.length; j += 1) {
        const second = bucket[j];
        if (first.account_id === second.account_id) {
          continue;
        }

        const days = dayDiff(first.date, second.date);

        // Credit-card payment: equal and opposite depository debit + credit card credit with a payment cue.
        if (
          days <= CC_PAYMENT_MAX_DAYS &&
          first.amount_cents + second.amount_cents === 0 &&
          ((first.account_type === 'depository' &&
            second.account_type === 'credit' &&
            isCreditCardPaymentTransaction({ amountCents: first.amount_cents, accountType: first.account_type }) &&
            isCreditCardPaymentTransaction({ amountCents: second.amount_cents, accountType: second.account_type })) ||
            (second.account_type === 'depository' &&
              first.account_type === 'credit' &&
              isCreditCardPaymentTransaction({ amountCents: second.amount_cents, accountType: second.account_type }) &&
              isCreditCardPaymentTransaction({ amountCents: first.amount_cents, accountType: first.account_type })))
        ) {
          const checking = first.account_type === 'depository' ? first : second;
          const credit = first.account_type === 'credit' ? first : second;
          if (!looksLikeCreditCardPaymentPair(checking, credit)) {
            continue;
          }
          candidates.push({
            kind: 'credit_card_payment',
            dayDifference: days,
            walletMatchBonus: 0,
            primary: checking,
            secondary: credit,
          });
          continue;
        }

        // Pass-through payment: same non-zero amount & sign across two different accounts,
        // requiring a clear pass-through provider signal so coincidental equal amounts are never paired.
        if (
          days <= PASS_THROUGH_MAX_DAYS &&
          isValidPassThroughPair(
            { id: first.id, accountId: first.account_id, amountCents: first.amount_cents },
            { id: second.id, accountId: second.account_id, amountCents: second.amount_cents }
          )
        ) {
          const matched = matchPassThroughPair(first, second);
          if (!matched) {
            continue;
          }
          candidates.push({
            kind: 'pass_through_payment',
            dayDifference: days,
            walletMatchBonus: matched.confidence,
            primary: matched.primary,
            secondary: matched.secondary,
          });
        }
      }
    }
  });

  // Sort best matches first: wallet-funded pass-throughs, then closest dates, then newest.
  candidates.sort((left, right) => {
    if (right.walletMatchBonus !== left.walletMatchBonus) {
      return right.walletMatchBonus - left.walletMatchBonus;
    }
    if (left.dayDifference !== right.dayDifference) {
      return left.dayDifference - right.dayDifference;
    }
    return right.primary.date.localeCompare(left.primary.date);
  });

  const usedIds = new Set<string>();
  const pairs: PotentialLinkPair[] = [];

  for (const candidate of candidates) {
    if (usedIds.has(candidate.primary.id) || usedIds.has(candidate.secondary.id)) {
      continue;
    }
    usedIds.add(candidate.primary.id);
    usedIds.add(candidate.secondary.id);
    pairs.push({
      id: `${candidate.kind}:${candidate.primary.id}:${candidate.secondary.id}`,
      kind: candidate.kind,
      dayDifference: candidate.dayDifference,
      bothCategorized: Boolean(candidate.primary.category_id && candidate.secondary.category_id),
      primary: candidate.primary,
      secondary: candidate.secondary,
    });
  }

  // Sort display: double-counted pairs first, then newest date.
  pairs.sort((left, right) => {
    if (left.bothCategorized !== right.bothCategorized) {
      return left.bothCategorized ? -1 : 1;
    }
    const leftLatest = left.primary.date > left.secondary.date ? left.primary.date : left.secondary.date;
    const rightLatest = right.primary.date > right.secondary.date ? right.primary.date : right.secondary.date;
    return rightLatest.localeCompare(leftLatest);
  });

  return pairs;
}
