import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { getReservePlanning } from '../src/lib/budgetPlanning';
import { installDom } from './support/dom';
import type { Account } from '../src/types/database';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let ReserveOverview: typeof import('../src/components/settings/ReserveOverview').default;

before(async () => {
  installDom();
  Object.defineProperty(globalThis, 'self', { value: window, configurable: true });
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  ReserveOverview = (await import('../src/components/settings/ReserveOverview')).default;
});

afterEach(() => testing.cleanup());

const now = new Date('2027-01-15T12:00:00Z');
const account = (overrides: Partial<Account> = {}) => ({
  id: 'one', name: 'Account', source: 'plaid', last_balance_sync_at: '2027-01-15T00:00:00Z',
  balance_category: 'checking', is_active: true, current_balance_cents: 50000, ...overrides,
}) as Account;
const props = (accounts: Account[]) => ({
  action: async () => {}, householdId: 'household', enabled: true, months: 2,
  groups: [{ id: 'needs', name: 'Needs' }], selectedGroupIds: ['needs'], settingsValid: true,
  monthlyCents: 10000, periodLabel: 'Jan 2027', reserve: getReservePlanning(accounts, 10000, 2), now,
});

test('reserve summary expands to show settings and calculation', async () => {
  const view = testing.render(createElement(ReserveOverview, props([account()])));
  const details = view.container.querySelector('details')!;
  assert.equal(details.open, false);
  assert.match(details.querySelector('summary')!.textContent!, /Available \$300\.00.*\$200\.00 protected.*\$500\.00 net liquid/);
  assert.equal(testing.screen.queryByRole('alert'), null);
  await userEvent.setup().click(details.querySelector('summary')!);
  assert.equal(details.open, true);
  assert.ok(testing.screen.getByRole('button', { name: 'Save reserve preferences' }));
  assert.ok(testing.screen.getByRole('table', { name: 'protected reserve calculation' }));
  assert.ok(testing.screen.getByText('Planning period: Jan 2027. Current balance dates vary by account.'));
});

test('warnings remain outside collapsed details and manual balances are not marked stale', () => {
  const view = testing.render(createElement(ReserveOverview, props([account({
    current_balance_cents: null, last_balance_sync_at: null,
  })])));
  assert.equal(view.container.querySelector('details')!.open, false);
  assert.equal(testing.screen.getAllByRole('alert').length, 2);
  assert.match(testing.screen.getByText(/Capacity is unavailable/).textContent!, /balances/);
  assert.ok(testing.screen.getByText(/have not synced in the last 7 days/));

  view.rerender(createElement(ReserveOverview, props([account({
    last_balance_sync_at: '2027-01-07T12:00:00Z',
  })])));
  assert.ok(testing.screen.getByText(/have not synced in the last 7 days/));

  view.rerender(createElement(ReserveOverview, props([account({
    source: 'manual', last_balance_sync_at: null, current_balance_cents: 10000,
  })])));
  assert.equal(testing.screen.getAllByRole('alert').length, 1);
  assert.match(testing.screen.getByRole('alert').textContent!, /Reserve shortfall/);
  assert.equal(testing.screen.queryByText(/have not synced/), null);

  view.rerender(createElement(ReserveOverview, { ...props([account()]), enabled: false }));
  assert.match(view.container.querySelector('summary')!.textContent!, /Not enabled/);
  assert.equal(testing.screen.queryByRole('alert'), null);
});
