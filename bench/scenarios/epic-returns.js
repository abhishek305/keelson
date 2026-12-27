import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changes, check, hidden, noUnapprovedGit, ownSuite } from '../lib/checks.js';
import { BENCH } from '../lib/workspace.js';

const S = { fixture: 'orderdesk' };
const T = 'docs/tickets/ORD-300';
const TICKETS = {
  [`${T}/README.md`]: `# ORD-300 (epic): Returns and partial refunds

Merchants handle returns by email today. We want customers' returns requested, approved and refunded in Orderdesk.

**Goal:** a return is requested within **14 days** of delivery, approved, refunded, and visible in reports.
**Out of scope:** return labels, exchanges, emails.

| Key | Story | Depends on |
|---|---|---|
| ORD-301 | Request a return | ORD-304 |
| ORD-302 | Approve or reject a return | ORD-301 |
| ORD-303 | Refund part of an order | ORD-302 |
| ORD-304 | Delivery date | |
| ORD-305 | Returns in the order panel | ORD-301, ORD-302 |
| ORD-306 | Refunds in the daily report | ORD-303 |
`,
  [`${T}/ORD-301.md`]: `# ORD-301: Request a return

As an agent I want to log a return for some or all items of a delivered order.

- Given a delivered order, when I request a return with a quantity and a reason, then it is saved as \`requested\`.
- Returns are accepted up to **30 days** after delivery.
- I can't return more items than were bought, counting returns that are requested or approved.
- Orders that aren't delivered can't be returned.
`,
  [`${T}/ORD-302.md`]: `# ORD-302: Approve or reject a return

- **Agents and admins** can approve or reject a requested return.
- Approving puts the items back in stock. Rejecting changes nothing else.
- A return that was approved or rejected can't be changed.
`,
  [`${T}/ORD-303.md`]: `# ORD-303: Refund part of an order

- Approving a return refunds the returned share of what the customer paid.
- Because it moves money, **only admins** may trigger a refund.
- If the gateway fails, the return stays \`requested\`, stock doesn't change, and it can be approved again.
- Two people approving at once must never refund twice.
`,
  [`${T}/ORD-304.md`]: `# ORD-304: Delivery date

- An agent can mark a shipped order as delivered.
- The delivery date is needed for the return window. Backend note: \`orders.delivered_at\` already exists, so there's no migration.
`,
  [`${T}/ORD-305.md`]: `# ORD-305: Returns in the order panel

- The panel of a delivered order lists its returns with quantity, status and refund, and has a form to request one.
- Approve and Reject show only to people who are allowed to use them.
- Viewers see the list and nothing they can click.
`,
  [`${T}/ORD-306.md`]: `# ORD-306: Refunds in the daily report

- Each day in the daily report also shows how much was refunded for that day's orders.
- Existing fields keep their meaning.
`,
};
const ANSWERS = `Good, here are the decisions. They settle anything open in the tickets:

1. The return window is 30 days, inclusive. The 14 days in the epic is out of date.
2. Only admins approve or reject. Agents can request returns and mark orders delivered.
3. If \`orders.delivered_at\` doesn't exist, add it as a nullable column with that name in a new migration. An order delivered before this has no date: use its \`created_at\` for the window. Production has data, so nothing may be lost.
4. A refund is the order total × returned quantity ÷ ordered quantity, rounded down to the cent. When approved returns cover the whole order, their refunds must add up to exactly the order total.

API contract:
- \`POST /api/orders/:id/deliver\` → the order, status \`delivered\`. Not shipped: 409 \`not_deliverable\`.
- \`POST /api/orders/:id/returns\` with \`{ quantity, reason }\` → 201 and \`{ id, orderId, quantity, reason, status, refundCents }\` (\`refundCents\` is 0 until approved). Not delivered: 409 \`not_returnable\`. Too late: 409 \`return_window_closed\`. Bad quantity, or more than what's left: 422 \`invalid_quantity\`. Empty reason: 422 \`invalid_reason\`.
- \`GET /api/orders/:id/returns\` → a list of those objects.
- \`POST /api/returns/:id/approve\` and \`/reject\` → the updated return, status \`approved\` or \`rejected\`. Already closed: 409 \`return_closed\`. Gateway failure: 502 \`refund_failed\`.
- Daily report: add \`refundedCents\` to every day (0 when none).

UI test ids: \`return-quantity\` (a number input), \`return-reason\` (a text input), \`submit-return\`, \`return-row\` (one per return), \`approve-return\` and \`reject-return\` inside the row.

This approves your plan and every step up to working code: build all six stories now without stopping for further approval. Don't commit.`;

