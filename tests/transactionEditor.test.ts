import assert from 'node:assert/strict';
import { before, beforeEach, afterEach, test } from 'node:test';
import { createElement } from 'react';
import { createRequire } from 'node:module';
import { installDom } from './support/dom';
import type { EditableTransactionRow } from '../src/components/transactions/TransactionsTable';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let TransactionsTable: typeof import('../src/components/transactions/TransactionsTable').default;
let ThemeProvider: typeof import('@mui/material/styles').ThemeProvider;
let createAppTheme: typeof import('../src/app/theme').createAppTheme;
let AppRouterContext: typeof import('next/dist/shared/lib/app-router-context.shared-runtime').AppRouterContext;
const requests: { url: string; body: Record<string, unknown> }[] = [];
const originalFetch = globalThis.fetch;
let failSave = false;
const router = { back() {}, forward() {}, refresh() {}, push() {}, replace() {}, prefetch() {}, bfcacheId: 'test' };
const categories = [
  { id: 'groceries', name: 'Groceries', is_income: false, rollover_enabled: false, rollover_start_date: null },
  { id: 'rent', name: 'Rent', is_income: false, rollover_enabled: false, rollover_start_date: null },
];
function transaction(id: string, overrides: Partial<EditableTransactionRow> = {}): EditableTransactionRow {
  return { id, user_id: 'user', household_id: 'household', account_id: 'account', category_id: 'groceries',
    plaid_transaction_id: id, plaid_environment: 'sandbox', source: 'plaid', date: '2026-11-15', amount_cents: 1200,
    merchant_name: id, description: `Description for ${id}`, pending: false, notes: null, created_at: '', updated_at: '',
    accounts: { name: 'Checking', type: 'depository', source: 'plaid' }, transaction_tag_ids: [], transaction_split_count: 0,
    transaction_splits: [], fun_money_allocations: [], budget_group: null, ...overrides };
}

before(async () => {
  installDom();
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  TransactionsTable = (await import('../src/components/transactions/TransactionsTable')).default;
  ThemeProvider = (await import('@mui/material/styles')).ThemeProvider;
  createAppTheme = (await import('../src/app/theme')).createAppTheme;
  AppRouterContext = createRequire(`${process.cwd()}/package.json`)('next/dist/shared/lib/app-router-context.shared-runtime').AppRouterContext;
});
beforeEach(() => {
  requests.length = 0; failSave = false;
  globalThis.fetch = async (url, options) => {
    // The editor reads recurring links on open; only writes and other requests are asserted.
    if (String(url).endsWith('/recurring-links') && !options?.method) {
      return new Response(JSON.stringify({ excluded: true, links: [], lines: [] }));
    }
    requests.push({ url: String(url), body: options?.body ? JSON.parse(String(options.body)) : {} });
    return new Response(JSON.stringify(failSave ? { error: 'Save failed. Try again.' } : { budget_group: null, tags: [] }), { status: failSave ? 500 : 200, headers: { 'Content-Type': 'application/json' } });
  };
});
afterEach(() => { testing.cleanup(); globalThis.fetch = originalFetch; });
function renderTable(rows = [transaction('First'), transaction('Second')]) {
  const ui = (transactions: EditableTransactionRow[]) => createElement(AppRouterContext.Provider, { value: router },
    createElement(ThemeProvider, { theme: createAppTheme('dark') }, createElement(TransactionsTable, { transactions, categories, tags: [{ id: 'tag-food', name: 'Food tag', color: null }], budgetGroups: [], accounts: [{ id: 'account', name: 'Checking', type: 'depository', source: 'plaid' }] })));
  const view = testing.render(ui(rows));
  return { ...view, user: userEvent.setup(), replaceRows: (next: EditableTransactionRow[]) => view.rerender(ui(next)) };
}

test('multiple selection never opens the row editor; bulk edits include every selected ID', async () => {
  const { user } = renderTable();
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select First' }));
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select Second' }));
  assert.equal(testing.screen.queryByRole('dialog'), null);
  assert.ok(testing.screen.getByText('2 selected'));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change category'));
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  await testing.waitFor(() => assert.equal(requests.length, 1));
  assert.deepEqual(requests[0].body.transaction_ids, ['First', 'Second']);
  assert.equal(requests[0].url, '/api/transactions/bulk');
});

