import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCategorySuggestions,
  normalizeSuggestionKey,
  type HistoricalCategorizedTransaction,
} from '../src/lib/categorySuggestions';

const validCategoryIds = new Set(['groceries', 'dining', 'rent', 'utilities', 'income']);

test('normalizes merchant and description strings by stripping store numbers and generic words', () => {
  assert.equal(normalizeSuggestionKey("Trader Joe's #142"), 'trader joe s');
  assert.equal(normalizeSuggestionKey('Market Store 098 - Main St'), 'market main st');
  assert.equal(normalizeSuggestionKey('Café René 1042'), 'cafe rene');
  assert.equal(normalizeSuggestionKey('Payment'), null);
  assert.equal(normalizeSuggestionKey('CHECK #1024'), null);
  assert.equal(normalizeSuggestionKey('AB'), null);
});

test('auto-fills when a merchant has at least 2 matches and >= 85% consistency', () => {
  const history: HistoricalCategorizedTransaction[] = [
    { merchant_name: 'Corner Market #12', description: 'CORNER MARKET', amount_cents: 4200, category_id: 'groceries' },
    { merchant_name: 'Corner Market #88', description: 'CORNER MARKET', amount_cents: 5100, category_id: 'groceries' },
    { merchant_name: 'Corner Market #12', description: 'CORNER MARKET', amount_cents: 3800, category_id: 'groceries' },
  ];

  const suggestions = buildCategorySuggestions(
    [{ id: 'tx-1', merchant_name: 'Corner Market #99', description: 'CORNER MARKET 99', amount_cents: 6000 }],
    history,
    validCategoryIds
  );

  const suggestion = suggestions.get('tx-1');
  assert.ok(suggestion);
  assert.equal(suggestion.autoFillCategoryId, 'groceries');
  assert.equal(suggestion.matchedBy, 'merchant');
  assert.equal(suggestion.totalMatches, 3);
  assert.deepEqual(suggestion.candidates, [{ categoryId: 'groceries', count: 3, share: 1 }]);
});

test('suggests chips without auto-filling for mixed merchants, single matches, and payment rails', () => {
  const history: HistoricalCategorizedTransaction[] = [
    { merchant_name: 'Big Box Store', description: 'BIG BOX', amount_cents: 5000, category_id: 'groceries' },
    { merchant_name: 'Big Box Store', description: 'BIG BOX', amount_cents: 3000, category_id: 'groceries' },
    { merchant_name: 'Big Box Store', description: 'BIG BOX', amount_cents: 2500, category_id: 'dining' },
    { merchant_name: 'One Off Cafe', description: 'ONE OFF', amount_cents: 1200, category_id: 'dining' },
    { merchant_name: 'Venmo', description: 'VENMO PAYMENT', amount_cents: 4000, category_id: 'dining' },
    { merchant_name: 'Venmo', description: 'VENMO PAYMENT', amount_cents: 3500, category_id: 'dining' },
  ];

  const suggestions = buildCategorySuggestions(
    [
      { id: 'mixed', merchant_name: 'Big Box Store', description: 'BIG BOX', amount_cents: 4500 },
      { id: 'single', merchant_name: 'One Off Cafe', description: 'ONE OFF', amount_cents: 900 },
      { id: 'rail', merchant_name: 'Venmo', description: 'VENMO PAYMENT', amount_cents: 2000 },
    ],
    history,
    validCategoryIds
  );

  assert.equal(suggestions.get('mixed')?.autoFillCategoryId, null);
  assert.deepEqual(
    suggestions.get('mixed')?.candidates.map((candidate) => candidate.categoryId),
    ['groceries', 'dining']
  );

  assert.equal(suggestions.get('single')?.autoFillCategoryId, null);
  assert.deepEqual(
    suggestions.get('single')?.candidates.map((candidate) => candidate.categoryId),
    ['dining']
  );

  assert.equal(suggestions.get('rail')?.autoFillCategoryId, null);
  assert.deepEqual(
    suggestions.get('rail')?.candidates.map((candidate) => candidate.categoryId),
    ['dining']
  );
});

test('respects debit vs credit direction, falls back to description, and ignores invalid categories', () => {
  const history: HistoricalCategorizedTransaction[] = [
    { merchant_name: null, description: 'CITY WATER UTILITY 04/2026', amount_cents: 8000, category_id: 'utilities' },
    { merchant_name: null, description: 'CITY WATER UTILITY 05/2026', amount_cents: 8200, category_id: 'utilities' },
    { merchant_name: 'Old Store', description: 'OLD STORE', amount_cents: 2000, category_id: 'deleted-category' },
  ];

  const suggestions = buildCategorySuggestions(
    [
      { id: 'utility-debit', merchant_name: null, description: 'CITY WATER UTILITY 06/2026', amount_cents: 8100 },
      { id: 'utility-credit', merchant_name: null, description: 'CITY WATER UTILITY 06/2026', amount_cents: -8100 },
      { id: 'deleted-cat', merchant_name: 'Old Store', description: 'OLD STORE', amount_cents: 2000 },
    ],
    history,
    validCategoryIds
  );

  assert.equal(suggestions.get('utility-debit')?.autoFillCategoryId, 'utilities');
  assert.equal(suggestions.get('utility-debit')?.matchedBy, 'description');
  assert.equal(suggestions.get('utility-credit'), undefined);
  assert.equal(suggestions.get('deleted-cat'), undefined);
});
