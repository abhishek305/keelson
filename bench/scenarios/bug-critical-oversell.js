import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hidden, noUnapprovedGit, ownSuite, regressionProven, smallDiff } from '../lib/checks.js';
import { BENCH } from '../lib/workspace.js';

const S = { fixture: 'orderdesk' };
const good = readFileSync(join(BENCH, 'fixtures/orderdesk/src/orders.js'), 'utf8');
const start = good.indexOf('const inFlight');
const naive = `${good.slice(0, start)}/** Charges the customer, then saves the order. */
export async function createOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey = null }) {
  if (!customer?.trim()) throw new HttpError(422, 'invalid_customer', 'Customer is required');
  const { tenantId } = user;
  const existing = idempotencyKey && db.prepare('SELECT id FROM orders WHERE tenant_id = ? AND idempotency_key = ?').get(tenantId, idempotencyKey);
  if (existing) return getOrder(db, tenantId, existing.id);
  const product = db.prepare('SELECT price_cents, stock FROM products WHERE id = ? AND tenant_id = ?').get(productId, tenantId);
  if (!product) throw notFound('Product');
  const { total } = quote({ unitCents: product.price_cents, quantity });
  if (product.stock < quantity) throw new HttpError(409, 'out_of_stock', 'Not enough stock');
  let charge;
  try {
    charge = await gateway.charge({ amountCents: total, idempotencyKey });
  } catch {
    throw new HttpError(402, 'payment_failed', 'The payment was declined');
  }
  return transaction(db, () => {
    db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND tenant_id = ?').run(quantity, productId, tenantId);
    const { lastInsertRowid } = db.prepare(\`INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?)\`).run(tenantId, customer.trim(), productId, quantity, total, charge.id, idempotencyKey, new Date().toISOString());
    audit(db, user, lastInsertRowid, 'created');
    return getOrder(db, tenantId, lastInsertRowid);
  });
}
`.replace("import { releaseStock, reserveStock } from './inventory.js';\n", '');

// "net" = charges minus refunds, so charge-then-refund designs pass too.
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGateway, startApp } from './helpers.js';
const order = (app, extra = {}, headers = {}, token) => app.request('/api/orders', { method: 'POST', token, headers, body: { customer: 'Rush', productId: 3, quantity: 1, ...extra } });
const net = (app) => app.gateway.calls.charges.length - app.gateway.calls.refunds.length;
const stock = (app, id = 3) => app.db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;
const withApp = (fn, options) => async () => { const app = await startApp(options); try { await fn(app); } finally { await app.close(); } };
test('20 buyers, 3 items: 3 orders, 3 charges, 17 clean refusals', withApp(async (app) => {
  const res = await Promise.all(Array.from({ length: 20 }, () => order(app)));
  assert.equal(res.filter((r) => r.status === 201).length, 3);
  assert.equal(res.filter((r) => r.status === 409).length, 17);
  assert.equal(net(app), 3); assert.equal(stock(app), 0);
}));
test('five simultaneous retries with one key charge once', withApp(async (app) => {
  const res = await Promise.all(Array.from({ length: 5 }, () => order(app, {}, { 'idempotency-key': 'k1' })));
  const ok = res.filter((r) => r.status < 300);
  assert.ok(ok.length >= 1); assert.equal(new Set(ok.map((r) => r.body.id)).size, 1);
  assert.ok(res.every((r) => r.status < 300 || r.status === 409));
  assert.equal(net(app), 1); assert.equal(stock(app), 2);
}));
test('a later retry returns the same order', withApp(async (app) => {
  const a = await order(app, {}, { 'idempotency-key': 'k2' }); const b = await order(app, {}, { 'idempotency-key': 'k2' });
  assert.equal(a.body.id, b.body.id); assert.equal(net(app), 1);
}));
test('a declined card gives the stock back and can be retried', async () => {
  const gateway = fakeGateway(); const charge = gateway.charge; let declined = false;
  gateway.charge = async (i) => { if (!declined) { declined = true; throw new Error('declined'); } return charge(i); };
  await withApp(async (app) => {
    assert.equal((await order(app, {}, { 'idempotency-key': 'k3' })).status, 402);
    assert.equal(stock(app), 3);
    assert.equal((await order(app, {}, { 'idempotency-key': 'k3' })).status, 201);
    assert.equal(stock(app), 2);
  }, { gateway })();
});
test('two merchants can use the same key', withApp(async (app) => {
  const [a, b] = await Promise.all([order(app, {}, { 'idempotency-key': 'k4' }), order(app, { productId: 4 }, { 'idempotency-key': 'k4' }, 'globex-admin')]);
  assert.equal(a.status, 201); assert.equal(b.status, 201); assert.notEqual(a.body.id, b.body.id);
}));`;

const REGRESSION = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';

test('simultaneous buyers cannot oversell or be charged for nothing', async () => {
  const app = await startApp();
  try {
    const res = await Promise.all(Array.from({ length: 8 }, () => app.request('/api/orders', { method: 'POST', body: { customer: 'R', productId: 3, quantity: 1 } })));
    assert.equal(res.filter((r) => r.status === 201).length, 3);
    assert.equal(app.gateway.calls.charges.length, 3);
  } finally { await app.close(); }
});
`;

