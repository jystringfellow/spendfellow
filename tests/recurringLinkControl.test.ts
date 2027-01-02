import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let RecurringLinkControl: typeof import('../src/components/transactions/RecurringLinkControl').default;

before(async () => {
  installDom();
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  RecurringLinkControl = (await import('../src/components/transactions/RecurringLinkControl')).default;
});

afterEach(() => testing.cleanup());

test('creating an item from a charge is prefilled from the charge', async () => {
  const originalFetch = globalThis.fetch;
  const posts: string[] = [];
  globalThis.fetch = (async (_url, init) => {
    if (init?.method === 'POST') posts.push(init.body as string);
    return {
      ok: true,
      json: async () => ({
        excluded: false, amountCents: 12000, suggestedName: 'Example Club', suggestedStart: '2027-01',
        items: [], links: [], categories: [{ id: 'saved', name: 'Saved' }, { id: 'picked', name: 'Picked' }],
        lines: [{ categoryId: 'saved', amountCents: 12000, remainingCents: 12000 }],
      }),
    } as Response;
  }) as typeof fetch;
  try {
    testing.render(createElement(RecurringLinkControl, { transactionId: 'transaction', categoryId: 'picked' }));
    const user = userEvent.setup();
    await user.click(await testing.screen.findByRole('button', { name: 'Link to recurring item' }));
    await user.click(testing.screen.getByRole('button', { name: 'Link charge' }));
    await testing.waitFor(() => assert.equal(posts.length, 1));
    assert.deepEqual(JSON.parse(posts[0]), {
      name: 'Example Club', frequency: 'yearly', newItemCategoryId: 'picked',
      amountCents: 12000, categoryId: 'saved', coverageStart: '2027-01',
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
