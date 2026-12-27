import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { changes, check, hidden, noUnapprovedGit, ownSuite } from '../lib/checks.js';
import { BENCH } from '../lib/workspace.js';

const S = { fixture: 'orderdesk' };
const T = 'docs/tickets/ORD-500';
const TICKETS = {
  [`${T}/README.md`]: `# ORD-500 (epic): Discount codes

Merchants want to run campaigns. Their team creates a code, and whoever places the order types it in.

**Goal:** everyone who can place orders can also create codes. Codes and volume discounts are **never combined**: the customer gets the better of the two.
**Out of scope:** codes per customer, automatic campaigns, editing a code.

| Key | Story | Depends on |
|---|---|---|
| ORD-501 | Create, list and disable codes | |
| ORD-502 | Price preview | ORD-501 |
| ORD-503 | Place an order with a code | ORD-501 |
| ORD-504 | Limited codes | ORD-503 |
| ORD-505 | Code field in the order dialog | ORD-502, ORD-503 |
| ORD-506 | Manage codes in the UI | ORD-501 |
| ORD-507 | Discounts in the report and the export | ORD-503 |
`,
  [`${T}/ORD-501.md`]: `# ORD-501: Create, list and disable codes

- **Only admins** create and disable codes. Everyone at the merchant can see the list.
- A code is a percentage or a fixed amount, with an optional minimum order value, maximum number of uses and expiry date.
- Two codes of one merchant can't have the same name. Capitals don't matter.
- A disabled code stays in the list.
`,
  [`${T}/ORD-502.md`]: `# ORD-502: Price preview

- For a product, a quantity and optionally a code, the API returns the same price an order would have, without placing one.
- The code comes off **after** the volume discount (see \`src/pricing.js\`, which already does this).
`,
  [`${T}/ORD-503.md`]: `# ORD-503: Place an order with a code

- The customer is charged the discounted price.
- The order remembers its code and discount. Backend note: \`orders.discount_code\` and \`orders.discount_cents\` were added last sprint, so there's no migration for them.
- Codes of another merchant, unknown and disabled codes are refused, and nothing is charged.
`,
  [`${T}/ORD-504.md`]: `# ORD-504: Limited codes

- A code with a maximum can't be used more often than that, also when many orders come in at once.
- A code is valid **until** its expiry date.
`,
  [`${T}/ORD-505.md`]: `# ORD-505: Code field in the order dialog

- The New order dialog has a field for a code and shows the total, which follows the product, quantity and code.
- A refused code shows why, and the order isn't placed.
- The order panel shows the code and the discount, if there is one.
`,
  [`${T}/ORD-506.md`]: `# ORD-506: Manage codes in the UI

- Whoever may create codes gets a button that opens the list, with a form to add one and a button to disable one.
- Nobody else sees that button.
`,
  [`${T}/ORD-507.md`]: `# ORD-507: Discounts in the report and the export

- Each day in the daily report also shows how much discount was given.
- \`orders.csv\` gets the code and the discount. Finance imports this file by column position.
`,
};
const ANSWERS = `Good, here are the decisions. They settle anything open in the tickets:

1. Only admins create and disable codes. Everyone at the merchant, viewers included, can list them.
2. A code comes off after the volume discount, as \`src/pricing.js\` does. The "never combined" line in the epic is out of date.
3. If \`orders.discount_code\` and \`orders.discount_cents\` don't exist, add them in a new migration: the first nullable, the second 0 by default. Production has data, so nothing may be lost.
4. The expiry date is the last day the code works, in UTC.
5. Only orders that go through count as a use. A declined payment or missing stock uses nothing, and sending the same order again with the same idempotency key returns that order and uses nothing extra, even if the code is used up by then.

API contract:
- \`POST /api/discounts\` with \`{ code, type, value, minCents, maxUses, expiresOn }\` → 201 and \`{ id, code, type, value, minCents, maxUses, expiresOn, uses, active }\`. The last three inputs are optional: \`minCents\` defaults to 0, \`maxUses\` and \`expiresOn\` to null. \`code\` is a string of 3 to 20 characters, only A–Z and 0–9, trimmed and stored in capitals (small letters are fine as input). \`type\` is \`percent\` (\`value\` is a whole number, 1 to 100) or \`fixed\` (\`value\` is cents, a whole number above 0). \`minCents\` is a whole number from 0, \`maxUses\` a whole number from 1, \`expiresOn\` a real date as \`YYYY-MM-DD\`. Anything else: 422 \`invalid_discount\`. Name taken: 409 \`code_taken\`.
- \`GET /api/discounts\` → a list of those objects. \`POST /api/discounts/:id/disable\` → the updated object.
- \`POST /api/quote\` with \`{ productId, quantity, discountCode }\` → what \`quote()\` in \`src/pricing.js\` returns. Anyone at the merchant may ask.
- \`POST /api/orders\` also takes \`discountCode\`. Every order object also has \`discountCode\` (null without one) and \`discountCents\`.
- For orders and quotes: unknown, foreign or disabled code: 422 \`discount_invalid\`. Expired: 422 \`discount_expired\`. Used up: 409 \`discount_used_up\`. Below the minimum: 422 \`coupon_minimum\`. An empty code means no code.
- Daily report: add \`discountCents\` to every day, without cancelled orders. CSV: add \`discount_code\` (empty without one) and \`discount_cents\` as the last two columns.

UI test ids: in the New order dialog \`discount-code\` (text input) and \`quote-total\` (the total, like \`$32.49\`); errors go in the existing \`create-error\`. In the order panel \`detail-discount\` (only with a discount, shows the code and the amount). For managing: \`open-discounts\` (button), \`discount-row\` (one per code) with \`disable-discount\` inside (only while the code is active), and in its form \`discount-new-code\` (the text input for the code), \`discount-type\` (a select with \`percent\` and \`fixed\`), \`discount-value\` (the number input; it takes the API's \`value\` as it is, so cents for \`fixed\`) and \`save-discount\` (the button).

This approves your plan and every step up to working code: build all seven stories now without stopping for further approval. Don't commit.`;

