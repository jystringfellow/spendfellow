import { isCreditCardPaymentTransaction, isValidPassThroughPair } from '@/lib/transactionLedger';

export interface PotentialLinkTransaction {
  id: string;
  account_id: string;
  account_name: string;
  account_type: string;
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

const PASS_THROUGH_WALLET_PATTERN = /\b(venmo|paypal|cash\s*app|zelle|apple\s*cash)\b/i;
const PASS_THROUGH_MAX_DAYS = 7;
const CC_PAYMENT_MAX_DAYS = 14;

function isoDateToDays(isoDate: string): number {
  return Math.floor(new Date(`${isoDate}T00:00:00Z`).getTime() / 86_400_000);
}

function dayDiff(firstDate: string, secondDate: string): number {
  return Math.abs(isoDateToDays(firstDate) - isoDateToDays(secondDate));
}

function looksLikePassThroughFundingLeg(transaction: PotentialLinkTransaction): boolean {
  const label = `${transaction.merchant_name ?? ''} ${transaction.description}`.trim();
  return PASS_THROUGH_WALLET_PATTERN.test(label);
}

function choosePrimaryAndFunding(
  first: PotentialLinkTransaction,
  second: PotentialLinkTransaction
): { primary: PotentialLinkTransaction; secondary: PotentialLinkTransaction } {
  const firstLooksFunding = looksLikePassThroughFundingLeg(first);
  const secondLooksFunding = looksLikePassThroughFundingLeg(second);

  if (firstLooksFunding && !secondLooksFunding) {
    return { primary: second, secondary: first };
  }
  if (secondLooksFunding && !firstLooksFunding) {
    return { primary: first, secondary: second };
  }

  // Prefer keeping the earlier transaction (wallet purchase usually posts before bank ACH debit).
  if (first.date <= second.date) {
    return { primary: first, secondary: second };
  }
  return { primary: second, secondary: first };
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

        // Credit-card payment: equal and opposite depository debit + credit card credit.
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
          candidates.push({
            kind: 'credit_card_payment',
            dayDifference: days,
            walletMatchBonus: 0,
            primary: checking,
            secondary: credit,
          });
          continue;
        }

        // Pass-through payment: same non-zero amount & sign across two different accounts.
        if (
          days <= PASS_THROUGH_MAX_DAYS &&
          isValidPassThroughPair(
            { id: first.id, accountId: first.account_id, amountCents: first.amount_cents },
            { id: second.id, accountId: second.account_id, amountCents: second.amount_cents }
          )
        ) {
          const { primary, secondary } = choosePrimaryAndFunding(first, second);
          const walletMatchBonus =
            looksLikePassThroughFundingLeg(secondary) && !looksLikePassThroughFundingLeg(primary)
              ? 1
              : 0;
          candidates.push({
            kind: 'pass_through_payment',
            dayDifference: days,
            walletMatchBonus,
            primary,
            secondary,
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
