import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let userEvent: typeof import('@testing-library/user-event').default;
let IncomeSourceControl: typeof import('../src/components/transactions/IncomeSourceControl').default;

before(async () => {
  installDom();
  testing = await import('@testing-library/react');
  userEvent = (await import('@testing-library/user-event')).default;
  IncomeSourceControl = (await import('../src/components/transactions/IncomeSourceControl')).default;
});

afterEach(() => testing.cleanup());

test('a learned source remains a suggestion until explicitly saved', async () => {
  const originalFetch = globalThis.fetch;
  const calls: { method: string; body?: string }[] = [];
  globalThis.fetch = (async (_url, init) => {
    calls.push({ method: init?.method ?? 'GET', body: init?.body as string | undefined });
    return {
      ok: true,
      json: async () => ({ sources: [{ id: 'one', name: 'Example source' }], sourceId: null, suggestedId: 'one' }),
    } as Response;
  }) as typeof fetch;
  try {
    testing.render(createElement(IncomeSourceControl, { transactionId: 'transaction' }));
    const user = userEvent.setup();
    await user.click(await testing.screen.findByText('Suggested: Example source'));
    assert.equal(calls.filter((call) => call.method === 'PUT').length, 0);
    await user.click(testing.screen.getByRole('button', { name: 'Save payer' }));
    await testing.waitFor(() => assert.equal(calls.filter((call) => call.method === 'PUT').length, 1));
    assert.deepEqual(JSON.parse(calls.find((call) => call.method === 'PUT')!.body!), { name: 'Example source' });
  } finally {
    globalThis.fetch = originalFetch;
  }
});