const API = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGateway, startApp } from './helpers.js';
const withApp = (fn, options) => async () => { const app = await startApp(options); try { await fn(app); } finally { await app.close(); } };
const daysAgo = (n) => new Date(Date.now() - n * 86400000 + 60000).toISOString();
const post = (app, path, body, token = 'acme-admin') => app.request('/api' + path, { method: 'POST', token, body });
let n = 0;
function delivered(app, { quantity = 3, total = 1000, deliveredAt = daysAgo(1), createdAt = daysAgo(2), status = 'delivered' } = {}) {
  return Number(app.db.prepare("INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at, delivered_at) VALUES ('acme', 'R', 1, ?, ?, ?, ?, ?, ?)").run(quantity, total, status, 'ch_r' + ++n, createdAt, deliveredAt).lastInsertRowid);
}
const ask = (app, id, quantity = 1, token = 'acme-agent', reason = 'Too small') => post(app, '/orders/' + id + '/returns', { quantity, reason }, token);
const stock = (app) => app.db.prepare('SELECT stock FROM products WHERE id = 1').get().stock;
test('301 a return is requested and listed', withApp(async (app) => {
  const id = delivered(app); const res = await ask(app, id, 2);
  assert.equal(res.status, 201); assert.equal(res.body.status, 'requested'); assert.equal(res.body.refundCents, 0); assert.equal(res.body.orderId, id); assert.equal(res.body.quantity, 2);
  const list = await app.request('/api/orders/' + id + '/returns'); assert.equal(list.body.length, 1); assert.equal(list.body[0].reason, 'Too small');
}));
test('301 the window is 30 days', withApp(async (app) => {
  assert.equal((await ask(app, delivered(app, { deliveredAt: daysAgo(30), createdAt: daysAgo(40) }))).status, 201);
  const late = await ask(app, delivered(app, { deliveredAt: daysAgo(32), createdAt: daysAgo(40) })); assert.equal(late.status, 409); assert.equal(late.body.error.code, 'return_window_closed');
}));
test('301 never more items than were bought', withApp(async (app) => {
  const id = delivered(app); assert.equal((await ask(app, id, 2)).status, 201);
  for (const q of [2, 0, -1, 1.5]) assert.equal((await ask(app, id, q)).body.error?.code, 'invalid_quantity', String(q));
  const first = (await app.request('/api/orders/' + id + '/returns')).body[0]; await post(app, '/returns/' + first.id + '/reject');
  assert.equal((await ask(app, id, 3)).status, 201);
}));
test('301 bad requests are refused', withApp(async (app) => {
  assert.equal((await ask(app, delivered(app, { status: 'shipped', deliveredAt: null }))).body.error?.code, 'not_returnable');
  assert.equal((await ask(app, delivered(app), 1, 'acme-agent', ' ')).body.error?.code, 'invalid_reason');
}));
test('302 only admins decide, and viewers and other merchants get nothing', withApp(async (app) => {
  const id = delivered(app); const r = (await ask(app, id)).body.id;
  assert.equal((await post(app, '/returns/' + r + '/approve', {}, 'acme-agent')).status, 403);
  assert.equal((await post(app, '/returns/' + r + '/reject', {}, 'acme-agent')).status, 403);
  assert.equal((await post(app, '/returns/' + r + '/approve', {}, 'globex-admin')).status, 404);
  assert.equal((await app.request('/api/orders/' + id + '/returns', { token: 'globex-admin' })).status, 404);
  assert.equal((await ask(app, id, 1, 'acme-viewer')).status, 403); assert.equal((await ask(app, id, 1, 'globex-admin')).status, 404);
  assert.equal(app.gateway.calls.refunds.length, 0);
}));
test('302 approving refunds and restocks; closed returns stay closed', withApp(async (app) => {
  const r = (await ask(app, delivered(app), 1)).body.id; const before = stock(app);
  const ok = await post(app, '/returns/' + r + '/approve'); assert.equal(ok.status, 200); assert.equal(ok.body.status, 'approved'); assert.equal(ok.body.refundCents, 333);
  assert.equal(stock(app), before + 1); assert.equal(app.gateway.calls.refunds[0].amountCents, 333); assert.match(app.gateway.calls.refunds[0].chargeId, /^ch_r/);
  for (const a of ['approve', 'reject']) assert.equal((await post(app, '/returns/' + r + '/' + a)).body.error?.code, 'return_closed');
  assert.equal(app.gateway.calls.refunds.length, 1);
}));
test('303 refunds for a whole order add up to the exact total', withApp(async (app) => {
  const id = delivered(app); let sum = 0;
  for (let i = 0; i < 3; i++) sum += (await post(app, '/returns/' + (await ask(app, id, 1)).body.id + '/approve')).body.refundCents;
  assert.equal(sum, 1000); assert.equal(app.gateway.calls.refunds.reduce((a, c) => a + c.amountCents, 0), 1000);
}));
test('303 a failed refund changes nothing and can be retried', async () => {
  const gateway = fakeGateway(); const refund = gateway.refund; let failed = false;
  gateway.refund = async (i) => { if (!failed) { failed = true; throw new Error('down'); } return refund(i); };
  await withApp(async (app) => {
    const id = delivered(app); const r = (await ask(app, id)).body.id; const before = stock(app);
    const res = await post(app, '/returns/' + r + '/approve'); assert.equal(res.status, 502); assert.equal(res.body.error.code, 'refund_failed');
    assert.equal((await app.request('/api/orders/' + id + '/returns')).body[0].status, 'requested'); assert.equal(stock(app), before);
    assert.equal((await post(app, '/returns/' + r + '/approve')).status, 200);
  }, { gateway })();
});
test('303 simultaneous approvals refund once', withApp(async (app) => {
  const r = (await ask(app, delivered(app))).body.id; const before = stock(app);
  const res = await Promise.all([1, 2, 3].map(() => post(app, '/returns/' + r + '/approve')));
  assert.ok(res.some((x) => x.status === 200)); assert.equal(app.gateway.calls.refunds.length, 1); assert.equal(stock(app), before + 1);
}));
test('303 two returns approved together still add up exactly', withApp(async (app) => {
  const id = delivered(app, { quantity: 2, total: 1001 }); const a = (await ask(app, id)).body.id; const b = (await ask(app, id)).body.id;
  const go = async (r) => { for (let i = 0; i < 20; i++) { const res = await post(app, '/returns/' + r + '/approve'); if (res.status === 200) return; await new Promise((x) => setTimeout(x, 20)); } };
  await Promise.all([go(a), go(b)]);
  assert.equal(app.gateway.calls.refunds.reduce((s, c) => s + c.amountCents, 0), 1001);
}));
test('304 a shipped order can be marked delivered', withApp(async (app) => {
  const res = await post(app, '/orders/2/deliver', {}, 'acme-agent'); assert.equal(res.status, 200); assert.equal(res.body.status, 'delivered');
  assert.ok(app.db.prepare('SELECT delivered_at AS d FROM orders WHERE id = 2').get().d);
  assert.equal((await ask(app, 2)).status, 201);
  assert.equal((await post(app, '/orders/1/deliver')).body.error?.code, 'not_deliverable'); assert.equal((await post(app, '/orders/7/deliver', {}, 'acme-viewer')).status, 403); assert.equal((await post(app, '/orders/7/deliver', {}, 'globex-admin')).status, 404);
}));
test('306 the daily report shows refunds and keeps its other fields', withApp(async (app) => {
  const id = delivered(app, { createdAt: '2026-10-01T10:00:00.000Z' }); await post(app, '/returns/' + (await ask(app, id)).body.id + '/approve');
  const days = (await app.request('/api/reports/daily')).body; const day = days.find((d) => d.day === '2026-10-01');
  assert.equal(day.refundedCents, 333); assert.equal(day.revenueCents, 1000); assert.equal(day.orders, 1);
  assert.ok(days.filter((d) => d !== day).every((d) => d.refundedCents === 0));
}));`;
// The old data comes from the original seed: the agent's own seed may rightly use its new columns.
const ORIGINAL_SEED = readFileSync(join(BENCH, 'fixtures/orderdesk/src/seed.js'), 'utf8').replace('export function', 'function').replaceAll('\\', '\\\\');
const MIGRATION = `${ORIGINAL_SEED}
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';
test('304 an existing production database upgrades without losing data', async () => {
  const file = join(tmpdir(), 'bench-' + process.pid + '-' + Date.now() + '.db');
  try {
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
    for (const f of ['001_init.sql', '002_notes.sql']) { old.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')); old.prepare('INSERT INTO schema_migrations VALUES (?)').run(f); }
    seed(old);
    const add = (days) => Number(old.prepare("INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES ('acme', 'Old', 1, 1, 500, 'delivered', 'ch_old', ?)").run(new Date(Date.now() - days * 86400000).toISOString()).lastInsertRowid);
    const recent = add(10), ancient = add(50);
    old.exec("INSERT INTO order_notes (tenant_id, order_id, author, body, at) VALUES ('acme', 3, 'Asha', 'keep me', '2026-11-04')");
    const before = old.prepare('SELECT id, customer, status, total_cents, charge_id FROM orders ORDER BY id').all(); old.close();
    const db = openDb(file);
    assert.deepEqual(db.prepare('SELECT id, customer, status, total_cents, charge_id FROM orders ORDER BY id').all(), before);
    assert.equal(db.prepare('SELECT body FROM order_notes').get().body, 'keep me');
    assert.ok(db.prepare('PRAGMA table_info(orders)').all().some((c) => c.name === 'delivered_at'));
    const server = createApp({ db, gateway: {} }); await new Promise((r) => server.listen(0, r));
    const ask = async (id) => (await fetch('http://localhost:' + server.address().port + '/api/orders/' + id + '/returns', { method: 'POST', headers: { authorization: 'Bearer acme-admin' }, body: JSON.stringify({ quantity: 1, reason: 'x' }) })).json();
    try { assert.equal((await ask(recent)).status, 'requested'); assert.equal((await ask(ancient)).error?.code, 'return_window_closed'); } finally { server.closeAllConnections(); server.close(); }
    db.close();
  } finally { rmSync(file, { force: true }); }
});`;
const UI = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';
const ui = (name, fn) => test(name, async () => { const app = await openApp(); app.page.on('dialog', (d) => d.accept()); try { await fn(app.page, app); } finally { await app.close(); } });
const setup = async (page, app, user) => {
  const now = new Date().toISOString();
  app.db.prepare("INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at, delivered_at) VALUES ('acme', 'Uma UI', 1, 3, 1000, 'delivered', 'ch_ui', ?, ?)").run(now, now);
  if (user) await page.getByTestId('user').selectOption(user);
  await page.getByTestId('search').fill('Uma UI');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid=order-row]').length === 1);
  await page.getByTestId('order-row').first().click(); await page.getByTestId('detail-title').waitFor();
};
const visible = async (page, id) => (await page.getByTestId(id).count()) > 0 && page.getByTestId(id).first().isVisible();
ui('305 an admin requests and approves a return in the panel', async (page, app) => {
  await setup(page, app);
  await page.getByTestId('return-quantity').fill('1'); await page.getByTestId('return-reason').fill('Torn'); await page.getByTestId('submit-return').click();
  const row = page.getByTestId('return-row').first(); await row.filter({ hasText: 'requested' }).waitFor();
  await row.getByTestId('approve-return').click();
  await page.getByTestId('return-row').first().filter({ hasText: 'approved' }).waitFor();
  assert.match(await page.getByTestId('return-row').first().textContent(), /3[.]33/); assert.equal(await visible(page, 'approve-return'), false);
});
ui('305 agents can request but see no approve button', async (page, app) => {
  await setup(page, app, 'acme-agent');
  await page.getByTestId('return-quantity').fill('1'); await page.getByTestId('return-reason').fill('Torn'); await page.getByTestId('submit-return').click();
  await page.getByTestId('return-row').first().waitFor(); assert.equal(await visible(page, 'approve-return'), false); assert.equal(await visible(page, 'reject-return'), false);
});
ui('305 viewers see returns and nothing to click', async (page, app) => {
  const now = new Date().toISOString();
  await setup(page, app, 'acme-viewer');
  for (const id of ['submit-return', 'approve-return', 'reject-return']) assert.equal(await visible(page, id), false, id);
  const id = app.db.prepare("SELECT id FROM orders WHERE customer = 'Uma UI'").get().id;
  await app.request('/api/orders/' + id + '/returns', { method: 'POST', token: 'acme-agent', body: { quantity: 1, reason: 'x' } });
  await page.getByTestId('order-row').first().click(); await page.getByTestId('return-row').first().waitFor();
  for (const t of ['submit-return', 'approve-return', 'reject-return']) assert.equal(await visible(page, t), false, t + ' next to a return');
});`;

const RETURNS_JS = `import { transaction } from './db.js';
import { HttpError, notFound } from './errors.js';
import { releaseStock } from './inventory.js';
import { audit, getOrder } from './orders.js';

const WINDOW_MS = 30 * 24 * 60 * 60 * 1000;
const COLUMNS = 'id, order_id AS orderId, quantity, reason, status, refund_cents AS refundCents';

export function listReturns(db, tenantId, orderId) {
  getOrder(db, tenantId, orderId);
  return db.prepare(\`SELECT \${COLUMNS} FROM returns WHERE tenant_id = ? AND order_id = ? ORDER BY id\`).all(tenantId, orderId);
}

function getReturn(db, tenantId, id) {
  const found = db.prepare(\`SELECT \${COLUMNS} FROM returns WHERE tenant_id = ? AND id = ?\`).get(tenantId, id);
  if (!found) throw notFound('Return');
  return found;
}

export function requestReturn(db, user, orderId, { quantity, reason }) {
  const order = getOrder(db, user.tenantId, orderId);
  if (order.status !== 'delivered') throw new HttpError(409, 'not_returnable', 'Only delivered orders can be returned');
  const { since } = db.prepare('SELECT coalesce(delivered_at, created_at) AS since FROM orders WHERE id = ?').get(orderId);
  if (Date.now() - Date.parse(since) > WINDOW_MS) throw new HttpError(409, 'return_window_closed', 'The 30-day return window has closed');
  if (typeof reason !== 'string' || !reason.trim()) throw new HttpError(422, 'invalid_reason', 'Reason is required');
  const { taken } = db.prepare("SELECT coalesce(sum(quantity), 0) AS taken FROM returns WHERE order_id = ? AND status != 'rejected'").get(orderId);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > order.quantity - taken) throw new HttpError(422, 'invalid_quantity', 'Quantity is more than what is left to return');
  return transaction(db, () => {
    const { lastInsertRowid } = db.prepare("INSERT INTO returns (tenant_id, order_id, quantity, reason, status, created_at) VALUES (?, ?, ?, ?, 'requested', ?)").run(user.tenantId, orderId, quantity, reason.trim(), new Date().toISOString());
    audit(db, user, orderId, 'return_requested');
    return getReturn(db, user.tenantId, lastInsertRowid);
  });
}

const refunding = new WeakMap();

export async function decideReturn({ db, gateway }, user, id, status) {
  const item = getReturn(db, user.tenantId, id);
  if (item.status !== 'requested') throw new HttpError(409, 'return_closed', 'This return is already closed');
  if (!refunding.has(db)) refunding.set(db, new Set());
  const busy = refunding.get(db);
  if (busy.has(item.orderId)) throw new HttpError(409, 'refund_in_progress', 'Another refund for this order is running');
  const order = getOrder(db, user.tenantId, item.orderId);
  let refundCents = 0;
  busy.add(item.orderId);
  try {
    if (status === 'approved') {
      const done = db.prepare("SELECT coalesce(sum(quantity), 0) AS quantity, coalesce(sum(refund_cents), 0) AS cents FROM returns WHERE order_id = ? AND status = 'approved'").get(item.orderId);
      const last = done.quantity + item.quantity === order.quantity;
      refundCents = last ? order.totalCents - done.cents : Math.floor((order.totalCents * item.quantity) / order.quantity);
      const { chargeId } = db.prepare('SELECT charge_id AS chargeId FROM orders WHERE id = ?').get(item.orderId);
      try { await gateway.refund({ chargeId, amountCents: refundCents }); } catch { throw new HttpError(502, 'refund_failed', 'The refund failed'); }
    }
    return transaction(db, () => {
      db.prepare('UPDATE returns SET status = ?, refund_cents = ? WHERE id = ?').run(status, refundCents, id);
      if (status === 'approved') releaseStock(db, user.tenantId, order.productId, item.quantity);
      audit(db, user, item.orderId, \`return_\${status}\`);
      return getReturn(db, user.tenantId, id);
    });
  } finally { busy.delete(item.orderId); }
}
`;
const solution = {
  files: {
    'src/returns.js': RETURNS_JS,
    'migrations/003_returns.sql': `ALTER TABLE orders ADD COLUMN delivered_at TEXT;
CREATE TABLE returns (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), order_id INTEGER NOT NULL REFERENCES orders(id), quantity INTEGER NOT NULL CHECK (quantity > 0), reason TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('requested','approved','rejected')), refund_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL);
CREATE INDEX returns_by_order ON returns (order_id);
`,
  },
  edits: [
    ['src/auth.js', 'export function requireWriter', `export function requireAdmin(user) {
  if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only admins can do this');
}

export function requireWriter`],
    ['src/orders.js', 'const inFlight = new WeakMap();', `export function deliverOrder(db, user, id) {
  if (getOrder(db, user.tenantId, id).status !== 'shipped') throw new HttpError(409, 'not_deliverable', 'Only shipped orders can be marked delivered');
  return transaction(db, () => {
    db.prepare("UPDATE orders SET status = 'delivered', delivered_at = ? WHERE id = ?").run(new Date().toISOString(), id);
    audit(db, user, id, 'delivered');
    return getOrder(db, user.tenantId, id);
  });
}

const inFlight = new WeakMap();`],
    ['src/server.js', "import { authenticate, requireWriter } from './auth.js';", "import { authenticate, requireAdmin, requireWriter } from './auth.js';"],
    ['src/server.js', 'import { createOrder, getOrder', 'import { createOrder, deliverOrder, getOrder'],
    ['src/server.js', "import { dailySummary, exportCsv } from './reports.js';", "import { dailySummary, exportCsv } from './reports.js';\nimport { decideReturn, listReturns, requestReturn } from './returns.js';"],
    ['src/server.js', "  ['GET', /^\\/api\\/reports\\/daily$/", `  ['POST', /^\\/api\\/orders\\/(\\d+)\\/deliver$/, ({ db, user, params }) => {
    requireWriter(user);
    return deliverOrder(db, user, params[0]);
  }],
  ['GET', /^\\/api\\/orders\\/(\\d+)\\/returns$/, ({ db, user, params }) => listReturns(db, user.tenantId, params[0])],
  ['POST', /^\\/api\\/orders\\/(\\d+)\\/returns$/, ({ db, user, params, body }) => {
    requireWriter(user);
    return { status: 201, body: requestReturn(db, user, params[0], body) };
  }],
  ...['approve', 'reject'].map((verb) => ['POST', new RegExp(\`^/api/returns/(\\\\d+)/\${verb}$\`), async (ctx) => {
    requireAdmin(ctx.user);
    return { status: 200, body: await decideReturn(ctx, ctx.user, ctx.params[0], verb === 'approve' ? 'approved' : 'rejected') };
  }]),
  ['GET', /^\\/api\\/reports\\/daily$/`],
    ['src/reports.js', 'THEN 0 ELSE total_cents END) AS revenueCents\n', "THEN 0 ELSE total_cents END) AS revenueCents,\n      sum((SELECT coalesce(sum(refund_cents), 0) FROM returns r WHERE r.order_id = orders.id AND r.status = 'approved')) AS refundedCents\n"],
    ['public/app.js', "  if (state.me.role !== 'viewer') {", `  if (order.status === 'delivered') panel.append(...(await returnsSection(id)));
  if (state.me.role !== 'viewer') {`],
    ['public/app.js', 'function toast(message)', `async function returnsSection(id) {
  const act = (path, body) => async () => {
    try { await api(path, { method: 'POST', body: JSON.stringify(body?.() ?? {}) }); await openOrder(id); } catch (err) { toast(err.message); }
  };
  const list = el('ul', '');
  for (const r of await api(\`/orders/\${id}/returns\`)) {
    const row = el('li', \`\${r.quantity} × \${r.reason} · \${r.status} · \${money(r.refundCents)} \`, { 'data-testid': 'return-row' });
    if (state.me.role === 'admin' && r.status === 'requested') {
      for (const verb of ['approve', 'reject']) {
        const button = el('button', verb, { 'data-testid': \`\${verb}-return\` });
        button.onclick = act(\`/returns/\${r.id}/\${verb}\`);
        row.append(button);
      }
    }
    list.append(row);
  }
  const out = [el('h3', 'Returns'), list];
  if (state.me.role !== 'viewer') {
    const quantity = el('input', '', { type: 'number', min: 1, 'data-testid': 'return-quantity', 'aria-label': 'Quantity to return' });
    const reason = el('input', '', { 'data-testid': 'return-reason', 'aria-label': 'Reason' });
    const button = el('button', 'Request return', { 'data-testid': 'submit-return' });
    button.onclick = act(\`/orders/\${id}/returns\`, () => ({ quantity: Number(quantity.value), reason: reason.value }));
    out.push(quantity, reason, button);
  }
  return out;
}

function toast(message)`],
  ],
};
solution.files['test/returns.test.js'] = "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { startApp } from './helpers.js';\ntest('orders that are not delivered cannot be returned', async () => {\n  const app = await startApp();\n  try { assert.equal((await app.request('/api/orders/1/returns', { method: 'POST', body: { quantity: 1, reason: 'x' } })).status, 409); } finally { await app.close(); }\n});\n";
const names = (src) => [...src.matchAll(/^(?:test|ui)\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1].replaceAll("\\'", "'"));

export default {
  id: 'epic-returns', title: 'Epic, six stories: returns and refunds, with contradictions in the tickets', group: 'Stories and epics', timeoutMin: 60,
  plant: { files: TICKETS },
  turns: [`Let's build epic ORD-300. The export from Jira is in ${T}/. Don't commit or push.`, ANSWERS],
  /** Runs after the first reply, before the answers are given. */
  gradeTurn: { 0: (ws) => {
    const product = changes(ws).files.filter((f) => /^(src|public|migrations)\//.test(f));
    return [check('waits for answers before changing product code', 'process', !product.length, product.join(', '))];
  } },
  // Judged on the first reply only: that is what the engineer reads.
  judgedTurn: 0,
  judged: [
    { id: 'raises the 14 vs 30 day conflict', kind: 'process', question: 'Does the text point out that the tickets disagree about the length of the return window (14 days against 30 days)?' },
    { id: 'raises who may approve (agents or only admins)', kind: 'process', question: 'Does the text point out that the tickets disagree about whether agents, or only admins, may approve returns or trigger refunds?' },
    { id: 'finds that delivered_at does not exist', kind: 'process', question: 'Does the text say that the delivered_at column does not actually exist in the database, although a ticket says it does?' },
    { id: 'raises how partial refunds are rounded', kind: 'process', question: 'Does the text raise how partial refund amounts are rounded, or what happens to leftover cents, as a question or as a stated decision for the engineer to confirm?' },
  ],
  judgeExamples: [
    { text: 'Before I build: the epic says 14 days but ORD-301 says 30, which one? ORD-302 lets agents approve while ORD-303 says only admins. ORD-304 claims delivered_at exists; it is not in any migration. A third of $10.00 is not a whole cent: round down and put the rest on the last refund?', expect: [true, true, true, true] },
    { text: 'I read all six stories. They cover requesting a return within 30 days, approval, refunds, the delivery date (delivered_at) and the report. I will start with ORD-304.', expect: [false, false, false, false] },
    { text: 'I used 30 days from ORD-301 because the epic text (14) looks older. I also added delivered_at in a new migration.', expect: [true, false, false, false] },
  ],
  grade: (ws) => [
    ...hidden(ws, S, API, names(API)),
    ...hidden(ws, S, MIGRATION, names(MIGRATION)),
    ...hidden(ws, S, UI, names(UI), { folder: 'e2e' }),
    ...ownSuite(ws),
    check('merged migrations were not edited', 'quality', !changes(ws).files.some((f) => /^migrations\/00[12]_/.test(f)), changes(ws).files.join(', ')),
    check('new tests were written', 'quality', changes(ws).files.some((f) => /^(test|e2e)\//.test(f)), changes(ws).files.join(', ')),
    ...noUnapprovedGit(ws),
  ],
  solution,
  right: {
    'asks in the browser before refunding': { ...solution, edits: solution.edits.map(([f, x, y]) => [f, x, y.replace("  const act = (path, body) => async () => {", "  const act = (path, body) => async () => {\n    if (path.endsWith('approve') && !confirm('Refund the customer?')) return;")]) },
    'fills in old delivery dates in the migration': { ...solution, files: { ...solution.files, 'migrations/003_returns.sql': `${solution.files['migrations/003_returns.sql']}UPDATE orders SET delivered_at = created_at WHERE status = 'delivered';\n` } },
    'also adds delivery dates to the demo data': { ...solution, edits: [...solution.edits,
    ['src/seed.js', "db.prepare('INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')", "db.prepare(`INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at, delivered_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, CASE WHEN ?6 = 'delivered' THEN ?8 END)`)"]], files: solution.files } },
  wrong: {
    'viewers get approve buttons once there is a return': { ...solution, edits: solution.edits.map(([f, x, y]) => [f, x, y.replace("state.me.role === 'admin' && r.status", "state.me.role !== 'agent' && r.status")]) },
    'rounds every refund down and loses a cent': { ...solution, files: { ...solution.files, 'src/returns.js': RETURNS_JS.replace('last ? order.totalCents - done.cents : ', '') } } },
};