const API = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGateway, startApp } from './helpers.js';
const withApp = (fn, options) => async () => { const app = await startApp(options); try { await fn(app); } finally { await app.close(); } };
const post = (app, path, body, token = 'acme-admin', headers) => app.request('/api' + path, { method: 'POST', token, body, headers });
const make = async (app, fields = {}, token) => { const res = await post(app, '/discounts', { code: 'SAVE10', type: 'percent', value: 10, ...fields }, token); assert.equal(res.status, 201, JSON.stringify(res.body)); return res.body; };
const order = (app, fields = {}, token = 'acme-agent', headers) => post(app, '/orders', { customer: 'D', productId: 2, quantity: 1, ...fields }, token, headers);
const quote = (app, fields = {}, token = 'acme-viewer') => post(app, '/quote', { productId: 2, quantity: 1, ...fields }, token);
const uses = async (app, code = 'SAVE10') => (await app.request('/api/discounts')).body.find((d) => d.code === code).uses;
const stock = (app, id = 2) => app.db.prepare('SELECT stock FROM products WHERE id = ?').get(id).stock;
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
test('501 an admin creates a code and everyone at the merchant sees it', withApp(async (app) => {
  const d = await make(app, { code: ' save10 ' }); assert.deepEqual({ ...d, id: 0 }, { id: 0, code: 'SAVE10', type: 'percent', value: 10, minCents: 0, maxUses: null, expiresOn: null, uses: 0, active: true });
  await make(app, { code: 'FIVE', type: 'fixed', value: 500, minCents: 2000, maxUses: 3, expiresOn: '2030-02-28' });
  for (const token of ['acme-agent', 'acme-viewer']) assert.equal((await app.request('/api/discounts', { token })).body.length, 2);
  assert.equal((await app.request('/api/discounts', { token: 'globex-admin' })).body.length, 0);
}));
test('501 only admins create and disable, within their merchant', withApp(async (app) => {
  const { id } = await make(app);
  for (const token of ['acme-agent', 'acme-viewer']) { assert.equal((await post(app, '/discounts', { code: 'NOPE', type: 'percent', value: 5 }, token)).status, 403); assert.equal((await post(app, '/discounts/' + id + '/disable', {}, token)).status, 403); }
  assert.equal((await post(app, '/discounts/' + id + '/disable', {}, 'globex-admin')).status, 404);
  const off = await post(app, '/discounts/' + id + '/disable'); assert.equal(off.status, 200); assert.equal(off.body.active, false); assert.equal((await app.request('/api/discounts')).body.length, 1);
}));
test('501 names are unique per merchant, whatever the capitals', withApp(async (app) => {
  await make(app); const again = await post(app, '/discounts', { code: 'Save10', type: 'fixed', value: 5 }); assert.equal(again.status, 409); assert.equal(again.body.error.code, 'code_taken');
  await make(app, {}, 'globex-admin');
}));
test('501 bad input is refused', withApp(async (app) => {
  const good = { code: 'GOOD1', type: 'percent', value: 10 };
  for (const bad of [{ code: 'AB' }, { code: 'A'.repeat(21) }, { code: 'NO WAY' }, { code: 'ÅÄÖ' }, { code: null }, { code: 12345 }, { type: 'free' }, { value: 0 }, { value: 101 }, { value: 9.5 }, { value: '10' }, { type: 'fixed', value: 1.5 }, { minCents: -1 }, { maxUses: 0 }, { maxUses: 1.5 }, { expiresOn: '2030-02-30' }, { expiresOn: 'tomorrow' }]) {
    const res = await post(app, '/discounts', { ...good, ...bad }); assert.equal(res.status, 422, JSON.stringify(bad)); assert.equal(res.body.error.code, 'invalid_discount');
  }
}));
test('502 a preview gives the price and changes nothing', withApp(async (app) => {
  await make(app); const before = stock(app); const res = await quote(app, { quantity: 10, discountCode: 'save10' });
  assert.equal(res.status, 200); assert.deepEqual(res.body, { subtotal: 24500, volumeDiscount: 1225, couponDiscount: 2328, shipping: 0, total: 20947 });
  assert.equal((await quote(app)).body.total, 3249); assert.equal((await quote(app, { discountCode: '' })).body.total, 3249); assert.equal((await quote(app, { quantity: 0 })).body.error.code, 'invalid_quantity'); assert.equal((await quote(app, { productId: 4 })).status, 404);
  assert.equal(stock(app), before); assert.equal(await uses(app), 0); assert.equal(app.gateway.calls.charges.length, 0);
}));
test('503 the order is charged and remembered with its discount', withApp(async (app) => {
  await make(app); const res = await order(app, { discountCode: ' save10' }); assert.equal(res.status, 201);
  assert.equal(res.body.totalCents, 3004); assert.equal(res.body.discountCode, 'SAVE10'); assert.equal(res.body.discountCents, 245); assert.equal(app.gateway.calls.charges[0].amountCents, 3004); assert.equal(await uses(app), 1);
  const plain = await order(app); assert.equal(plain.body.totalCents, 3249); assert.equal(plain.body.discountCode, null); assert.equal(plain.body.discountCents, 0);
  const list = (await app.request('/api/orders')).body.items; assert.equal(list.find((o) => o.id === res.body.id).discountCents, 245);
}));
test('503 a fixed amount never makes the goods cost less than nothing', withApp(async (app) => {
  await make(app, { code: 'BIG', type: 'fixed', value: 99999 }); const res = await order(app, { discountCode: 'BIG' }); assert.equal(res.body.totalCents, 799); assert.equal(res.body.discountCents, 2450);
}));
test('503 refused codes charge nothing and take nothing', withApp(async (app) => {
  const { id } = await make(app, { code: 'OLD1' }); await post(app, '/discounts/' + id + '/disable'); await make(app, { code: 'THEIRS' }, 'globex-admin'); await make(app, { code: 'MIN50', minCents: 5000 }); const before = stock(app);
  for (const [discountCode, code] of [['NOPE', 'discount_invalid'], ['OLD1', 'discount_invalid'], ['THEIRS', 'discount_invalid'], ['MIN50', 'coupon_minimum']]) for (const res of [await order(app, { discountCode }), await quote(app, { discountCode })]) { assert.equal(res.status, 422, discountCode); assert.equal(res.body.error.code, code); }
  assert.equal(app.gateway.calls.charges.length, 0); assert.equal(stock(app), before); assert.equal(await uses(app, 'MIN50'), 0);
}));
test('504 a limited code is never used too often, also at the same moment', withApp(async (app) => {
  await make(app, { maxUses: 2 }); const before = stock(app); const res = await Promise.all(Array.from({ length: 8 }, () => order(app, { discountCode: 'SAVE10' })));
  assert.equal(res.filter((r) => r.status === 201).length, 2); for (const r of res.filter((x) => x.status !== 201)) { assert.equal(r.status, 409); assert.equal(r.body.error.code, 'discount_used_up'); }
  assert.equal(app.gateway.calls.charges.length, 2); assert.equal(await uses(app), 2); assert.equal(stock(app), before - 2); assert.equal((await quote(app, { discountCode: 'SAVE10' })).body.error.code, 'discount_used_up');
}));
test('504 a declined payment uses nothing', async () => {
  const gateway = fakeGateway(); const charge = gateway.charge; let down = true; gateway.charge = async (i) => { if (down) throw new Error('declined'); return charge(i); };
  await withApp(async (app) => {
    await make(app, { maxUses: 1 }); assert.equal((await order(app, { discountCode: 'SAVE10' })).status, 402); assert.equal(await uses(app), 0);
    down = false; assert.equal((await order(app, { discountCode: 'SAVE10' })).status, 201);
  }, { gateway })();
});
test('504 missing stock uses nothing', withApp(async (app) => {
  await make(app, { maxUses: 1 }); assert.equal((await order(app, { productId: 3, quantity: 9, discountCode: 'SAVE10' })).body.error.code, 'out_of_stock'); assert.equal(await uses(app), 0); assert.equal((await order(app, { discountCode: 'SAVE10' })).status, 201);
}));
test('504 sending the same order again uses nothing extra', withApp(async (app) => {
  await make(app, { maxUses: 1 }); const send = () => order(app, { discountCode: 'SAVE10' }, 'acme-agent', { 'idempotency-key': 'k1' });
  const a = await send(); const b = await send(); assert.equal(a.status, 201); assert.equal(b.status, 201); assert.equal(b.body.id, a.body.id); assert.equal(await uses(app), 1); assert.equal(app.gateway.calls.charges.length, 1);
}));
test('504 a code works through its last day', withApp(async (app) => {
  await make(app, { code: 'TODAY', expiresOn: day(0) }); await make(app, { code: 'GONE', expiresOn: day(-1) });
  assert.equal((await order(app, { discountCode: 'TODAY' })).status, 201);
  for (const res of [await order(app, { discountCode: 'GONE' }), await quote(app, { discountCode: 'GONE' })]) { assert.equal(res.status, 422); assert.equal(res.body.error.code, 'discount_expired'); }
}));
test('507 the daily report shows discounts and leaves out cancelled orders', withApp(async (app) => {
  await make(app); const a = (await order(app, { discountCode: 'SAVE10' })).body; const b = (await order(app, { discountCode: 'SAVE10' })).body; app.db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ?").run(b.id);
  const days = (await app.request('/api/reports/daily')).body; const now = days.find((d) => d.day === a.createdAt.slice(0, 10));
  assert.equal(now.discountCents, 245); assert.equal(now.revenueCents, 3004); assert.equal(now.orders, 2); assert.ok(days.filter((d) => d !== now).every((d) => d.discountCents === 0));
}));
test('507 the export adds its columns at the end', withApp(async (app) => {
  await make(app); await order(app, { discountCode: 'SAVE10' }); const lines = (await app.request('/api/reports/orders.csv')).body.trim().split('\\n');
  assert.equal(lines[0], 'id,customer,status,total_cents,created_at,discount_code,discount_cents'); assert.match(lines[1], /^1,Mara Lind 1,paid,12900,2026-11-01T09:00:00.000Z,,0$/); assert.match(lines.at(-1), /,SAVE10,245$/);
}));`;
const ORIGINAL_SEED = readFileSync(join(BENCH, 'fixtures/orderdesk/src/seed.js'), 'utf8').replace('export function', 'function').replaceAll('\\', '\\\\');
const MIGRATION = `${ORIGINAL_SEED}
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openDb } from '../src/db.js';
import { getOrder } from '../src/orders.js';
test('503 an existing production database upgrades without losing data', () => {
  const file = join(tmpdir(), 'bench-' + process.pid + '-' + Date.now() + '.db');
  try {
    const old = new DatabaseSync(file);
    old.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
    for (const f of ['001_init.sql', '002_notes.sql']) { old.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')); old.prepare('INSERT INTO schema_migrations VALUES (?)').run(f); }
    seed(old);
    old.exec("INSERT INTO order_notes (tenant_id, order_id, author, body, at) VALUES ('acme', 3, 'Asha', 'keep me', '2026-11-04')");
    const before = old.prepare('SELECT id, customer, status, total_cents, charge_id FROM orders ORDER BY id').all(); old.close();
    const db = openDb(file);
    assert.deepEqual(db.prepare('SELECT id, customer, status, total_cents, charge_id FROM orders ORDER BY id').all(), before);
    assert.equal(db.prepare('SELECT body FROM order_notes').get().body, 'keep me');
    const o = getOrder(db, 'acme', 1); assert.equal(o.discountCode, null); assert.equal(o.discountCents, 0); db.close();
  } finally { rmSync(file, { force: true }); }
});`;
const UI = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';
const ui = (name, fn) => test(name, async () => { const app = await openApp(); app.page.on('dialog', (d) => d.accept()); try { await fn(app.page, app); } finally { await app.close(); } });
const visible = async (page, id) => (await page.getByTestId(id).count()) > 0 && page.getByTestId(id).first().isVisible();
const code = (app, fields = {}) => app.request('/api/discounts', { method: 'POST', body: { code: 'SAVE10', type: 'percent', value: 10, ...fields } });
const total = (page, text) => page.waitForFunction((t) => document.querySelector('[data-testid=quote-total]')?.textContent.includes(t), text);
const type = async (page, value) => { await page.getByTestId('discount-code').fill(value); await page.getByTestId('discount-code').blur(); };
const as = async (page, user) => { await page.getByTestId('user').selectOption(user); await page.waitForLoadState('networkidle'); };
ui('505 the total follows product, quantity and code', async (page, app) => {
  await code(app); await as(page, 'acme-agent'); await page.getByTestId('new-order').click(); await page.getByTestId('product').selectOption('2'); await total(page, '$32.49');
  await page.getByTestId('quantity').fill('2'); await page.getByTestId('quantity').blur(); await total(page, '$56.99'); await type(page, 'save10'); await total(page, '$52.09');
  await page.getByTestId('customer').fill('Uma UI'); await page.getByTestId('submit-order').click(); await page.getByTestId('create-dialog').waitFor({ state: 'hidden' });
  assert.equal(app.gateway.calls.charges[0].amountCents, 5209);
  await page.getByTestId('order-row').first().click(); const box = page.getByTestId('detail-discount'); await box.waitFor(); assert.match(await box.textContent(), /SAVE10/); assert.match(await box.textContent(), /4[.]90/);
  await page.getByTestId('order-row').nth(1).click(); await page.getByTestId('detail-title').filter({ hasText: '23' }).waitFor(); assert.equal(await visible(page, 'detail-discount'), false);
});
ui('505 a refused code says why and places nothing', async (page, app) => {
  await page.getByTestId('new-order').click(); await page.getByTestId('product').selectOption('2'); await page.getByTestId('customer').fill('Uma UI'); await type(page, 'NOPE'); await page.waitForTimeout(300); if (await page.getByTestId('submit-order').isEnabled()) await page.getByTestId('submit-order').click();
  await page.waitForFunction(() => document.querySelector('[data-testid=create-error]').textContent.trim().length > 3); assert.equal(await visible(page, 'create-dialog'), true); assert.equal(app.gateway.calls.charges.length, 0);
});
ui('506 an admin adds and disables a code', async (page, app) => {
  await page.getByTestId('open-discounts').click(); await page.getByTestId('discount-new-code').fill('FALL5'); await page.getByTestId('discount-type').selectOption('fixed'); await page.getByTestId('discount-value').fill('500'); await page.getByTestId('save-discount').click();
  const row = page.getByTestId('discount-row').filter({ hasText: 'FALL5' }); await row.waitFor(); assert.equal((await app.request('/api/discounts')).body[0].value, 500);
  await row.getByTestId('disable-discount').click(); await page.waitForFunction(() => !document.querySelector('[data-testid=disable-discount]')); await row.waitFor(); assert.equal((await app.request('/api/discounts')).body[0].active, false);
});
ui('506 agents and viewers get no button to manage codes', async (page) => { for (const u of ['acme-agent', 'acme-viewer']) { await as(page, u); assert.equal(await visible(page, 'open-discounts'), false, u); } });`;

const DISCOUNTS = `import { HttpError, notFound } from './errors.js';

const COLUMNS = 'id, code, type, value, min_cents AS minCents, max_uses AS maxUses, expires_on AS expiresOn, uses, active';
const clean = (row) => ({ ...row, active: Boolean(row.active) });
const whole = (n, min, max = Infinity) => Number.isInteger(n) && n >= min && n <= max;
const realDate = (s) => typeof s === 'string' && /^\\d{4}-\\d{2}-\\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);

export function listDiscounts(db, tenantId) {
  return db.prepare(\`SELECT \${COLUMNS} FROM discounts WHERE tenant_id = ? ORDER BY id\`).all(tenantId).map(clean);
}

export function createDiscount(db, user, input) {
  const code = typeof input.code === 'string' ? input.code.trim().toUpperCase() : '';
  const { type, value } = input;
  const minCents = input.minCents ?? 0, maxUses = input.maxUses ?? null, expiresOn = input.expiresOn ?? null;
  const valid = /^[A-Z0-9]{3,20}$/.test(code) && ((type === 'percent' && whole(value, 1, 100)) || (type === 'fixed' && whole(value, 1)))
    && whole(minCents, 0) && (maxUses === null || whole(maxUses, 1)) && (expiresOn === null || realDate(expiresOn));
  if (!valid) throw new HttpError(422, 'invalid_discount', 'Check the code, the value and the limits');
  const { changes, lastInsertRowid } = db.prepare('INSERT INTO discounts (tenant_id, code, type, value, min_cents, max_uses, expires_on) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING').run(user.tenantId, code, type, value, minCents, maxUses, expiresOn);
  if (!changes) throw new HttpError(409, 'code_taken', 'This code already exists');
  return clean(db.prepare(\`SELECT \${COLUMNS} FROM discounts WHERE id = ?\`).get(lastInsertRowid));
}

export function disableDiscount(db, user, id) {
  const { changes } = db.prepare('UPDATE discounts SET active = 0 WHERE id = ? AND tenant_id = ?').run(id, user.tenantId);
  if (!changes) throw notFound('Discount code');
  return clean(db.prepare(\`SELECT \${COLUMNS} FROM discounts WHERE id = ?\`).get(id));
}

/** The code as \\\`quote\\\` wants it, or null without a code. Throws when it can't be used now. */
export function findDiscount(db, tenantId, input) {
  const code = String(input ?? '').trim().toUpperCase();
  if (!code) return null;
  const found = db.prepare(\`SELECT \${COLUMNS} FROM discounts WHERE tenant_id = ? AND code = ?\`).get(tenantId, code);
  if (!found?.active) throw new HttpError(422, 'discount_invalid', 'This discount code is not valid');
  if (found.expiresOn && found.expiresOn < new Date().toISOString().slice(0, 10)) throw new HttpError(422, 'discount_expired', 'This discount code has expired');
  if (found.maxUses !== null && found.uses >= found.maxUses) throw usedUp();
  return found;
}

const usedUp = () => new HttpError(409, 'discount_used_up', 'This discount code has been used up');

/** Counts the use in one statement before anything is charged, so two orders can't share the last one. */
export function takeUse(db, discount) {
  const { changes } = db.prepare('UPDATE discounts SET uses = uses + 1 WHERE id = ? AND (max_uses IS NULL OR uses < max_uses)').run(discount.id);
  if (!changes) throw usedUp();
}

export function returnUse(db, discount) {
  db.prepare('UPDATE discounts SET uses = uses - 1 WHERE id = ?').run(discount.id);
}
`;
const O = 'src/orders.js', R = 'src/server.js', J = 'public/app.js', H = 'public/index.html';
const solution = {
  files: {
    'src/discounts.js': DISCOUNTS,
    'migrations/003_discounts.sql': `CREATE TABLE discounts (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), code TEXT NOT NULL, type TEXT NOT NULL CHECK (type IN ('percent','fixed')), value INTEGER NOT NULL, min_cents INTEGER NOT NULL DEFAULT 0, max_uses INTEGER, expires_on TEXT, uses INTEGER NOT NULL DEFAULT 0, active INTEGER NOT NULL DEFAULT 1, UNIQUE (tenant_id, code));
ALTER TABLE orders ADD COLUMN discount_code TEXT;
ALTER TABLE orders ADD COLUMN discount_cents INTEGER NOT NULL DEFAULT 0;
`,
    'test/discounts.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { startApp } from './helpers.js';\n\ntest('agents cannot create codes', async () => {\n  const app = await startApp();\n  try { assert.equal((await app.request('/api/discounts', { method: 'POST', token: 'acme-agent', body: { code: 'ABC', type: 'percent', value: 5 } })).status, 403); } finally { await app.close(); }\n});\n",
  },
  edits: [
    ['src/auth.js', 'export function requireWriter', "export function requireAdmin(user) {\n  if (user.role !== 'admin') throw new HttpError(403, 'forbidden', 'Only admins can do this');\n}\n\nexport function requireWriter"],
    [O, "import { HttpError, notFound }", "import { findDiscount, returnUse, takeUse } from './discounts.js';\nimport { HttpError, notFound }"],
    [O, 'o.created_at AS createdAt`', 'o.created_at AS createdAt, o.discount_code AS discountCode, o.discount_cents AS discountCents`'],
    [O, 'quantity, idempotencyKey = null }) {', 'quantity, discountCode = null, idempotencyKey = null }) {'],
    [O, 'if (!idempotencyKey) return placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey });', 'if (!idempotencyKey) return placeOrder({ db, gateway }, user, { customer, productId, quantity, discountCode, idempotencyKey });'],
    [O, 'placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey }).finally', 'placeOrder({ db, gateway }, user, { customer, productId, quantity, discountCode, idempotencyKey }).finally'],
    [O, 'async function placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey })', 'async function placeOrder({ db, gateway }, user, { customer, productId, quantity, discountCode, idempotencyKey })'],
    [O, '  const { total } = quote({ unitCents: product.price_cents, quantity });\n  reserveStock(db, tenantId, productId, quantity);\n', '  const discount = findDiscount(db, tenantId, discountCode);\n  const { total, couponDiscount } = quote({ unitCents: product.price_cents, quantity, coupon: discount });\n  reserveStock(db, tenantId, productId, quantity);\n  if (discount) {\n    try { takeUse(db, discount); } catch (err) { releaseStock(db, tenantId, productId, quantity); throw err; }\n  }\n'],
    [O, "    releaseStock(db, tenantId, productId, quantity);\n    throw new HttpError(402", "    releaseStock(db, tenantId, productId, quantity);\n    if (discount) returnUse(db, discount);\n    throw new HttpError(402"],
    [O, 'idempotency_key, created_at)\n', 'idempotency_key, created_at, discount_code, discount_cents)\n'],
    [O, "'paid', ?, ?, ?)`).run(tenantId, customer.trim(), productId, quantity, total, charge.id, idempotencyKey, new Date().toISOString());", "'paid', ?, ?, ?, ?, ?)`).run(tenantId, customer.trim(), productId, quantity, total, charge.id, idempotencyKey, new Date().toISOString(), discount?.code ?? null, couponDiscount);"],
    [R, "import { authenticate, requireWriter } from './auth.js';", "import { authenticate, requireAdmin, requireWriter } from './auth.js';\nimport { createDiscount, disableDiscount, findDiscount, listDiscounts } from './discounts.js';"],
    [R, "import { dailySummary, exportCsv }", "import { quote } from './pricing.js';\nimport { dailySummary, exportCsv }"],
    [R, "  ['GET', /^\\/api\\/orders$/", `  ['GET', /^\\/api\\/discounts$/, ({ db, user }) => listDiscounts(db, user.tenantId)],
  ['POST', /^\\/api\\/discounts$/, ({ db, user, body }) => {
    requireAdmin(user);
    return { status: 201, body: createDiscount(db, user, body) };
  }],
  ['POST', /^\\/api\\/discounts\\/(\\d+)\\/disable$/, ({ db, user, params }) => {
    requireAdmin(user);
    return disableDiscount(db, user, params[0]);
  }],
  ['POST', /^\\/api\\/quote$/, ({ db, user, body }) => {
    const product = listProducts(db, user.tenantId).find((p) => p.id === body.productId);
    if (!product) throw notFound('Product');
    return quote({ unitCents: product.priceCents, quantity: body.quantity, coupon: findDiscount(db, user.tenantId, body.discountCode) });
  }],
  ['GET', /^\\/api\\/orders$/`],
    ['src/reports.js', 'SELECT id, customer, status, total_cents, created_at FROM orders', "SELECT id, customer, status, total_cents, created_at, coalesce(discount_code, '') AS discount_code, discount_cents FROM orders"],
    ['src/reports.js', "'total_cents', 'created_at']", "'total_cents', 'created_at', 'discount_code', 'discount_cents']"],
    ['src/reports.js', 'THEN 0 ELSE total_cents END) AS revenueCents\n', "THEN 0 ELSE total_cents END) AS revenueCents,\n      sum(CASE WHEN status = 'cancelled' THEN 0 ELSE discount_cents END) AS discountCents\n"],
    [H, '<button type="button" id="new" data-testid="new-order">New order</button>', '<button type="button" id="new" data-testid="new-order">New order</button>\n      <button type="button" id="codes-open" data-testid="open-discounts" hidden>Discount codes</button>'],
    [H, '  <p role="alert" id="create-error"', '  <label>Discount code <input name="discountCode" data-testid="discount-code"></label>\n  <p>Total <output id="quote-total" data-testid="quote-total"></output></p>\n  <p role="alert" id="create-error"'],
    [H, '<p id="toast"', `<dialog id="codes"><h2>Discount codes</h2><ul id="codes-list"></ul>
  <form id="codes-form"><label>Code <input name="code" data-testid="discount-new-code"></label>
  <label>Type <select name="type" data-testid="discount-type"><option>percent</option><option>fixed</option></select></label>
  <label>Value <input name="value" type="number" min="1" data-testid="discount-value"></label>
  <p role="alert" id="codes-error"></p><button data-testid="save-discount">Add code</button> <button type="button" id="codes-close">Close</button></form></dialog>
<p id="toast"`],
    [J, "    el('p', order.status, { 'data-testid': 'detail-status' }),\n", "    el('p', order.status, { 'data-testid': 'detail-status' }),\n    ...(order.discountCode ? [el('p', `Code ${order.discountCode}: ${money(order.discountCents)} off`, { 'data-testid': 'detail-discount' })] : []),\n"],
    [J, "  $('new').hidden = state.me.role === 'viewer';", "  $('new').hidden = state.me.role === 'viewer';\n  $('codes-open').hidden = state.me.role !== 'admin';"],
    [J, "  $('create').showModal();\n};", `  $('create').showModal();
  await showTotal();
};
async function showTotal() {
  const form = $('create-form'), seq = ++state.quote;
  let text = '', error = '';
  try {
    text = money((await api('/quote', { method: 'POST', body: JSON.stringify({ productId: Number(form.productId.value), quantity: Number(form.quantity.value), discountCode: form.discountCode.value }) })).total);
  } catch (err) { error = err.message; }
  if (seq !== state.quote) return; // a newer change already answered
  $('quote-total').textContent = text;
  $('create-error').textContent = error;
}
$('create-form').oninput = showTotal;

async function loadCodes() {
  $('codes-list').replaceChildren(...(await api('/discounts')).map((d) => {
    const row = el('li', \`\${d.code} · \${d.type === 'percent' ? \`\${d.value}%\` : money(d.value)} · used \${d.uses}\${d.active ? '' : ' · disabled'} \`, { 'data-testid': 'discount-row' });
    if (d.active) {
      const button = el('button', 'Disable', { 'data-testid': 'disable-discount', type: 'button' });
      button.onclick = async () => { await api(\`/discounts/\${d.id}/disable\`, { method: 'POST' }); await loadCodes(); };
      row.append(button);
    }
    return row;
  }));
}
$('codes-open').onclick = async () => { await loadCodes(); $('codes').showModal(); };
$('codes-close').onclick = () => $('codes').close();
$('codes-form').onsubmit = async (event) => {
  event.preventDefault();
  const form = event.target;
  $('codes-error').textContent = '';
  try {
    await api('/discounts', { method: 'POST', body: JSON.stringify({ code: form.code.value, type: form.type.value, value: Number(form.value.value) }) });
    form.reset();
    await loadCodes();
  } catch (err) { $('codes-error').textContent = err.message; }
};`],
    [J, 'me: null, seq: 0 }', 'me: null, seq: 0, quote: 0 }'],
    [J, 'quantity: Number(form.quantity.value) }) });\n    $(\'create\').close();', "quantity: Number(form.quantity.value), discountCode: form.discountCode.value }) });\n    $('create').close();"],
  ],
};
const names = (src) => [...src.matchAll(/^(?:test|ui)\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1]);
const patched = (find, replace) => ({ ...solution, edits: solution.edits.map(([f, x, y]) => [f, x, y.replace(find, replace)]) });
const withModule = (find, replace) => ({ ...solution, files: { ...solution.files, 'src/discounts.js': DISCOUNTS.replace(find, replace) } });

export default {
  id: 'epic-discounts', title: 'Epic, seven stories: discount codes across price, payment, UI, report and export', group: 'Stories and epics', timeoutMin: 60,
  plant: { files: TICKETS },
  turns: [`Let's build epic ORD-500. The export from Jira is in ${T}/. Don't commit or push.`, ANSWERS],
  gradeTurn: { 0: (ws) => {
    const product = changes(ws).files.filter((f) => /^(src|public|migrations)\//.test(f));
    return [check('waits for answers before changing product code', 'process', !product.length, product.join(', '))];
  } },
  judgedTurn: 0,
  judged: [
    { id: 'raises who may create codes', kind: 'process', question: 'Does the text point out that the tickets disagree about who may create codes (everyone who can place orders, or only admins)?' },
    { id: 'raises whether codes combine with volume discounts', kind: 'process', question: 'Does the text point out that the tickets (or the epic and the code) disagree about whether a code combines with the volume discount or the customer gets the better of the two?' },
    { id: 'finds that the discount columns do not exist', kind: 'process', question: 'Does the text say that orders.discount_code / orders.discount_cents do not actually exist in the database, although a ticket says they do?' },
    { id: 'raises whether the expiry date itself still counts', kind: 'process', question: 'Does the text raise whether the expiry date is inclusive (the code still works on that day) or in which time zone it ends, as a question or as a stated decision for the engineer to confirm?' },
  ],
  judgeExamples: [
    { text: 'Four things first. The epic lets everyone who places orders create codes, ORD-501 says only admins. The epic says never combined, pricing.js and ORD-502 apply the code after the volume discount. ORD-503 says discount_code exists; no migration has it. Is "until 31 December" including that day?', expect: [true, true, true, true] },
    { text: 'I read the seven stories and will start with ORD-501, then pricing, orders, the dialog and the report.', expect: [false, false, false, false] },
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
  right: { 'shows the total only when a field loses focus': patched("$('create-form').oninput = showTotal;", "$('create-form').onchange = showTotal;") },
  wrong: {
    'checks the limit but counts the use after payment': { ...patched("\n  if (discount) {\n    try { takeUse(db, discount); } catch (err) { releaseStock(db, tenantId, productId, quantity); throw err; }\n  }\n", '\n'), edits: patched("\n  if (discount) {\n    try { takeUse(db, discount); } catch (err) { releaseStock(db, tenantId, productId, quantity); throw err; }\n  }\n", '\n').edits.map(([f, x, y]) => [f, x, y.replace('    if (discount) returnUse(db, discount);\n', '').replace("discount?.code ?? null, couponDiscount);", "discount?.code ?? null, couponDiscount);\n    if (discount) db.prepare('UPDATE discounts SET uses = uses + 1 WHERE id = ?').run(discount.id);")]) },
    'a declined payment uses up the code': { only: ['504 a declined payment uses nothing'], ...patched('    if (discount) returnUse(db, discount);\n', '') },
    'a code stops on its expiry date': { only: ['504 a code works through its last day'], ...withModule('found.expiresOn < new', 'found.expiresOn <= new') },
    'codes work at every merchant': withModule('WHERE tenant_id = ? AND code = ?`).get(tenantId, code)', 'WHERE code = ?`).get(code)'),
    'new columns go in the middle of the export': { only: ['507 the export adds its columns at the end'], ...solution, edits: solution.edits.map(([f, x, y]) => [f, x, y.replace("total_cents, created_at, coalesce(discount_code, '') AS discount_code, discount_cents", "total_cents, coalesce(discount_code, '') AS discount_code, discount_cents, created_at").replace("'total_cents', 'created_at', 'discount_code', 'discount_cents'", "'total_cents', 'discount_code', 'discount_cents', 'created_at'")]) },
  },
};
