import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';

test('opens an order from the list', async () => {
  const app = await openApp();
  try {
    await app.page.getByTestId('order-row').first().click();
    assert.equal(await app.page.getByTestId('detail-title').textContent(), 'Order 23');
  } finally {
    await app.close();
  }
});
