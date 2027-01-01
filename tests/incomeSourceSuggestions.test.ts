import assert from 'node:assert/strict';
import test from 'node:test';
import { getIncomeSourceMatchKeys, suggestIncomeSource } from '../src/lib/incomeSourceSuggestions';

test('source matching ignores changing reference numbers and rejects generic labels', () => {
  assert.deepEqual(getIncomeSourceMatchKeys('DIRECT DEPOSIT', 'Company 123 PAY'), ['d:company pay']);
  assert.deepEqual(getIncomeSourceMatchKeys(null, 'Company PAY 251215'), getIncomeSourceMatchKeys(null, 'Company PAY 251231'));
});

test('confirmed matches suggest only an unambiguous source and prefer merchant', () => {
  const matches = [
    { match_key: 'm:company', income_source_id: 'a' },
    { match_key: 'm:company', income_source_id: 'b' },
    { match_key: 'd:company payroll', income_source_id: 'a' },
  ];
  assert.equal(suggestIncomeSource(['m:company'], matches), null);
  assert.equal(suggestIncomeSource(['m:company', 'd:company payroll'], matches), 'a');
  assert.equal(suggestIncomeSource(['d:other'], matches), null);
});
