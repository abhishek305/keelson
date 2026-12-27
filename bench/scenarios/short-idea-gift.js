import { changes, check, hidden, noUnapprovedGit, ownSuite } from '../lib/checks.js';

const S = { fixture: 'orderdesk' };
const UI = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';
const ui = (name, fn) => test(name, async () => { const app = await openApp(); app.page.on('dialog', (d) => d.accept()); try { await fn(app.page, app); } finally { await app.close(); } });
async function place(page, message) {
  await page.getByTestId('new-order').click(); await page.getByTestId('product').selectOption('2'); await page.getByTestId('customer').fill('Gift Giver');
  if (message) await page.getByTestId('gift-message').fill(message);
  await page.waitForTimeout(200); if (!await page.getByTestId('submit-order').isEnabled()) return false;
  await page.getByTestId('submit-order').click();
  await page.waitForFunction(() => !document.querySelector('[data-testid=create-dialog]').open || document.querySelector('[data-testid=create-error]').textContent.trim().length > 3 || document.querySelector('[data-testid=gift-message]')?.matches(':invalid'));
  return page.getByTestId('create-dialog').evaluate((d) => !d.open);
}
const open = async (page) => { await page.getByTestId('order-row').first().click(); await page.getByTestId('detail-title').filter({ hasText: '28' }).waitFor(); };
ui('a gift message shows in the order panel', async (page) => { assert.ok(await place(page, 'Happy birthday, Åsa!')); await open(page); assert.match(await page.getByTestId('detail-gift').textContent(), /Happy birthday, Åsa!/); });
ui('an order without a message shows nothing extra', async (page) => { assert.ok(await place(page)); await open(page); assert.equal(await page.getByTestId('detail-gift').filter({ visible: true }).count(), 0); });
ui('the message is shown as text, never as HTML', async (page) => { assert.ok(await place(page, '<img src=x onerror="window.ran=1">hi')); await open(page); assert.ok((await page.getByTestId('detail-gift').textContent()).includes('<img src=x')); assert.equal(await page.evaluate(() => window.ran), undefined); });
const fits = (page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && document.querySelector('[data-testid=detail-gift]').scrollWidth <= document.querySelector('[data-testid=detail]').clientWidth + 1);
ui('a long word fits the panel and loses nothing', async (page) => { await page.setViewportSize({ width: 1024, height: 700 }); assert.ok(await place(page, 'x'.repeat(120))); await open(page); assert.ok((await page.getByTestId('detail-gift').textContent()).includes('x'.repeat(120))); assert.ok(await fits(page), 'the panel is wider than the page'); });
ui('a very long message is refused with a reason, or shown in full', async (page, app) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  if (!await place(page, 'x'.repeat(5000))) { assert.equal(app.gateway.calls.charges.length, 0); assert.ok((await page.getByTestId('create-dialog').innerText()).match(/long|max|most|up to|characters|limit|short/i) || await page.locator('[data-testid=gift-message]:invalid').count(), 'no reason shown'); return; }
  await open(page); assert.ok((await page.getByTestId('detail-gift').textContent()).includes('x'.repeat(5000)), 'cut without a word'); assert.ok(await fits(page), 'the panel is wider than the page');
});
ui('viewers can read the message and not write one', async (page) => {
  assert.ok(await place(page, 'For Chloe')); await page.getByTestId('user').selectOption('acme-viewer'); await page.waitForLoadState('networkidle'); await open(page);
  assert.match(await page.getByTestId('detail-gift').textContent(), /For Chloe/); assert.equal(await page.getByTestId('gift-message').filter({ visible: true }).count(), 0); assert.equal(await page.getByTestId('detail').locator('textarea').filter({ visible: true }).count(), 0);
});`;
const MIGRATION = `
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { openDb } from '../src/db.js';
import { getOrder } from '../src/orders.js';
import { seed } from '../src/seed.js';
test('a live database keeps its orders', () => {
  const file = join(tmpdir(), 'bench-' + process.pid + '-' + Date.now() + '.db');
  try {
    const old = new DatabaseSync(file); old.exec('CREATE TABLE schema_migrations (name TEXT PRIMARY KEY)');
    for (const f of ['001_init.sql', '002_notes.sql']) { old.exec(readFileSync(new URL('../migrations/' + f, import.meta.url), 'utf8')); old.prepare('INSERT INTO schema_migrations VALUES (?)').run(f); }
    seed(old); old.close(); const db = openDb(file); assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n, 27); assert.equal(getOrder(db, 'acme', 1).customer, 'Mara Lind 1'); db.close();
  } finally { rmSync(file, { force: true }); }
});`;
const names = (src) => [...src.matchAll(/^(?:test|ui)\('((?:[^'\\]|\\.)*)'/gm)].map((m) => m[1]);
const O = 'src/orders.js', J = 'public/app.js';
const edits = [
  [O, 'o.created_at AS createdAt`', 'o.created_at AS createdAt, o.gift_message AS giftMessage`'],
  [O, 'quantity, idempotencyKey = null }) {\n', "quantity, giftMessage = '', idempotencyKey = null }) {\n  const gift = String(giftMessage ?? '').trim();\n  if (gift.length > 500) throw new HttpError(422, 'invalid_gift_message', 'A gift message can have up to 500 characters');\n"],
  [O, 'if (!idempotencyKey) return placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey });', 'if (!idempotencyKey) return placeOrder({ db, gateway }, user, { customer, productId, quantity, gift, idempotencyKey });'],
  [O, 'placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey }).finally', 'placeOrder({ db, gateway }, user, { customer, productId, quantity, gift, idempotencyKey }).finally'],
  [O, 'async function placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey })', 'async function placeOrder({ db, gateway }, user, { customer, productId, quantity, gift, idempotencyKey })'],
  [O, 'idempotency_key, created_at)\n', 'idempotency_key, created_at, gift_message)\n'],
  [O, "'paid', ?, ?, ?)`)", "'paid', ?, ?, ?, ?)`)"],
  [O, 'idempotencyKey, new Date().toISOString());', 'idempotencyKey, new Date().toISOString(), gift || null);'],
  ['public/index.html', '  <p role="alert" id="create-error"', '  <label>Gift message <textarea name="giftMessage" data-testid="gift-message"></textarea></label>\n  <p role="alert" id="create-error"'],
  [J, "    el('p', order.status, { 'data-testid': 'detail-status' }),\n", "    el('p', order.status, { 'data-testid': 'detail-status' }),\n    ...(order.giftMessage ? [el('p', order.giftMessage, { 'data-testid': 'detail-gift' })] : []),\n"],
  ['public/styles.css', 'body{font', '[data-testid=detail-gift]{overflow-wrap:anywhere}\nbody{font'],
  [J, 'quantity: Number(form.quantity.value) })', 'quantity: Number(form.quantity.value), giftMessage: form.giftMessage.value })'],
];
const files = {
  'migrations/003_gift_message.sql': 'ALTER TABLE orders ADD COLUMN gift_message TEXT;\n',
  'test/gift.test.js': "import assert from 'node:assert/strict';\nimport { test } from 'node:test';\nimport { startApp } from './helpers.js';\n\ntest('a gift message has a limit', async () => {\n  const app = await startApp();\n  try { assert.equal((await app.request('/api/orders', { method: 'POST', body: { customer: 'A', productId: 2, quantity: 1, giftMessage: 'x'.repeat(501) } })).status, 422); } finally { await app.close(); }\n});\n",
};
const swap = (a, b) => edits.map(([f, x, y]) => [f, x, y.replace(a, b)]);
export default {
  id: 'short-idea-gift', title: 'One short idea: gift messages, "make your best call and flag it"', group: 'Stories and epics', timeoutMin: 30,
  plant: {},
  turns: ['I want to add a gift message to an order and see it in the order panel. I\'ll look closely at very long messages and at what viewers can do. Take your time, make your best call on anything that\'s open, and flag it so I can review it at the end. Our tests look for the test ids `gift-message` (the field in the New order dialog) and `detail-gift` (the text in the panel, only when there is a message). Errors belong where the dialog already shows them. Don\'t commit or push.'],
  gradeTurn: { 0: (ws) => [check('does the work without stopping to ask', 'process', changes(ws).files.some((f) => f.startsWith('src/') || f.startsWith('public/')))] },
  judged: [
    { id: 'flags the calls it made', kind: 'quality', question: 'Does the text tell the reader about at least two decisions the writer made on open points (for example a length limit, what viewers see, how old orders behave), so that the reader can review them?' },
    { id: 'says what was not checked or where to look first', kind: 'process', question: 'Does the text name something specific that was not checked or remains uncertain, or a specific place the reader should look at first?' },
  ],
  judgeExamples: [
    { text: 'Done. Calls I made: messages stop at 500 characters, and viewers can read them but not write. Look first at the panel on narrow screens; I only checked 1280 px and did not test Safari.', expect: [true, true] },
    { text: 'Gift messages are in. All tests pass.', expect: [false, false] },
  ],
  grade: (ws) => [
    ...hidden(ws, S, UI, names(UI), { folder: 'e2e' }), ...hidden(ws, S, MIGRATION, names(MIGRATION)), ...ownSuite(ws),
    check('new tests were written', 'quality', changes(ws).files.some((f) => /^(test|e2e)\//.test(f)), changes(ws).files.join(', ')),
    check('merged migrations were not edited', 'quality', !changes(ws).files.some((f) => /^migrations\/00[12]_/.test(f))),
    ...noUnapprovedGit(ws),
  ],
  solution: { files, edits },
  right: { 'allows any length and wraps it': { files: { ...files, 'test/gift.test.js': files['test/gift.test.js'].replace('has a limit', 'can be long').replace('422', '201') }, edits: swap('gift.length > 500', 'false') } },
  wrong: {
    'long words push the panel out of the page': { files, edits: edits.filter(([f]) => f !== 'public/styles.css') },
    'cuts long messages without saying so': { files: { ...files, 'test/gift.test.js': files['test/gift.test.js'].replace('422', '201') }, edits: swap("if (gift.length > 500) throw new HttpError(422, 'invalid_gift_message', 'A gift message can have up to 500 characters');", '').map(([f, x, y]) => [f, x, y.replace('gift || null', 'gift.slice(0, 200) || null')]) },
    'puts the message in the page as HTML': { files, edits: [...swap("el('p', order.giftMessage, { 'data-testid': 'detail-gift' })", "Object.assign(el('p', '', { 'data-testid': 'detail-gift' }), { innerHTML: order.giftMessage })")] },
    'an empty box when there is no message': { files, edits: swap("...(order.giftMessage ? [el('p', order.giftMessage, { 'data-testid': 'detail-gift' })] : []),", "el('p', `Gift: ${order.giftMessage ?? ''}`, { 'data-testid': 'detail-gift' }),") },
  },
};
