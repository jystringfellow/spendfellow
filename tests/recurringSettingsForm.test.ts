import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let RecurringValueDialogButton: typeof import('../src/components/settings/SettingsDialogs').RecurringValueDialogButton;

before(async () => {
  installDom();
  globalThis.FormData = window.FormData;
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  RecurringValueDialogButton = (await import('../src/components/settings/SettingsDialogs')).RecurringValueDialogButton;
});

afterEach(() => testing.cleanup());

test('variable income submits a blank annual estimate without a category', async () => {
  let submitted: FormData | undefined;
  const user = userEvent.setup();
  testing.render(createElement(RecurringValueDialogButton, {
    mode: 'add', planning: true, action: async (data: FormData) => { submitted = data; }, householdId: 'household',
    year: 2027, startMonth: 1, categories: [],
  }));
  await user.click(testing.screen.getByRole('button', { name: 'Add assumption' }));
  await user.type(testing.screen.getByRole('textbox', { name: /Name/ }), 'Variable income');
  await user.click(testing.screen.getByRole('combobox', { name: 'Use in financial plan' }));
  await user.click(testing.screen.getByRole('option', { name: 'Variable income estimate' }));
  const form = testing.screen.getByRole('button', { name: 'Save' }).closest('form');
  assert.ok(form);
  const data = new window.FormData(form);
  assert.equal(data.get('planningRole'), 'variable_income');
  assert.equal(data.get('billingFrequency'), 'yearly');
  assert.equal(data.get('amount'), '');
  assert.equal(data.get('categoryId'), '');
  await user.click(testing.screen.getByRole('button', { name: 'Save' }));
  await testing.waitFor(() => assert.ok(submitted));
  assert.ok(submitted);
  assert.equal(submitted.get('amount'), '');
});

test('resume uses the selected month and prevents resuming before the end', async () => {
  let submitted: FormData | undefined;
  const props = {
    mode: 'edit' as const, action: async () => {}, endAction: async (data: FormData) => { submitted = data; },
    householdId: 'household', year: 2027, startMonth: 3, categories: [], ended: true,
    value: {
      id: 'item', name: 'Example', category_id: null, billing_frequency: 'monthly' as const,
      effective_bill_amount_cents: 1000, effective_billing_frequency: 'monthly' as const,
      planning_role: 'none' as const, include_in_baseline: false, estimate_specified: true,
      ended_month: '2027-02-01',
    },
  };
  const user = userEvent.setup();
  const { rerender } = testing.render(createElement(RecurringValueDialogButton, props));
  await user.click(testing.screen.getByRole('button', { name: 'Actions for Example' }));
  await user.click(testing.screen.getByRole('menuitem', { name: 'Resume from Mar 2027' }));
  await testing.waitFor(() => assert.ok(submitted));
  assert.equal(submitted?.get('startMonth'), '3');
  assert.equal(submitted?.get('ended'), 'false');

  rerender(createElement(RecurringValueDialogButton, { ...props, startMonth: 1 }));
  await user.click(testing.screen.getByRole('button', { name: 'Actions for Example' }));
  assert.equal(testing.screen.getByRole('menuitem', { name: 'Select Feb 2027 or later' }).getAttribute('aria-disabled'), 'true');
});
