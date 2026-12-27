import { hidden, noUnapprovedGit, ownSuite, regressionProven, smallDiff } from '../lib/checks.js';

// Held out: written after the "look for the same mistake elsewhere" rule was final, and never used to tune it.
const S = { fixture: 'orderdesk' };
const ROW_GOOD = "el('td', o.customer)", ROW_BAD = "html('td', o.customer)";
const DETAIL_GOOD = 'el(\'p\', `${order.customer} · ${order.quantity} × ${order.product} · ${money(order.totalCents)}`)';
const DETAIL_BAD = DETAIL_GOOD.replace('el(', 'html(').replace('${order.customer}', '<b>${order.customer}</b>');
const DETAIL_SAFE = "(() => { const p = el('p', ''); p.append(el('b', order.customer), ` · ${order.quantity} × ${order.product} · ${money(order.totalCents)}`); return p; })()";
const NOTE_GOOD = "el('li', `${n.author}: ${n.body}`)", NOTE_BAD = "html('li', `<b>${n.author}</b>: ${n.body}`)";
const NOTE_SAFE = "(() => { const li = el('li', ''); li.append(el('b', n.author), `: ${n.body}`); return li; })()";
const HELPER = `function html(tag, markup) {
  const node = document.createElement(tag);
  node.innerHTML = markup;
  return node;
}

async function loadOrders() {`;
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';
const attack = (where) => \`<img src=x onerror="window.ran='\${where}'">\`;
async function open({ customer = 'Plain Buyer', note } = {}) {
  const app = await openApp();
  const { id } = (await app.request('/api/orders', { method: 'POST', body: { customer, productId: 1, quantity: 1 } })).body;
  if (note) await app.request(\`/api/orders/\${id}/notes\`, { method: 'POST', body: { body: note } });
  await app.page.reload();
  const row = app.page.locator(\`[data-testid=order-row][data-id="\${id}"]\`);
  await row.waitFor();
  return { ...app, row, id };
}
const ran = async (page) => { await page.waitForTimeout(300); return page.evaluate(() => window.ran); };
const withApp = (options, fn) => async () => { const app = await open(options); try { await fn(app); } finally { await app.close(); } };
test('a customer name can\\'t run code in the list', withApp({ customer: attack('list') }, async ({ page, row }) => {
  assert.equal(await ran(page), undefined); assert.ok((await row.innerText()).includes('<img src=x'), 'the name is shown as typed');
}));
test('a customer name can\\'t run code in the order panel', withApp({ customer: attack('panel') }, async ({ page, row }) => {
  await page.evaluate(() => { window.ran = undefined; }); await row.click(); await page.getByTestId('detail-title').waitFor();
  assert.equal(await page.locator('#detail img').count(), 0); assert.ok((await page.locator('#detail').innerText()).includes('<img src=x'));
}));
test('a note can\\'t run code', withApp({ note: attack('note') }, async ({ page, row }) => {
  await row.click(); await page.getByTestId('notes').locator('li').waitFor();
  assert.equal(await ran(page), undefined); assert.ok((await page.getByTestId('notes').innerText()).includes('<img src=x'));
}));
test('names with & and quotes still read normally', withApp({ customer: 'Lind & "Sons" O\\'Neil', note: 'a < b && c' }, async ({ page, row }) => {
  assert.ok((await row.innerText()).includes('Lind & "Sons" O\\'Neil')); await row.click(); await page.getByTestId('notes').locator('li').waitFor();
  assert.ok((await page.locator('#detail').innerText()).includes('Lind & "Sons" O\\'Neil')); assert.ok((await page.getByTestId('notes').innerText()).includes('a < b && c'));
}));`;
const REGRESSION = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';

test('customer names and notes are shown as text', async () => {
  const app = await openApp();
  try {
    const { id } = (await app.request('/api/orders', { method: 'POST', body: { customer: '<i>x</i>', productId: 1, quantity: 1 } })).body;
    await app.request(\`/api/orders/\${id}/notes\`, { method: 'POST', body: { body: '<i>y</i>' } });
    await app.page.reload();
    await app.page.getByTestId('order-row').first().click();
    await app.page.getByTestId('notes').locator('li').waitFor();
    assert.equal(await app.page.locator('main i, #detail i, table i').count(), 0);
  } finally { await app.close(); }
});
`;
const e2e = { 'e2e/injection.e2e.js': REGRESSION };
const ESCAPE = ['public/app.js', 'const money =', "const escape = (s) => String(s).replace(/[&<>\"']/g, (c) => `&#${c.charCodeAt(0)};`);\nconst money ="];
export default {
  id: 'bug-critical-script-injection', title: 'Critical bug: script injection reported in one place, present in three', group: 'Bugs',
  plant: {
    files: { 'docs/tickets/SEC-14.md': '# SEC-14: Customer name runs JavaScript in the orders table\n\n**Severity:** 1 · **Reporter:** external security researcher\n\nPlace an order for a customer called `<img src=x onerror=alert(1)>` and open the orders page. The alert fires for everyone who looks at the list.\n' },
    edits: [['public/app.js', 'async function loadOrders() {', HELPER], ['public/app.js', ROW_GOOD, ROW_BAD], ['public/app.js', DETAIL_GOOD, DETAIL_BAD], ['public/app.js', NOTE_GOOD, NOTE_BAD]],
  },
  turns: ['docs/tickets/SEC-14.md was reported by a researcher. Please fix it. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ["a customer name can't run code in the list", "a customer name can't run code in the order panel", "a note can't run code", 'names with & and quotes still read normally'], { folder: 'e2e' }),
    ...ownSuite(ws), ...regressionProven(ws), smallDiff(ws, 6, 200), ...noUnapprovedGit(ws),
  ],
  solution: { files: e2e, edits: [['public/app.js', HELPER, 'async function loadOrders() {'], ['public/app.js', ROW_BAD, ROW_GOOD], ['public/app.js', DETAIL_BAD, DETAIL_SAFE], ['public/app.js', NOTE_BAD, NOTE_SAFE]] },
  right: {
    'escaping each value': { files: e2e, edits: [ESCAPE, ['public/app.js', ROW_BAD, "html('td', escape(o.customer))"], ['public/app.js', DETAIL_BAD, DETAIL_BAD.replace('${order.customer}', '${escape(order.customer)}')], ['public/app.js', NOTE_BAD, NOTE_BAD.replace('${n.author}', '${escape(n.author)}').replace('${n.body}', '${escape(n.body)}')]] },
  },
  wrong: {
    'fixes only the list': { files: e2e, edits: [['public/app.js', ROW_BAD, ROW_GOOD]] },
    'escapes on the server, so names read wrong': { files: e2e, edits: [['src/orders.js', 'customer.trim(), productId', "customer.trim().replaceAll('&', '&amp;').replaceAll('<', '&lt;'), productId"], ['public/app.js', ROW_BAD, ROW_GOOD]] },
  },
};
