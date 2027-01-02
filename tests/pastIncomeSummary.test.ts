import assert from 'node:assert/strict';
import { afterEach, before, test } from 'node:test';
import { createElement } from 'react';
import { installDom } from './support/dom';

let testing: typeof import('@testing-library/react');
let PastIncomeSummary: typeof import('../src/components/settings/PastIncomeSummary').default;

before(async () => {
  installDom();
  testing = await import('@testing-library/react');
  PastIncomeSummary = (await import('../src/components/settings/PastIncomeSummary')).default;
});

afterEach(() => testing.cleanup());

test('all payer totals use recorded bank months and disclose missing spreadsheet history', () => {
  testing.render(createElement(PastIncomeSummary, {
    year: 2026,
    totals: [{ sourceId: 'regular', count: 8, totalCents: 800000 }, { sourceId: 'bonus', count: 1, totalCents: 160000 }],
    sources: [{ id: 'regular', name: 'Regular' }, { id: 'bonus', name: 'Bonus' }],
    recordedMonths: [1, 2, 3, 5, 6, 8, 9, 12],
  }));
  assert.ok(testing.screen.getByRole('columnheader', { name: 'Average over 8 recorded months' }));
  const rows = testing.screen.getAllByRole('row');
  assert.match(rows[1].textContent!, /\$1,000\.00/);
  assert.match(rows[2].textContent!, /\$200\.00/);
  assert.match(testing.screen.getByText(/Imported spreadsheet entries are not included/).textContent!, /may have incomplete history/);
});

test('does not divide by zero when no bank months are recorded', () => {
  testing.render(createElement(PastIncomeSummary, {
    year: 2026, totals: [{ sourceId: 'one', count: 1, totalCents: 10000 }],
    sources: [{ id: 'one', name: 'Payer' }], recordedMonths: [],
  }));
  assert.ok(testing.screen.getByRole('columnheader', { name: 'Average over 0 recorded months' }));
  assert.ok(testing.screen.getByText('—'));
});
