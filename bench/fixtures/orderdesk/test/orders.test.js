import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { startApp } from './helpers.js';

let app;
before(async () => { app = await startApp(); });
after(() => app.close());

test('lists only the caller\'s orders, newest first', async () => {
  const { body } = await app.request('/api/orders');
  assert.equal(body.total, 23);
  assert.equal(body.items.length, 10);
  assert.ok(body.items[0].id > body.items[1].id);
});

test('filters by status and customer', async () => {
  const { body } = await app.request('/api/orders?status=delivered&q=yuki');
  assert.ok(body.total > 0);
  assert.ok(body.items.every((o) => o.status === 'delivered' && o.customer.startsWith('Yuki')));
});

test('another tenant\'s order is a 404', async () => {
  assert.equal((await app.request('/api/orders/1', { token: 'globex-admin' })).status, 404);
});

test('creates an order, charges once and takes stock', async () => {
  const res = await app.request('/api/orders', { method: 'POST', body: { customer: 'New Buyer', productId: 1, quantity: 2 } });
  assert.equal(res.status, 201);
  assert.equal(res.body.totalCents, 25800);
  assert.equal(app.gateway.calls.charges.length, 1);
  assert.equal(app.db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 38);
});

test('viewers cannot create orders', async () => {
  const res = await app.request('/api/orders', { token: 'acme-viewer', method: 'POST', body: { customer: 'X', productId: 1, quantity: 1 } });
  assert.equal(res.status, 403);
});

test('notes belong to their order', async () => {
  await app.request('/api/orders/1/notes', { method: 'POST', body: { body: 'Leave at the door' } });
  const { body } = await app.request('/api/orders/1/notes');
  assert.equal(body[0].body, 'Leave at the door');
});
