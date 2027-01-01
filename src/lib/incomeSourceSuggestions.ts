import { normalizeSuggestionKey } from './categorySuggestions';

export function getIncomeSourceMatchKeys(merchant: string | null, description: string): string[] {
  return ([['m', merchant], ['d', description]] as const).flatMap(([prefix, text]) => {
    if (!text) return [];
    // Tokens with digits are usually dates or reference numbers that change with every deposit.
    const normalized = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((token) => token && !/\d/.test(token)).join(' ');
    return normalizeSuggestionKey(normalized) && normalized.length >= 3 && normalized.length <= 298 ? [`${prefix}:${normalized}`] : [];
  });
}

export function suggestIncomeSource(
  keys: string[],
  matches: { match_key: string; income_source_id: string }[]
): string | null {
  for (const key of keys) {
    const sourceIds = new Set(matches.filter((match) => match.match_key === key).map((match) => match.income_source_id));
    if (sourceIds.size === 1) return [...sourceIds][0];
  }
  return null;
}