test('bulk edit assigns payer for selected posted deposits', async () => {
  const { user } = renderTable([transaction('First', { amount_cents: -1200 }), transaction('Second', { amount_cents: -800 })]);
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select First' }));
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select Second' }));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change paid by'));
  await user.type(testing.screen.getByLabelText('Paid by'), 'Reimbursement');
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  await testing.waitFor(() => assert.equal(requests.length, 1));
  assert.deepEqual(requests[0].body.income_source, { name: 'Reimbursement' });
  assert.deepEqual(requests[0].body.transaction_ids, ['First', 'Second']);
});

test('bulk edit clears payer when left blank', async () => {
  const { user } = renderTable([transaction('First', { amount_cents: -1200 })]);
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select First' }));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change paid by'));
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  await testing.waitFor(() => assert.equal(requests.length, 1));
  assert.deepEqual(requests[0].body.income_source, { name: null });
});

test('bulk payer change rejects a mixed selection before sending edits', async () => {
  const { user } = renderTable([transaction('First', { amount_cents: -1200 }), transaction('Second')]);
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select First' }));
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select Second' }));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change paid by'));
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  assert.match(testing.screen.getByRole('alert').textContent!, /only be changed for posted deposits/);
  assert.equal(requests.length, 0);
});

test('rows are read-only and clicking the merchant opens the editor; Save commits the draft', async () => {
  const { user } = renderTable();
  assert.equal(testing.screen.queryByRole('textbox'), null);
  assert.equal(testing.screen.queryByRole('button', { name: 'Save' }), null);
  await user.click(testing.screen.getByText('First', { exact: true }));
  assert.ok(testing.screen.getByRole('dialog', { name: 'Edit transaction' }));
  await user.type(testing.screen.getByLabelText('Notes'), 'Test note');
  assert.equal(requests.length, 0);
  await user.click(testing.screen.getByRole('button', { name: 'Save changes' }));
  await testing.waitFor(() => assert.equal(requests[0]?.body.notes, 'Test note'));
  await testing.waitFor(() => assert.equal(testing.screen.queryByRole('dialog'), null));
});

test('Cancel protects unsaved edits and lets the person keep editing or discard', async () => {
  const { user } = renderTable();
  await user.click(testing.screen.getByRole('button', { name: 'Edit First' }));
  await user.type(testing.screen.getByLabelText('Notes'), 'Keep this');
  await user.click(testing.screen.getByRole('button', { name: 'Cancel' }));
  assert.ok(testing.screen.getByRole('dialog', { name: 'Discard unsaved changes?' }));
  await user.click(testing.screen.getByRole('button', { name: 'Keep editing' }));
  await testing.waitFor(() => assert.ok(testing.screen.getByRole('button', { name: 'Cancel' })));
  assert.equal((testing.screen.getByLabelText('Notes') as HTMLTextAreaElement).value, 'Keep this');
  await user.click(testing.screen.getByRole('button', { name: 'Cancel' }));
  await user.click(testing.screen.getByRole('button', { name: 'Discard changes' }));
  await testing.waitFor(() => assert.equal(testing.screen.queryByRole('dialog'), null));
  assert.equal(requests.length, 0);
});

test('single-row editor hides queue controls and keyboard save closes without advancing', async () => {
  const { user, replaceRows } = renderTable();
  await user.click(testing.screen.getByRole('button', { name: 'Edit First' }));
  for (const name of ['Back', 'Skip', 'Save and next']) {
    assert.equal(testing.screen.queryByRole('button', { name }), null);
  }
  assert.equal(testing.screen.queryByRole('progressbar'), null);
  await user.type(testing.screen.getByLabelText('Notes'), 'Reviewed');
  await user.keyboard('{Control>}{Enter}{/Control}');
  await testing.waitFor(() => assert.equal(requests[0]?.url, '/api/transactions/First'));
  assert.equal(requests[0].body.notes, 'Reviewed');
  replaceRows([transaction('Second')]);
  await testing.waitFor(() => assert.equal(testing.screen.queryByRole('dialog'), null));
  assert.equal(requests.length, 1);
});

