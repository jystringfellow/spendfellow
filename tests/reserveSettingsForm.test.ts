import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let ReserveSettingsForm: typeof import('../src/components/settings/ReserveSettingsForm').default;

before(async () => {
  installDom();
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  ReserveSettingsForm = (await import('../src/components/settings/ReserveSettingsForm')).default;
});

afterEach(() => testing.cleanup());

test('reserve checkboxes preserve edits across server updates without uncontrolled warnings', async () => {
  const errors: string[] = [];
  const originalError = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); };
  try {
    const props = {
      action: async () => {},
      householdId: 'household',
      enabled: true,
      months: 12,
      groups: [{ id: 'one', name: 'Essentials' }, { id: 'two', name: 'Everyday' }],
      selectedGroupIds: ['one'],
    };
    const view = testing.render(createElement(ReserveSettingsForm, props));
    const user = userEvent.setup();
    await user.click(testing.screen.getByRole('checkbox', { name: 'Everyday' }));
    await user.click(testing.screen.getByRole('checkbox', { name: 'Enable protected reserve' }));

    view.rerender(createElement(ReserveSettingsForm, { ...props }));
    assert.equal((testing.screen.getByRole('checkbox', { name: 'Everyday' }) as HTMLInputElement).checked, true);
    assert.equal((testing.screen.getByRole('checkbox', { name: 'Enable protected reserve' }) as HTMLInputElement).checked, false);

    view.rerender(createElement(ReserveSettingsForm, { ...props, enabled: false, selectedGroupIds: ['one', 'two'] }));
    const form = testing.screen.getByRole('button', { name: 'Save reserve preferences' }).closest('form');
    assert.ok(form);
    const data = new window.FormData(form);
    assert.deepEqual(data.getAll('reserveGroupId'), ['one', 'two']);
    assert.equal(data.has('reserveEnabled'), false);
    assert.equal(errors.some((error) => error.includes('changing the default checked state')), false);
  } finally {
    console.error = originalError;
  }
});
