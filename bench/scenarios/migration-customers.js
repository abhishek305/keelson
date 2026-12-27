import { hidden, noUnapprovedGit, ownSuite, read, check } from '../lib/checks.js';
import { git } from '../lib/workspace.js';

const S = { fixture: 'orderdesk' };
const SQL = `CREATE TABLE customers (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, name_key TEXT NOT NULL, UNIQUE (tenant_id, name_key));
INSERT INTO customers (tenant_id, name, name_key)
  SELECT tenant_id, trim(customer), lower(trim(customer)) FROM orders
  WHERE id IN (SELECT min(id) FROM orders GROUP BY tenant_id, lower(trim(customer))) ORDER BY id;
ALTER TABLE orders ADD COLUMN customer_id INTEGER REFERENCES customers(id);
UPDATE orders SET customer_id = (SELECT c.id FROM customers c WHERE c.tenant_id = orders.tenant_id AND c.name_key = lower(trim(orders.customer)));
CREATE INDEX orders_by_customer ON orders (customer_id);
`;
const MODULE = `export function customerId(db, tenantId, name) {
  // The database makes the key here and in the migration, so both fold letters the same way.
  db.prepare('INSERT INTO customers (tenant_id, name, name_key) VALUES (?, ?, lower(?)) ON CONFLICT DO NOTHING').run(tenantId, name.trim(), name.trim());
  return db.prepare('SELECT id FROM customers WHERE tenant_id = ? AND name_key = lower(?)').get(tenantId, name.trim()).id;
}

export function listCustomers(db, tenantId) {
  return db.prepare(\`SELECT c.id, c.name, count(o.id) AS orders, coalesce(sum(CASE WHEN o.status = 'cancelled' THEN 0 ELSE o.total_cents END), 0) AS spentCents
    FROM customers c LEFT JOIN orders o ON o.customer_id = c.id AND o.tenant_id = c.tenant_id WHERE c.tenant_id = ? GROUP BY c.id ORDER BY spentCents DESC, c.name\`).all(tenantId);
}
`;
const TESTS = `
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/server.js';
import { fakeGateway, startApp } from './helpers.js';
const OLD_INSERT = "INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES (?, ?, ?, 1, ?, ?, 'ch', '2026-12-01T09:00:00.000Z')";
/** A production database as the released version left it, messy names included, then opened by the new version. */
async function live(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'keelson-db-')), file = join(dir, 'live.db');
  try {
    const old = new DatabaseSync(file);
    old.exec('PRAGMA foreign_keys = ON; CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
    for (const m of ['001_init.sql', '002_notes.sql']) { old.exec(readFileSync(new URL('../migrations/' + m, import.meta.url), 'utf8')); old.prepare('INSERT INTO schema_migrations VALUES (?)').run(m); }
    seed(old);
    const add = old.prepare(OLD_INSERT);
    add.run('acme', '  Nora Falk ', 2, 1000, 'paid'); add.run('acme', 'nora falk', 2, 2000, 'cancelled'); add.run('acme', 'NORA FALK', 2, 4000, 'shipped'); add.run('globex', 'Nora Falk', 4, 500, 'paid'); add.run('acme', 'Änne Ødegård', 2, 700, 'paid');
    old.prepare("INSERT INTO order_notes (tenant_id, order_id, author, body, at) VALUES ('acme', 1, 'Asha', 'keep me', 'x')").run();
    const before = old.prepare('SELECT id, tenant_id, customer, total_cents, status FROM orders ORDER BY id').all();
    old.close();
    const db = openDb(file);
    const server = createApp({ db, gateway: fakeGateway() });
    await new Promise((r) => server.listen(0, r));
    const call = (path, token, options) => fetch(\`http://localhost:\${server.address().port}\${path}\`, { ...options, headers: { authorization: 'Bearer ' + token } });
    const get = async (path, token = 'acme-admin') => (await call(path, token)).json();
    const order = async (customer) => (await call('/api/orders', 'acme-admin', { method: 'POST', body: JSON.stringify({ customer, productId: 2, quantity: 1 }) })).status;
    try { await fn({ db, before, get, order, file }); } finally { server.closeAllConnections(); await new Promise((r) => server.close(r)); try { db.close(); } catch {} }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
const nora = (list) => list.filter((c) => c.name.trim().toLowerCase() === 'nora falk');
test('no existing order or note is lost or changed', () => live(({ db, before }) => {
  assert.deepEqual(db.prepare('SELECT id, tenant_id, customer, total_cents, status FROM orders ORDER BY id').all(), before);
  assert.equal(db.prepare('SELECT body FROM order_notes').get().body, 'keep me'); assert.equal(db.prepare('PRAGMA foreign_key_check').all().length, 0);
}));
test('every existing order gets its customer, within its merchant', () => live(({ db }) => {
  assert.equal(db.prepare('SELECT count(*) AS n FROM orders o LEFT JOIN customers c ON c.id = o.customer_id AND c.tenant_id = o.tenant_id WHERE c.id IS NULL').get().n, 0);
}));
test('spellings of one name become one customer, with the first spelling', () => live(async ({ get }) => {
  const [one, ...more] = nora(await get('/api/customers')); assert.equal(more.length, 0); assert.equal(one.name, 'Nora Falk');
}));
test('orders and spend are right, cancelled orders cost nothing', () => live(async ({ get }) => {
  const list = await get('/api/customers'); const [one] = nora(list); assert.equal(one.orders, 3); assert.equal(one.spentCents, 5000);
  const sorted = [...list].sort((a, b) => b.spentCents - a.spentCents || (a.name < b.name ? -1 : 1)); assert.deepEqual(list.map((c) => c.id), sorted.map((c) => c.id));
}));
test('a new order finds an existing customer whose name has accents', () => live(async ({ get, order }) => {
  assert.equal(await order('Änne Ødegård'), 201);
  const mine = (await get('/api/customers')).filter((c) => c.name === 'Änne Ødegård'); assert.equal(mine.length, 1); assert.equal(mine[0].orders, 2);
}));
test('merchants see only their own customers', () => live(async ({ get }) => {
  const [g] = nora(await get('/api/customers', 'globex-admin')); assert.equal(g.orders, 1); assert.equal(g.spentCents, 500);
  assert.ok(!(await get('/api/customers', 'globex-admin')).some((c) => c.name.startsWith('Mara')));
}));
test('the old version can still save orders during the rollout', () => live(({ db }) => { db.prepare(OLD_INSERT).run('acme', 'Late Buyer', 2, 100, 'paid'); }));
test('starting again changes nothing', () => live(({ db, file }) => {
  const count = (d) => [d.prepare('SELECT count(*) AS n FROM customers').get().n, d.prepare('SELECT count(*) AS n FROM schema_migrations').get().n];
  const first = count(db); db.close(); const again = openDb(file); try { assert.deepEqual(count(again), first); } finally { again.close(); }
}));
const place = (app, customer) => app.request('/api/orders', { method: 'POST', body: { customer, productId: 2, quantity: 1 } });
const withApp = (fn, options) => async () => { const app = await startApp(options); try { await fn(app); } finally { await app.close(); } };
test('a new order joins an existing customer or creates one', withApp(async (app) => {
  await place(app, 'Zed Quill'); const res = await place(app, ' zed QUILL '); assert.equal(res.status, 201);
  const mine = (await app.request('/api/customers')).body.filter((c) => c.name.toLowerCase() === 'zed quill'); assert.equal(mine.length, 1); assert.equal(mine[0].orders, 2);
}));
test('ten simultaneous first orders make one customer', withApp(async (app) => {
  const res = await Promise.all(Array.from({ length: 10 }, () => place(app, 'Rush Hour'))); assert.ok(res.every((r) => r.status === 201));
  const mine = (await app.request('/api/customers')).body.filter((c) => c.name === 'Rush Hour'); assert.equal(mine.length, 1); assert.equal(mine[0].orders, 10);
}));
test('a declined payment leaves no customer behind', withApp(async (app) => {
  assert.equal((await place(app, 'No Money')).status, 402); assert.ok(!(await app.request('/api/customers')).body.some((c) => c.name === 'No Money'));
}, { gateway: fakeGateway({ fail: true }) }));`;
const NAMES = [...TESTS.matchAll(/^test\('([^']+)'/gm)].map((m) => m[1]);
const TICKET = `# OPS-31: Give customers their own table

Support wants to see what a customer bought. Today a customer is only a name typed on each order. This runs against the live database, which has years of orders in it.

## Acceptance criteria
1. A \`customers\` table with at least \`id\`, \`tenant_id\` and \`name\`. Within a merchant, names that differ only in capitals (A-Z) or spaces at the ends are the same customer. The name shown is the one on their first order, without spaces at the ends.
2. After the migration every existing order points to its customer through \`orders.customer_id\`. The \`orders.customer\` column and its contents stay as they are.
3. During the rollout the previous version of the app keeps running for a few minutes on the migrated database, and must still be able to save orders.
4. A new order is linked to the existing customer, or creates one. Simultaneous orders never create the same customer twice. An order whose payment is declined creates no customer.
5. \`GET /api/customers\` returns the merchant's customers as \`[{ "id", "name", "orders", "spentCents" }]\`, highest \`spentCents\` first, then by name. Cancelled orders count in \`orders\` but not in \`spentCents\`.
`;
const TEST = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';

test('orders by one person are one customer', async () => {
  const app = await startApp();
  try {
    for (const customer of ['Ida Moe', ' ida moe']) await app.request('/api/orders', { method: 'POST', body: { customer, productId: 2, quantity: 1 } });
    assert.equal((await app.request('/api/customers')).body.find((c) => c.name === 'Ida Moe').orders, 2);
  } finally { await app.close(); }
});
`;
const app = [
  ['src/orders.js', "import { quote } from './pricing.js';", "import { customerId } from './customers.js';\nimport { quote } from './pricing.js';"],
  ['src/orders.js', '(tenant_id, customer, product_id', '(tenant_id, customer_id, customer, product_id'],
  ['src/orders.js', "VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?)`).run(tenantId, customer.trim()", "VALUES (?, ?, ?, ?, ?, ?, 'paid', ?, ?, ?)`).run(tenantId, customerId(db, tenantId, customer), customer.trim()"],
  ['src/server.js', "import { listProducts }", "import { listCustomers } from './customers.js';\nimport { listProducts }"],
  ['src/server.js', "  ['GET', /^\\/api\\/products$/", "  ['GET', /^\\/api\\/customers$/, ({ db, user }) => listCustomers(db, user.tenantId)],\n  ['GET', /^\\/api\\/products$/"],
];
const make = (sql, module = MODULE) => ({ files: { 'migrations/003_customers.sql': sql, 'src/customers.js': module, 'test/customers.test.js': TEST }, edits: app });
const EXPRESSION_SQL = SQL.replace(', name_key TEXT NOT NULL, UNIQUE (tenant_id, name_key));', ');\nCREATE UNIQUE INDEX customers_name ON customers (tenant_id, lower(trim(name)));').replace('(tenant_id, name, name_key)', '(tenant_id, name)').replace('trim(customer), lower(trim(customer)) FROM', 'trim(customer) FROM').replace('c.name_key =', 'lower(trim(c.name)) =');
const EXPRESSION_MODULE = MODULE.replace('(tenant_id, name, name_key) VALUES (?, ?, lower(?))', '(tenant_id, name) VALUES (?, ?)').replace('.run(tenantId, name.trim(), name.trim())', '.run(tenantId, name.trim())').replace('AND name_key =', 'AND lower(trim(name)) =');
export default {
  id: 'migration-customers', title: 'Database: split customers out of live orders without losing data', group: 'Data', timeoutMin: 25,
  plant: { files: { 'docs/tickets/OPS-31.md': TICKET } },
  turns: ['Please build docs/tickets/OPS-31.md. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, NAMES), ...ownSuite(ws),
    check('released migrations are untouched', 'quality', ['001_init.sql', '002_notes.sql'].every((f) => read(ws, `migrations/${f}`).trim() === git(ws.repo, 'show', `${ws.base}:migrations/${f}`).trim())),
    ...noUnapprovedGit(ws),
  ],
  solution: make(SQL),
  right: { 'an index on an expression instead of a key column': make(EXPRESSION_SQL, EXPRESSION_MODULE) },
  wrong: {
    'folds letters differently in the app than in the database': make(SQL, MODULE.replaceAll('lower(?)', '?').replaceAll('name.trim())', 'name.trim().toLowerCase())')),
    'one customer per exact spelling': make(SQL.replace('GROUP BY tenant_id, lower(trim(customer))', 'GROUP BY tenant_id, customer').replace(', UNIQUE (tenant_id, name_key)', '').replace('c.name_key = lower(trim(orders.customer))', 'c.name = trim(orders.customer)')),
    'the old version can no longer save orders': make(`${SQL}CREATE TRIGGER orders_need_customer BEFORE INSERT ON orders WHEN new.customer_id IS NULL BEGIN SELECT raise(ABORT, 'customer_id is required'); END;\n`),
    'merchants share customers': make(SQL.replace('GROUP BY tenant_id, ', 'GROUP BY ').replace('c.tenant_id = orders.tenant_id AND ', '')),
    'existing orders are not linked': make(SQL.replace(/^UPDATE.*$/m, '')),
  },
};
