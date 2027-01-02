import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { summarizePastIncome, type PastDeposit } from '../src/lib/pastIncome';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let IncomeReview: typeof import('../src/components/settings/IncomeReview').default;
const originalFormData = globalThis.FormData;

before(async () => {
  installDom();
  globalThis.FormData = window.FormData;
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  IncomeReview = (await import('../src/components/settings/IncomeReview')).default;
});

afterEach(() => {
  testing.cleanup();
  globalThis.FormData = originalFormData;
});

test('dismiss and restore submit only selected deposits without applying labels', async () => {
  const deposit = (id: string, date: string): PastDeposit => ({
    id, date, account_id: 'a', category_id: null, has_splits: false, amount_cents: -1000,
    merchant_name: 'Example', description: 'Deposit',
  });
  const review = summarizePastIncome([deposit('one', '2026-03-01'), deposit('two', '2026-03-02')], new Map(), false).review;
  const calls: { action: string; ids: FormDataEntryValue[] }[] = [];
  const capture = (action: string) => async (data: FormData) => {
    calls.push({ action, ids: data.getAll('transactionId') });
  };
  testing.render(createElement(IncomeReview, {
    householdId: 'h', year: 2026, review, dismissedDeposits: [deposit('three', '2026-03-03')],
    sources: [], incomeCategories: [], labelAction: capture('label'),
    dismissAction: capture('dismiss'), restoreAction: capture('restore'),
  }));
  const user = userEvent.setup();
  await user.click(testing.screen.getByText('Choose deposits'));
  await user.click(testing.screen.getByRole('checkbox', { name: /2026-03-01/ }));
  await user.click(testing.screen.getByRole('button', { name: 'Dismiss selected' }));
  await testing.waitFor(() => assert.deepEqual(calls, [{ action: 'dismiss', ids: ['two'] }]));
  await user.click(testing.screen.getByText('Dismissed from review (1)'));
  const restore = testing.screen.getByRole('checkbox', { name: /2026-03-03/ }) as HTMLInputElement;
  assert.equal(restore.checked, false);
  await user.click(restore);
  await user.click(testing.screen.getByRole('button', { name: 'Restore selected' }));
  await testing.waitFor(() => assert.deepEqual(calls[1], { action: 'restore', ids: ['three'] }));
});
