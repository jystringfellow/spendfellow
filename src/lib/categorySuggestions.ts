export interface CategorySuggestionCandidate {
  categoryId: string;
  count: number;
  share: number;
}

export interface CategorySuggestionSummary {
  autoFillCategoryId: string | null;
  matchedBy: 'merchant' | 'description';
  totalMatches: number;
  candidates: CategorySuggestionCandidate[];
}

export interface HistoricalCategorizedTransaction {
  merchant_name: string | null;
  description: string;
  amount_cents: number;
  category_id: string | null;
}

export interface UncategorizedSuggestionTarget {
  id: string;
  merchant_name: string | null;
  description: string;
  amount_cents: number;
}

const GENERIC_IGNORED_KEYS = new Set([
  'ach',
  'atm',
  'autopay',
  'bill pay',
  'cash',
  'check',
  'credit',
  'debit',
  'deposit',
  'direct deposit',
  'fee',
  'online',
  'payment',
  'pos',
  'purchase',
  'refund',
  'return',
  'transfer',
  'wire',
  'withdrawal',
]);

const NEVER_AUTOFILL_KEYS = new Set([
  'apple cash',
  'cash app',
  'paypal',
  'venmo',
  'zelle',
]);

const AUTOFILL_MIN_MATCHES = 2;
const AUTOFILL_MIN_SHARE = 0.85;
const MAX_CANDIDATES = 3;

export function normalizeSuggestionKey(value: string | null | undefined): string | null {
  if (!value) {
    return null;
  }

  const normalized = value
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/#\s*[a-z0-9-]+/g, ' ')
    .replace(/\b(store|loc|unit|no|num)\s*\d+\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (normalized.length < 3 || GENERIC_IGNORED_KEYS.has(normalized)) {
    return null;
  }

  return normalized;
}

function getDirection(amountCents: number): 'credit' | 'debit' {
  return amountCents < 0 ? 'credit' : 'debit';
}

interface BucketStats {
  total: number;
  countsByCategoryId: Map<string, { count: number; firstSeenIndex: number }>;
}

function recordBucket(
  buckets: Map<string, BucketStats>,
  key: string,
  categoryId: string,
  historyIndex: number
) {
  let bucket = buckets.get(key);
  if (!bucket) {
    bucket = { total: 0, countsByCategoryId: new Map() };
    buckets.set(key, bucket);
  }

  bucket.total += 1;
  const existing = bucket.countsByCategoryId.get(categoryId);
  if (existing) {
    existing.count += 1;
  } else {
    bucket.countsByCategoryId.set(categoryId, { count: 1, firstSeenIndex: historyIndex });
  }
}

function summarizeBucket(
  bucket: BucketStats,
  matchedBy: 'merchant' | 'description',
  normalizedKey: string
): CategorySuggestionSummary | null {
  if (bucket.total === 0) {
    return null;
  }

  const candidates = Array.from(bucket.countsByCategoryId.entries())
    .sort(([, left], [, right]) => {
      if (right.count !== left.count) {
        return right.count - left.count;
      }
      return left.firstSeenIndex - right.firstSeenIndex;
    })
    .slice(0, MAX_CANDIDATES)
    .map(([categoryId, stats]) => ({
      categoryId,
      count: stats.count,
      share: stats.count / bucket.total,
    }));

  if (candidates.length === 0) {
    return null;
  }

  const top = candidates[0];
  const allowAutoFill =
    !NEVER_AUTOFILL_KEYS.has(normalizedKey) &&
    bucket.total >= AUTOFILL_MIN_MATCHES &&
    top.share >= AUTOFILL_MIN_SHARE;

  return {
    autoFillCategoryId: allowAutoFill ? top.categoryId : null,
    matchedBy,
    totalMatches: bucket.total,
    candidates,
  };
}

export function buildCategorySuggestions(
  targets: UncategorizedSuggestionTarget[],
  history: HistoricalCategorizedTransaction[],
  validCategoryIds: Set<string>
): Map<string, CategorySuggestionSummary> {
  const merchantBuckets = new Map<string, BucketStats>();
  const descriptionBuckets = new Map<string, BucketStats>();

  history.forEach((row, index) => {
    if (!row.category_id || !validCategoryIds.has(row.category_id)) {
      return;
    }

    const direction = getDirection(row.amount_cents);
    const merchantKey = normalizeSuggestionKey(row.merchant_name);
    if (merchantKey) {
      recordBucket(merchantBuckets, `${direction}:${merchantKey}`, row.category_id, index);
    }

    const descriptionKey = normalizeSuggestionKey(row.description);
    if (descriptionKey) {
      recordBucket(descriptionBuckets, `${direction}:${descriptionKey}`, row.category_id, index);
    }
  });

  const suggestions = new Map<string, CategorySuggestionSummary>();

  targets.forEach((target) => {
    const direction = getDirection(target.amount_cents);
    const merchantKey = normalizeSuggestionKey(target.merchant_name);
    if (merchantKey) {
      const merchantBucket = merchantBuckets.get(`${direction}:${merchantKey}`);
      const summary = merchantBucket
        ? summarizeBucket(merchantBucket, 'merchant', merchantKey)
        : null;
      if (summary) {
        suggestions.set(target.id, summary);
        return;
      }
    }

    const descriptionKey = normalizeSuggestionKey(target.description);
    if (descriptionKey) {
      const descriptionBucket = descriptionBuckets.get(`${direction}:${descriptionKey}`);
      const summary = descriptionBucket
        ? summarizeBucket(descriptionBucket, 'description', descriptionKey)
        : null;
      if (summary) {
        suggestions.set(target.id, summary);
      }
    }
  });

  return suggestions;
}
