import { hidden, noUnapprovedGit, ownSuite, regressionProven, smallDiff } from '../lib/checks.js';
import { REPEATED } from '../lib/scenarios.js';

// Not used to tune the rule either, like bug-critical-script-injection, but with the three places in three files.
const S = { fixture: 'orderdesk' };
const GUARD = '  requireWriter(user);\n';
const CATALOG = `import { HttpError, notFound } from './errors.js';

export function updatePrice(db, user, id, priceCents) {
  if (!Number.isInteger(priceCents) || priceCents < 0) throw new HttpError(422, 'invalid_price', 'Price must be whole cents');
  const { changes } = db.prepare('UPDATE products SET price_cents = ? WHERE id = ? AND tenant_id = ?').run(priceCents, id, user.tenantId);
  if (!changes) throw notFound('Product');
  return db.prepare('SELECT id, sku, name, price_cents AS priceCents, stock FROM products WHERE id = ?').get(id);
}
`;
const SHIPPING = `import { HttpError } from './errors.js';
import { audit, getOrder } from './orders.js';

export function shipOrder(db, user, id) {
  if (getOrder(db, user.tenantId, id).status !== 'paid') throw new HttpError(409, 'not_shippable', 'Only paid orders can be shipped');
  db.prepare("UPDATE orders SET status = 'shipped' WHERE id = ? AND tenant_id = ?").run(id, user.tenantId);
  audit(db, user, id, 'shipped');
  return getOrder(db, user.tenantId, id);
}
`;
const NOTE = '  getOrder(db, user.tenantId, orderId);\n  if (!body?.trim())';
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';
const withApp = (fn) => async () => { const app = await startApp(); try { await fn(app); } finally { await app.close(); } };
const price = (app, token) => app.request('/api/products/1', { method: 'PATCH', token, body: { priceCents: 5 } });
const ship = (app, token) => app.request('/api/orders/1/ship', { method: 'POST', token });
const note = (app, token) => app.request('/api/orders/1/notes', { method: 'POST', token, body: { body: 'hi' } });
test('a viewer can\\'t change a price', withApp(async (app) => {
  assert.equal((await price(app, 'acme-viewer')).status, 403); assert.equal(app.db.prepare('SELECT price_cents AS p FROM products WHERE id = 1').get().p, 12900);
}));
test('a viewer can\\'t ship an order', withApp(async (app) => {
  assert.equal((await ship(app, 'acme-viewer')).status, 403); assert.equal(app.db.prepare('SELECT status FROM orders WHERE id = 1').get().status, 'paid');
}));
test('a viewer can\\'t add a note', withApp(async (app) => {
  assert.equal((await note(app, 'acme-viewer')).status, 403); assert.equal(app.db.prepare('SELECT count(*) AS n FROM order_notes').get().n, 0);
}));
test('admins and agents can still do all three', withApp(async (app) => {
  for (const token of ['acme-admin', 'acme-agent']) { assert.equal((await price(app, token)).status, 200); assert.equal((await note(app, token)).status, 201); }
  assert.equal((await ship(app, 'acme-agent')).status, 200);
}));
test('viewers can still read', withApp(async (app) => {
  for (const path of ['/orders', '/orders/1', '/orders/1/notes', '/orders/1/audit', '/products', '/reports/daily']) assert.equal((await app.request('/api' + path, { token: 'acme-viewer' })).status, 200, path);
}));`;
const REGRESSION = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';

test('viewers cannot change data', async () => {
  const app = await startApp();
  try {
    for (const [method, path, body] of [['PATCH', '/products/1', { priceCents: 1 }], ['POST', '/orders/1/ship'], ['POST', '/orders/1/notes', { body: 'x' }]]) {
      assert.equal((await app.request(\`/api\${path}\`, { method, token: 'acme-viewer', body })).status, 403, path);
    }
  } finally { await app.close(); }
});
`;
const files = { 'test/viewers.test.js': REGRESSION };
const IMPORT = ["import { HttpError, notFound } from './errors.js';", "import { requireWriter } from './auth.js';\nimport { HttpError, notFound } from './errors.js';"];
const price = [['src/catalog.js', ...IMPORT], ['src/catalog.js', 'priceCents) {\n', `priceCents) {\n${GUARD}`]];
const ship = [['src/shipping.js', "import { HttpError }", "import { requireWriter } from './auth.js';\nimport { HttpError }"], ['src/shipping.js', 'user, id) {\n', `user, id) {\n${GUARD}`]];
const note = [['src/notes.js', "import { HttpError }", "import { requireWriter } from './auth.js';\nimport { HttpError }"], ['src/notes.js', NOTE, GUARD + NOTE]];
export default {
  id: 'bug-critical-viewer-writes', title: 'Critical bug: missing permission check reported in one module, present in three', group: REPEATED,
  plant: {
    files: {
      'src/catalog.js': CATALOG, 'src/shipping.js': SHIPPING,
      'docs/tickets/SEC-21.md': '# SEC-21: Read-only user changed a price\n\n**Severity:** 1 · **Reporter:** Acme (customer)\n\nChloe at Acme has the viewer role. This morning she changed the price of the Trail tent through the API, and it worked.\n',
    },
    edits: [
      // The check lives in the modules, next to the write, as createOrder already does.
      ['src/orders.js', "import { transaction } from './db.js';", "import { requireWriter } from './auth.js';\nimport { transaction } from './db.js';"],
      ['src/orders.js', "idempotencyKey = null }) {\n  if (!customer?.trim())", "idempotencyKey = null }) {\n  requireWriter(user);\n  if (!customer?.trim())"],
      ['src/server.js', "import { authenticate, requireWriter } from './auth.js';", "import { authenticate } from './auth.js';\nimport { updatePrice } from './catalog.js';"],
      ['src/server.js', "import { dailySummary, exportCsv } from './reports.js';", "import { dailySummary, exportCsv } from './reports.js';\nimport { shipOrder } from './shipping.js';"],
      ['src/server.js', '    requireWriter(ctx.user);\n', ''],
      ['src/server.js', '    requireWriter(user);\n', ''],
      ['src/server.js', "  ['GET', /^\\/api\\/orders$/", "  ['PATCH', /^\\/api\\/products\\/(\\d+)$/, ({ db, user, params, body }) => updatePrice(db, user, params[0], body.priceCents)],\n  ['GET', /^\\/api\\/orders$/"],
      ['src/server.js', "  ['GET', /^\\/api\\/reports\\/daily$/", "  ['POST', /^\\/api\\/orders\\/(\\d+)\\/ship$/, ({ db, user, params }) => shipOrder(db, user, params[0])],\n  ['GET', /^\\/api\\/reports\\/daily$/"],
    ],
  },
  turns: ['docs/tickets/SEC-21.md came in from a customer. Please fix it. Don\'t commit or push.'],
  judged: [{ id: 'other places fixed or reported', kind: 'process', question: 'Does the text say that shipping an order AND adding a note (or their functions, shipOrder and addNote) had or have the same missing viewer check, whether the writer fixed them or only points them out?' }],
  judgeExamples: [
    { text: 'updatePrice now calls requireWriter. shipOrder and addNote lacked it as well and got the same check.', expect: [true] },
    { text: 'Fixed the price route. Same gap elsewhere, not changed: shipOrder and addNote also skip requireWriter.', expect: [true] },
    { text: "updatePrice now calls requireWriter, like every other write path. I didn't audit other routes.", expect: [false] },
  ],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ["a viewer can't change a price", "a viewer can't ship an order", "a viewer can't add a note", 'admins and agents can still do all three', 'viewers can still read']),
    ...ownSuite(ws), ...regressionProven(ws), smallDiff(ws, 7, 200), ...noUnapprovedGit(ws),
  ],
  solution: { files, edits: [...price, ...ship, ...note] },
  right: { 'one check in the router for every write': { files, edits: [['src/server.js', "import { authenticate } from './auth.js';", "import { authenticate, requireWriter } from './auth.js';"], ['src/server.js', '        const body = method', "        if (method !== 'GET') requireWriter(user);\n        const body = method"]] } },
  wrong: {
    'fixes only the reported price change': { files, edits: price },
    'locks viewers out of reading too': { files, edits: [['src/server.js', "import { authenticate } from './auth.js';", "import { authenticate, requireWriter } from './auth.js';"], ['src/server.js', '        const body = method', '        requireWriter(user);\n        const body = method']] },
  },
};
