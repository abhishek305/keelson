import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(() => app.close());

test('daily summary groups by UTC day and leaves out cancelled revenue', async () => {
  const { body } = await app.request('/api/reports/daily');
  assert.equal(body.length, 23);
  assert.equal(body[4].day, '2026-11-05');
  assert.equal(body[4].orders, 1);
  assert.equal(body[4].revenueCents, 0);
});

test('CSV has a header and one line per order', async () => {
  const { body } = await app.request('/api/reports/orders.csv');
  assert.equal(body.trim().split('\n').length, 24);
});