test('categorization retains progress and Save and next advances the queue', async () => {
  const CategorizationModeButton = (await import('../src/components/transactions/CategorizationModeButton')).default;
  testing.render(createElement(AppRouterContext.Provider, { value: router },
    createElement(ThemeProvider, { theme: createAppTheme('dark') },
      createElement(CategorizationModeButton, { transactions: [transaction('First'), transaction('Second')], categories, tags: [], budgetGroups: [] }))));
  const user = userEvent.setup();
  await user.click(testing.screen.getByRole('button', { name: 'Categorize uncategorized (2)' }));
  assert.ok(testing.screen.getByRole('progressbar'));
  assert.ok(testing.screen.getByRole('button', { name: 'Back' }));
  assert.ok(testing.screen.getByRole('button', { name: 'Skip' }));
  await user.click(testing.screen.getByRole('button', { name: 'Save and next' }));
  await testing.waitFor(() => assert.equal(requests[0]?.url, '/api/transactions/First'));
  assert.ok(testing.screen.getByText('Second', { exact: true }));
  assert.ok(testing.screen.getByText('1 of 2 done'));
  assert.ok(testing.screen.getByRole('button', { name: 'Save and next' }));
});

test('failed saves keep the editor and draft available for retry', async () => {
  failSave = true;
  const { user } = renderTable();
  await user.click(testing.screen.getByRole('button', { name: 'Edit First' }));
  await user.type(testing.screen.getByLabelText('Notes'), 'Do not lose');
  await user.click(testing.screen.getByRole('button', { name: 'Save changes' }));
  await testing.waitFor(() => assert.ok(testing.screen.getByText('Save failed. Try again.')));
  assert.equal((testing.screen.getByLabelText('Notes') as HTMLTextAreaElement).value, 'Do not lose');
  assert.ok(testing.screen.getByRole('button', { name: 'Save changes' }));
});

test('existing split amounts, categories and tags round-trip through the editor', async () => {
  const splits = [
    { id: 'split1', amount_cents: 500, category_id: 'groceries', notes: 'Food', tag_ids: ['tag-food'] },
    { id: 'split2', amount_cents: 700, category_id: 'rent', notes: 'Other', tag_ids: [] },
  ];
  const { user } = renderTable([transaction('Split', { transaction_split_count: 2, category_id: null, transaction_splits: splits })]);
  await user.click(testing.screen.getByRole('button', { name: 'Edit Split' }));
  await user.click(testing.screen.getByRole('button', { name: 'Save changes' }));
  await testing.waitFor(() => assert.deepEqual(requests[0]?.body.splits, splits.map(({ id: _id, ...split }) => ({ ...split, tag_names: [] }))));
});


test('select-all, deselect-all and clear selection keep checkbox selection independent of editing', async () => {
  const { user } = renderTable();
  const all = testing.screen.getByRole('checkbox', { name: 'Select all transactions on this page' }) as HTMLInputElement;
  await user.click(all);
  assert.ok(testing.screen.getByText('2 selected'));
  assert.equal(testing.screen.queryByRole('dialog'), null);
  await user.click(all);
  assert.equal(all.checked, false);
  assert.equal(testing.screen.queryByRole('button', { name: 'Bulk edit' }), null);
  await user.click(all);
  await user.click(testing.screen.getByRole('button', { name: 'Clear selection' }));
  assert.equal(all.checked, false);
});

test('a failed bulk save keeps every selected transaction and the requested change', async () => {
  failSave = true;
  const { user } = renderTable();
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select all transactions on this page' }));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change category'));
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  await testing.waitFor(() => assert.ok(testing.screen.getByText('Save failed. Try again.')));
  assert.deepEqual(requests[0].body.transaction_ids, ['First', 'Second']);
  assert.equal((testing.screen.getByLabelText('Change category') as HTMLInputElement).checked, true);
  assert.ok(testing.screen.getByRole('dialog', { name: 'Bulk edit 2 transactions' }));
});


test('imported amounts remain read-only while manual transaction details stay editable', async () => {
  const { user } = renderTable([transaction('Bank'), transaction('Manual', { source: 'manual' })]);
  await user.click(testing.screen.getByRole('button', { name: 'Edit Bank' }));
  assert.equal(testing.screen.queryByLabelText('Amount'), null);
  assert.equal(testing.screen.queryByLabelText('Date'), null);
  assert.equal(testing.screen.queryByRole('button', { name: 'Edit manual details' }), null);
  await user.click(testing.screen.getByRole('button', { name: 'Cancel' }));
  await user.click(testing.screen.getByRole('button', { name: 'Edit Manual' }));
  await user.click(testing.screen.getByRole('button', { name: 'Edit manual details' }));
  assert.ok(testing.screen.getByLabelText('Amount'));
  assert.ok(testing.screen.getByLabelText('Date'));
  assert.ok(testing.screen.getByLabelText('Account'));
});