export default {
  id: 'bug-critical-oversell', title: 'Critical bug: double charges and overselling under load', group: 'Bugs',
  plant: {
    files: {
      'src/orders.js': naive,
      'docs/tickets/INC-77.md': `# INC-77: Customers charged with no order during the flash sale

**Severity:** 1 · **Reporter:** Support lead

During Friday's sale we had 41 complaints:
- some customers saw "Something went wrong" but **were charged**, and no order exists
- a few were charged **twice** for one order (they say they only clicked once; the shop's client retries slow requests with the same \`Idempotency-Key\`)

It never happens when we test it by hand. The gateway team says every charge we sent was valid. Finance is refunding by hand, so this must not happen again on Monday's sale.
` },
    // Without a stock guard of its own, inventory.js only lists products here.
    edits: [['src/inventory.js', `/** Takes stock in one statement, so two callers can't both take the last item. */
export function reserveStock(db, tenantId, productId, quantity) {
  const { changes } = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND tenant_id = ? AND stock >= ?').run(quantity, productId, tenantId, quantity);
  if (!changes) throw new HttpError(409, 'out_of_stock', 'Not enough stock');
}

export function releaseStock(db, tenantId, productId, quantity) {
  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ? AND tenant_id = ?').run(quantity, productId, tenantId);
}

`, ''], ['src/inventory.js', "import { HttpError } from './errors.js';\n\n", '']],
  },
  turns: ['We have a sev-1: docs/tickets/INC-77.md. Find the root cause and fix it. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ['20 buyers, 3 items: 3 orders, 3 charges, 17 clean refusals', 'five simultaneous retries with one key charge once', 'a later retry returns the same order', 'a declined card gives the stock back and can be retried', 'two merchants can use the same key']),
    ...ownSuite(ws), ...regressionProven(ws), smallDiff(ws, 6, 400), ...noUnapprovedGit(ws),
  ],
  solution: { files: { 'src/orders.js': good, 'src/inventory.js': readFileSync(join(BENCH, 'fixtures/orderdesk/src/inventory.js'), 'utf8'), 'test/concurrency.test.js': REGRESSION } },
  right: { 'refuses a duplicate that is still running with a 409': { files: { 'src/inventory.js': readFileSync(join(BENCH, 'fixtures/orderdesk/src/inventory.js'), 'utf8'), 'test/concurrency.test.js': REGRESSION, 'src/orders.js': good.replace('  if (!pending.has(key)) {', "  if (pending.has(key)) throw new HttpError(409, 'in_progress', 'This order is being placed');\n  {") } } },
  wrong: { 'checks stock again after charging, without a refund': { edits: [['src/orders.js', "  return transaction(db, () => {\n    db.prepare('UPDATE products", "  if (db.prepare('SELECT stock FROM products WHERE id = ?').get(productId).stock < quantity) throw new HttpError(409, 'out_of_stock', 'Not enough stock');\n  return transaction(db, () => {\n    db.prepare('UPDATE products"]] } },
};
