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