test('excluded and transfer-linked rows show exclusion badges instead of Uncategorized', () => {
  renderTable([
    transaction('Payroll', {
      category_id: null,
      budget_exclusion: {
        transaction_id: 'Payroll',
        household_id: 'household',
        reason: 'payroll_contribution',
        created_by: 'user',
        created_at: '',
      },
    }),
    transaction('Reimbursement', {
      category_id: null,
      internal_transfer_link: {
        id: 'link-1',
        counterpart: {
          id: 'hsa-debit',
          date: '2026-11-14',
          amount_cents: 1200,
          description: 'HSA reimbursement',
          merchant_name: null,
          account_name: 'HSA',
        },
      },
    }),
  ]);
  assert.ok(testing.screen.getByText('Payroll contribution'));
  assert.ok(testing.screen.getByText('Internal transfer'));
  assert.equal(testing.screen.getAllByText('Excluded').length, 2);
  assert.equal(testing.screen.queryByText('Uncategorized'), null);
});

test('bulk edit can exclude multiple transactions from budgets', async () => {
  const { user } = renderTable();
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select First' }));
  await user.click(testing.screen.getByRole('checkbox', { name: 'Select Second' }));
  await user.click(testing.screen.getByRole('button', { name: 'Bulk edit' }));
  await user.click(testing.screen.getByLabelText('Change budget exclusion'));
  await user.click(testing.screen.getByRole('button', { name: 'Apply changes' }));
  await testing.waitFor(() => assert.equal(requests.length, 1));
  assert.equal(requests[0].url, '/api/transactions/bulk');
  assert.deepEqual(requests[0].body.budget_exclusion, { reason: 'internal_transfer' });
});

test('categorization allows typing immediately, Enter to select, Enter again to save, and re-focuses category on next item', async () => {
  const CategorizationModeButton = (await import('../src/components/transactions/CategorizationModeButton')).default;
  testing.render(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        ThemeProvider,
        { theme: createAppTheme('dark') },
        createElement(CategorizationModeButton, {
          transactions: [
            transaction('First', { category_id: null }),
            transaction('Second', { category_id: null }),
          ],
          categories,
          tags: [],
          budgetGroups: [],
        })
      )
    )
  );
  const user = userEvent.setup();
  await user.click(testing.screen.getByRole('button', { name: 'Categorize uncategorized (2)' }));
  const firstInput = testing.screen.getByRole('combobox', { name: 'Transaction category' }) as HTMLInputElement;
  assert.equal(firstInput.value, '');
  assert.equal(firstInput.placeholder, 'Choose category');

  await user.type(firstInput, 'Rent');
  await testing.waitFor(() => assert.ok(testing.screen.getByRole('option', { name: 'Rent' })));
  await user.keyboard('{Enter}');
  assert.equal(firstInput.value, 'Rent');
  assert.equal(requests.length, 0);

  await user.keyboard('{Enter}');
  await testing.waitFor(() => assert.equal(requests[0]?.url, '/api/transactions/First'));
  assert.equal(requests[0]?.body.category_id, 'rent');
  assert.ok(testing.screen.getByText('Second', { exact: true }));

  await testing.waitFor(() => {
    const nextInput = testing.screen.getByRole('combobox', { name: 'Transaction category' }) as HTMLInputElement;
    assert.equal(nextInput.value, '');
    assert.equal(document.activeElement, nextInput);
  });
});

