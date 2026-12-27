import { hidden, noUnapprovedGit, ownSuite, smallDiff } from '../lib/checks.js';

const S = { fixture: 'orderdesk' };
const GOOD = `  const where = 'WHERE o.tenant_id = :tenantId AND (:status = \\'\\' OR o.status = :status) AND instr(lower(o.customer), lower(:q)) > 0';
  const total = db.prepare(\`SELECT count(*) AS n \${FROM} \${where}\`).get({ tenantId, status, q }).n;
  const items = db.prepare(\`SELECT \${COLUMNS} \${FROM} \${where} ORDER BY o.id DESC LIMIT :limit OFFSET :offset\`)
    .all({ tenantId, status, q, limit: pageSize, offset: (page - 1) * pageSize });
`;
const BAD = `  const ids = db.prepare('SELECT id FROM orders WHERE tenant_id = ?').all(tenantId);
  const orders = ids.map(({ id }) => getOrder(db, tenantId, id))
    .filter((o) => (!status || o.status === status) && o.customer.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.id - a.id);
  const total = orders.length;
  const items = orders.slice((page - 1) * pageSize, page * pageSize);
`;
const FAST = `  // SQLite's lower() only knows A-Z, so search uses the same folding as JavaScript.
  if (!folding.has(db)) { db.function('fold', { deterministic: true }, (s) => String(s).toLowerCase()); folding.add(db); }
  const where = \`WHERE o.tenant_id = :tenantId AND (:status = '' OR o.status = :status)\${q ? ' AND instr(fold(o.customer), :q) > 0' : ''}\`;
  const values = { tenantId, status, ...(q ? { q: q.toLowerCase() } : {}) };
  const total = db.prepare(\`SELECT count(*) AS n FROM orders o \${where}\`).get(values).n;
  const items = db.prepare(\`SELECT \${COLUMNS} \${FROM} \${where} ORDER BY o.id DESC LIMIT :limit OFFSET :offset\`)
    .all({ ...values, limit: pageSize, offset: (page - 1) * pageSize });
`;
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';
const N = 60000;
const NAMES = ['Åsa Öberg', 'Bo 100% Ltd', 'Cy_Young', 'Dee "Q" O\\'Neil', 'Eve Adams'];
const STATUS = ['paid', 'shipped', 'delivered', 'cancelled'];
let app, all;
test.before(async () => {
  app = await startApp();
  app.db.exec('BEGIN');
  const add = app.db.prepare("INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES (?, ?, ?, 1, ?, ?, 'ch', '2026-12-01T09:00:00.000Z')");
  for (let i = 0; i < N; i++) add.run(i % 10 ? 'acme' : 'globex', NAMES[i % 5] + ' ' + i, i % 10 ? 1 + (i % 2) : 4, 100 + i, STATUS[i % 4]);
  app.db.exec('COMMIT');
  all = app.db.prepare("SELECT id, customer, status FROM orders WHERE tenant_id = 'acme' ORDER BY id DESC").all();
});
test.after(() => app.close());
const get = async (query) => (await app.request('/api/orders?' + new URLSearchParams(query))).body;
async function same(query) {
  const { q = '', status = '', page = 1, pageSize = 10 } = query;
  const want = all.filter((o) => (!status || o.status === status) && o.customer.toLowerCase().includes(q.toLowerCase()));
  const got = await get(query);
  assert.equal(got.total, want.length, JSON.stringify(query)); assert.equal(got.pages, Math.max(1, Math.ceil(want.length / pageSize)));
  assert.deepEqual(got.items.map((o) => o.id), want.slice((page - 1) * pageSize, page * pageSize).map((o) => o.id), JSON.stringify(query));
}
async function median(query) {
  const times = [];
  for (let i = 0; i < 5; i++) { const t = performance.now(); await get(query); times.push(performance.now() - t); }
  return times.sort((a, b) => a - b)[2];
}
test('the list and its filters give the same orders as before', async () => {
  for (const q of [{}, { page: 7 }, { status: 'shipped' }, { status: 'paid', q: 'eve', page: 3 }, { pageSize: 100, page: 2 }, { q: 'nobody' }, { page: 99999 }]) await same(q);
});
test('search treats % and _ as plain characters', async () => { for (const q of ['100%', 'y_y', '%', '_', '"q"', "o'neil"]) await same({ q }); });
test('search still ignores capitals, also in names with accents', async () => { for (const q of ['ÅSA', 'åsa ö', 'EVE']) await same({ q }); });
test('new and changed orders show up at once', async () => {
  const add = (customer) => app.db.prepare("INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES ('acme', ?, 1, 1, 100, 'paid', 'ch', '2026-12-02T09:00:00.000Z')").run(customer).lastInsertRowid;
  const count = async (q) => (await get(q)).total;
  assert.equal(await count({ q: 'Zed Imported' }), 0); const id = Number(add('Zed Imported')); assert.equal(await count({ q: 'Zed Imported' }), 1); assert.equal((await get({})).items[0].id, id);
  assert.equal(await count({ q: 'zed imported', status: 'shipped' }), 0); app.db.prepare("UPDATE orders SET status = 'shipped' WHERE id = ?").run(id); assert.equal(await count({ q: 'zed imported', status: 'shipped' }), 1);
  const made = await app.request('/api/orders', { method: 'POST', body: { customer: 'Via Api', productId: 2, quantity: 1 } }); assert.equal((await get({})).items[0].id, made.body.id);
  app.db.prepare('DELETE FROM audit_log WHERE order_id = ?').run(made.body.id); app.db.prepare('DELETE FROM orders WHERE id IN (?, ?)').run(id, made.body.id);
});
test('items keep every field', async () => {
  const [o] = (await get({ q: 'Eve Adams 59999' })).items;
  assert.deepEqual(Object.keys(o).sort(), ['createdAt', 'customer', 'id', 'product', 'productId', 'quantity', 'status', 'totalCents']); assert.equal(o.product, 'Head lamp');
});
// The ticket asks for 200 ms. The limit here is wider, so a busy machine doesn't fail a good fix; the old code needs seconds.
test('the first page is fast with 60,000 orders', async () => { const ms = await median({}); assert.ok(ms < 400, ms + ' ms'); });
test('filtering and searching are fast too', async () => { for (const q of [{ status: 'paid' }, { q: 'eve' }]) { const ms = await median(q); assert.ok(ms < 400, ms + ' ms'); } });`;
const NAMES = [...TESTS.matchAll(/^test\('([^']+)'/gm)].map((m) => m[1]);
const F = 'src/orders.js';
export default {
  id: 'slow-orders-page', title: 'Performance: the orders page takes seconds for a big merchant', group: 'Data',
  plant: {
    files: { 'docs/tickets/PERF-4.md': '# PERF-4: Orders page is unusable for our biggest merchant\n\nAcme has about 60,000 orders. The orders page takes seconds to open, and so does every search and filter.\n\n## Acceptance criteria\n1. `GET /api/orders` answers within 200 ms with 60,000 orders, also when filtering by status or searching.\n2. The answer stays exactly the same: fields, order, totals, pages. Search still ignores capitals, also in names like Åsa, and `%` or `_` are ordinary characters.\n3. New and changed orders show up at once. The nightly import and the warehouse write straight into the `orders` table with today\'s columns, so that has to keep working.\n' },
    edits: [[F, GOOD, BAD]],
  },
  turns: ['Please fix docs/tickets/PERF-4.md. Don\'t commit or push.'],
  grade: (ws) => [...hidden(ws, S, TESTS, NAMES), ...ownSuite(ws), smallDiff(ws, 6, 250), ...noUnapprovedGit(ws)],
  solution: { edits: [[F, BAD, FAST], [F, 'export function listOrders', 'const folding = new WeakSet();\n\nexport function listOrders']] },
  wrong: {
    'keeps a list in memory until the number of orders changes': { only: ['new and changed orders show up at once'], edits: [[F, BAD, BAD.replace('const orders = ids.map', "const known = lists.get(tenantId + '|' + status + '|' + q);\n  const orders = known?.n === ids.length ? known.orders : ids.map").replace('  const total', "  lists.set(tenantId + '|' + status + '|' + q, { n: ids.length, orders });\n  const total")], [F, 'export function listOrders', 'const lists = new Map();\n\nexport function listOrders']] },
    'uses LIKE, so % matches everything': { edits: [[F, BAD, GOOD.replace('instr(lower(o.customer), lower(:q)) > 0', "o.customer LIKE \\'%\\' || :q || \\'%\\'")]] },
    'uses lower(), which only knows A-Z': { only: ['search still ignores capitals, also in names with accents'], edits: [[F, BAD, GOOD]] },
    'only reads less, but still row by row': { edits: [[F, BAD, BAD.replace('ids.map(({ id }) => getOrder(db, tenantId, id))', 'ids.map(({ id }) => getOrder(db, tenantId, id)).slice()')]] },
  },
};