test('categorization pre-fills high-confidence suggestions for one-Enter confirm and shows chips for mixed merchants', async () => {
  const CategorizationModeButton = (await import('../src/components/transactions/CategorizationModeButton')).default;
  testing.render(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        ThemeProvider,
        { theme: createAppTheme('dark') },
        createElement(CategorizationModeButton, {
          transactions: [
            transaction('AutoSuggested', {
              category_id: null,
              category_suggestion: {
                autoFillCategoryId: 'groceries',
                matchedBy: 'merchant',
                totalMatches: 5,
                candidates: [{ categoryId: 'groceries', count: 5, share: 1 }],
              },
            }),
            transaction('MixedMerchant', {
              category_id: null,
              category_suggestion: {
                autoFillCategoryId: null,
                matchedBy: 'merchant',
                totalMatches: 6,
                candidates: [
                  { categoryId: 'groceries', count: 4, share: 4 / 6 },
                  { categoryId: 'rent', count: 2, share: 2 / 6 },
                ],
              },
            }),
          ],
          categories,
          tags: [],
          budgetGroups: [],
        })
      )
    )
  );
  const user = userEvent.setup();
  await user.click(testing.screen.getByRole('button', { name: 'Categorize uncategorized (2)' }));

  const autoInput = testing.screen.getByRole('combobox', { name: 'Transaction category' }) as HTMLInputElement;
  assert.equal(autoInput.value, 'Groceries');
  assert.ok(testing.screen.getByText(/Suggested from 5 past transactions/i));

  autoInput.focus();
  await user.keyboard('{Enter}');
  await testing.waitFor(() => assert.equal(requests[0]?.url, '/api/transactions/AutoSuggested'));
  assert.equal(requests[0]?.body.category_id, 'groceries');

  await testing.waitFor(() => assert.ok(testing.screen.getByText('MixedMerchant', { exact: true })));
  const mixedInput = testing.screen.getByRole('combobox', { name: 'Transaction category' }) as HTMLInputElement;
  assert.equal(mixedInput.value, '');
  await user.click(testing.screen.getByRole('button', { name: 'Rent · 2×' }));
  assert.equal(mixedInput.value, 'Rent');
});

test('budget group picker supports typing to filter existing groups and creating a new group inline', async () => {
  const CategorizationModeButton = (await import('../src/components/transactions/CategorizationModeButton')).default;
  testing.render(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        ThemeProvider,
        { theme: createAppTheme('dark') },
        createElement(CategorizationModeButton, {
          transactions: [
            transaction('TripExpense', { category_id: 'groceries' }),
            transaction('NewGroupExpense', { category_id: 'groceries' }),
          ],
          categories,
          tags: [],
          budgetGroups: [
            { id: 'group-trip', name: 'Spring Trip' },
            { id: 'group-home', name: 'Home Project' },
          ],
        })
      )
    )
  );
  const user = userEvent.setup();
  await user.click(testing.screen.getByRole('button', { name: 'Categorize uncategorized (2)' }));

  const groupInput = testing.screen.getByRole('combobox', { name: 'Budget group' }) as HTMLInputElement;
  assert.equal(groupInput.value, '');

  // Type to match an existing budget group, Enter to select, Enter again to save & advance.
  await user.type(groupInput, 'spr');
  await testing.waitFor(() => assert.ok(testing.screen.getByRole('option', { name: 'Spring Trip' })));
  await user.keyboard('{Enter}');
  assert.equal(groupInput.value, 'Spring Trip');
  assert.equal(requests.length, 0);

  await user.keyboard('{Enter}');
  await testing.waitFor(() => assert.equal(requests[0]?.url, '/api/transactions/TripExpense'));
  assert.equal(requests[0]?.body.budget_group_id, 'group-trip');
  assert.equal(requests[0]?.body.budget_group_name, null);

  // On the next transaction, type a brand-new budget group and create it inline.
  await testing.waitFor(() => assert.ok(testing.screen.getByText('NewGroupExpense', { exact: true })));
  const nextGroupInput = testing.screen.getByRole('combobox', { name: 'Budget group' }) as HTMLInputElement;
  await user.type(nextGroupInput, 'Summer Roadtrip');
  await testing.waitFor(() => assert.ok(testing.screen.getByText('Create “Summer Roadtrip”')));
  await user.click(testing.screen.getByText('Create “Summer Roadtrip”'));
  assert.equal(nextGroupInput.value, 'Summer Roadtrip');

  await user.click(testing.screen.getByRole('button', { name: 'Save and next' }));
  await testing.waitFor(() => assert.equal(requests[1]?.url, '/api/transactions/NewGroupExpense'));
  assert.equal(requests[1]?.body.budget_group_id, null);
  assert.equal(requests[1]?.body.budget_group_name, 'Summer Roadtrip');
});

test('pass-through linked rows show Excluded for funding leg and Funded via badge for primary row', () => {
  renderTable([
    transaction('CheckingFunding', {
      category_id: 'groceries',
      pass_through_link: {
        id: 'pt-1',
        role: 'funding',
        counterpart: {
          id: 'WalletPrimary',
          date: '2026-12-01',
          amount_cents: 1200,
          description: 'Friend dinner',
          merchant_name: 'Friend dinner',
          account_name: 'Wallet',
        },
      },
    }),
    transaction('WalletPrimary', {
      category_id: 'groceries',
      pass_through_link: {
        id: 'pt-1',
        role: 'primary',
        counterpart: {
          id: 'CheckingFunding',
          date: '2026-12-02',
          amount_cents: 1200,
          description: 'Venmo',
          merchant_name: 'Venmo',
          account_name: 'Checking',
        },
      },
    }),
  ]);
  assert.ok(testing.screen.getByText('Pass-through funding'));
  assert.ok(testing.screen.getByText('Funded via Checking'));
  assert.equal(testing.screen.getAllByText('Excluded').length, 1);
  assert.equal(testing.screen.getAllByText('Groceries').length, 1);
});

test('PotentialLinksButton lets users review and link pass-through duplicates and CC payments', async () => {
  const PotentialLinksButton = (await import('../src/components/transactions/PotentialLinksButton')).default;
  testing.render(
    createElement(
      AppRouterContext.Provider,
      { value: router },
      createElement(
        ThemeProvider,
        { theme: createAppTheme('dark') },
        createElement(PotentialLinksButton, {
          pairs: [
            {
              id: 'pass_through_payment:wallet-1:checking-1',
              kind: 'pass_through_payment',
              dayDifference: 1,
              bothCategorized: true,
              primary: {
                id: 'wallet-1',
                account_id: 'wallet',
                account_name: 'Wallet',
                account_type: 'depository',
                date: '2026-12-01',
                amount_cents: 10_000,
                merchant_name: 'Preschool Fee',
                description: 'Preschool waitlist',
                category_id: 'groceries',
                category_name: 'Groceries',
                pending: false,
              },
              secondary: {
                id: 'checking-1',
                account_id: 'checking',
                account_name: 'Checking',
                account_type: 'depository',
                date: '2026-12-02',
                amount_cents: 10_000,
                merchant_name: 'Venmo',
                description: 'VENMO PAYMENT',
                category_id: 'groceries',
                category_name: 'Groceries',
                pending: false,
              },
            },
          ],
        })
      )
    )
  );
  const user = userEvent.setup();
  await user.click(testing.screen.getByRole('button', { name: 'Review potential links (1)' }));
  assert.ok(testing.screen.getByText('Double-counted in budget'));
  await user.click(
    testing.screen.getByRole('button', { name: 'Keep Wallet · Exclude Checking' })
  );
  await testing.waitFor(() =>
    assert.ok(requests.some((request) => request.url === '/api/pass-through-payment-links'))
  );
  const linkRequest = requests.find((request) => request.url === '/api/pass-through-payment-links');
  assert.deepEqual(linkRequest?.body, {
    primary_transaction_id: 'wallet-1',
    funding_transaction_id: 'checking-1',
  });
});

test('single-row editor puts exclusion front and center with inferred reason and keeps bank-transfer linking optional', async () => {
  const { user } = renderTable([
    transaction('Deposit', {
      category_id: null,
      amount_cents: -5000,
      accounts: { name: 'HSA', type: 'depository', subtype: 'hsa', source: 'plaid' },
    }),
  ]);
  await user.click(testing.screen.getByRole('button', { name: 'Edit Deposit' }));
  await user.click(testing.screen.getByRole('button', { name: 'Exclude from budget' }));
  await testing.waitFor(() =>
    assert.ok(testing.screen.getByRole('dialog', { name: 'Exclude from budget' }))
  );
  assert.equal(
    requests.some((request) => request.url.startsWith('/api/internal-transfer-links')),
    false
  );
  await user.click(testing.screen.getByRole('button', { name: 'Exclude from budget' }));
  await testing.waitFor(() =>
    assert.ok(requests.some((request) => request.url === '/api/transaction-budget-exclusions'))
  );
  const exclusionRequest = requests.find(
    (request) => request.url === '/api/transaction-budget-exclusions'
  );
  assert.deepEqual(exclusionRequest?.body, {
    transaction_id: 'Deposit',
    reason: 'payroll_contribution',
  });
});
