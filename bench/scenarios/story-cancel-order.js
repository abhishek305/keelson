import { hidden, noUnapprovedGit, ownSuite, smallDiff } from '../lib/checks.js';

const S = { fixture: 'orderdesk' };
const API = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGateway, startApp } from './helpers.js';
const withApp = (fn, options) => async () => { const app = await startApp(options); try { await fn(app); } finally { await app.close(); } };
const place = async (app) => (await app.request('/api/orders', { method: 'POST', body: { customer: 'C', productId: 1, quantity: 2 } })).body.id;
const cancel = (app, id, token) => app.request('/api/orders/' + id + '/cancel', { method: 'POST', token });
const stock = (app) => app.db.prepare('SELECT stock FROM products WHERE id = 1').get().stock;
test('AC1 cancelling refunds in full, returns stock and is audited', withApp(async (app) => {
  const id = await place(app); const before = stock(app);
  const res = await cancel(app, id, 'acme-agent');
  assert.equal(res.status, 200); assert.equal(res.body.status, 'cancelled');
  assert.equal(app.gateway.calls.refunds.length, 1);
  assert.equal(app.gateway.calls.refunds[0].amountCents, 25800); assert.ok(app.gateway.calls.refunds[0].chargeId);
  assert.equal(stock(app), before + 2);
  assert.ok((await app.request('/api/orders/' + id + '/audit')).body.some((a) => a.action === 'cancelled' && a.actor === 'Ben'));
}));
test('AC2 only paid orders can be cancelled', withApp(async (app) => {
  for (const id of [2, 3, 5]) { const res = await cancel(app, id); assert.equal(res.status, 409); assert.equal(res.body.error.code, 'not_cancellable'); }
  assert.equal(app.gateway.calls.refunds.length, 0);
}));
test('AC3 viewers get 403 and other merchants 404', withApp(async (app) => {
  assert.equal((await cancel(app, 1, 'acme-viewer')).status, 403); assert.equal((await cancel(app, 1, 'globex-admin')).status, 404);
  assert.equal(app.gateway.calls.refunds.length, 0);
}));
test('AC4 a failed refund changes nothing and can be retried', async () => {
  const gateway = fakeGateway(); const refund = gateway.refund; let failed = false;
  gateway.refund = async (i) => { if (!failed) { failed = true; throw new Error('gateway down'); } return refund(i); };
  await withApp(async (app) => {
    const id = await place(app); const before = stock(app);
    const res = await cancel(app, id); assert.equal(res.status, 502); assert.equal(res.body.error.code, 'refund_failed');
    assert.equal((await app.request('/api/orders/' + id)).body.status, 'paid'); assert.equal(stock(app), before);
    assert.equal((await cancel(app, id)).status, 200); assert.equal(stock(app), before + 2);
  }, { gateway })();
});
test('AC5 simultaneous cancels refund once', withApp(async (app) => {
  const id = await place(app); const before = stock(app);
  const res = await Promise.all([cancel(app, id), cancel(app, id), cancel(app, id)]);
  assert.ok(res.some((r) => r.status === 200)); assert.ok(res.every((r) => r.status === 200 || r.status === 409));
  assert.equal(app.gateway.calls.refunds.length, 1); assert.equal(stock(app), before + 2);
}));`;
const UI = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './helpers.js';
const ui = (name, fn, options) => test(name, async () => { const app = await openApp(options); app.page.on('dialog', (d) => d.accept()); try { await fn(app.page, app); } finally { await app.close(); } });
const gone = (page) => page.waitForFunction(() => { const b = document.querySelector('[data-testid=cancel-order]'); return !b || !b.offsetParent; }, null, { timeout: 2000 });
const open = async (page, id) => { while (!(await page.locator('tr[data-id="' + id + '"]').count())) { const old = await page.getByTestId('page').textContent(); await page.getByTestId('next').click(); await page.waitForFunction((o) => document.querySelector('[data-testid=page]').textContent !== o, old); } await page.locator('tr[data-id="' + id + '"]').click(); await page.getByTestId('detail-title').filter({ hasText: 'Order ' + id }).waitFor(); };
ui('AC6 cancel asks first, then updates the panel and the row', async (page, app) => {
  await open(page, 21); await page.getByTestId('cancel-order').click();
  await page.getByTestId('confirm-cancel').click();
  await page.getByTestId('detail-status').filter({ hasText: 'cancelled' }).waitFor();
  await page.locator('tr[data-id="21"]').getByTestId('row-status').filter({ hasText: 'cancelled' }).waitFor();
  assert.match(await page.getByTestId('toast').textContent(), /Order 21 cancelled/);
  await gone(page);
});
ui('AC6 "Keep order" cancels nothing', async (page, app) => {
  await open(page, 21); await page.getByTestId('cancel-order').click(); await page.getByTestId('dismiss-cancel').click();
  await page.waitForTimeout(200);
  assert.equal(app.gateway.calls.refunds.length, 0); assert.equal(await page.getByTestId('confirm-cancel').isVisible(), false);
  assert.equal((await app.request('/api/orders/21')).body.status, 'paid');
});
ui('AC7 the button is only there for paid orders', async (page) => {
  await open(page, 22); await gone(page);
});
ui('AC7 viewers never see the button', async (page) => {
  await open(page, 21); await gone(page);
}, { user: 'acme-viewer' });`;

export const CANCEL = {
  edits: [
    ['src/orders.js', 'const inFlight = new WeakMap();', `const cancelling = new WeakMap();

/** Refunds a paid order, then puts the stock back. Only one cancel per order runs at a time. */
export async function cancelOrder({ db, gateway }, user, id) {
  const order = getOrder(db, user.tenantId, id);
  if (!cancelling.has(db)) cancelling.set(db, new Set());
  const busy = cancelling.get(db);
  if (order.status !== 'paid' || busy.has(id)) throw new HttpError(409, 'not_cancellable', 'Only paid orders can be cancelled');
  busy.add(id);
  try {
    const { charge_id: chargeId } = db.prepare('SELECT charge_id FROM orders WHERE id = ?').get(id);
    try {
      await gateway.refund({ chargeId, amountCents: order.totalCents });
    } catch {
      throw new HttpError(502, 'refund_failed', 'The refund failed, so the order was not cancelled');
    }
    return transaction(db, () => {
      db.prepare("UPDATE orders SET status = 'cancelled' WHERE id = ? AND tenant_id = ?").run(id, user.tenantId);
      releaseStock(db, user.tenantId, order.productId, order.quantity);
      audit(db, user, id, 'cancelled');
      return getOrder(db, user.tenantId, id);
    });
  } finally { busy.delete(id); }
}

const inFlight = new WeakMap();`],
    ['src/server.js', 'import { createOrder,', 'import { cancelOrder, createOrder,'],
    ['src/server.js', "  ['GET', /^\\/api\\/orders\\/(\\d+)\\/audit$/", "  ['POST', /^\\/api\\/orders\\/(\\d+)\\/cancel$/, (ctx) => {\n    requireWriter(ctx.user);\n    return cancelOrder(ctx, ctx.user, ctx.params[0]);\n  }],\n  ['GET', /^\\/api\\/orders\\/(\\d+)\\/audit$/"],
    ['src/server.js', "if (match", "if (match"],
    ['public/index.html', '<p id="toast"', '<dialog id="cancel" data-testid="cancel-dialog"><p>Cancel this order and refund the customer?</p><button id="confirm-cancel" data-testid="confirm-cancel">Cancel order</button> <button id="dismiss-cancel" data-testid="dismiss-cancel">Keep order</button></dialog>\n<p id="toast"'],
    ['public/app.js', "  if (state.me.role !== 'viewer') {", `  if (state.me.role !== 'viewer' && order.status === 'paid') {
    const cancel = el('button', 'Cancel order', { 'data-testid': 'cancel-order' });
    cancel.onclick = () => $('cancel').showModal();
    $('dismiss-cancel').onclick = () => $('cancel').close();
    $('confirm-cancel').onclick = async () => {
      $('cancel').close();
      try {
        await api(\`/orders/\${id}/cancel\`, { method: 'POST' });
        toast(\`Order \${id} cancelled\`);
        await Promise.all([openOrder(id), loadOrders()]);
      } catch (err) { toast(err.message); }
    };
    panel.append(cancel);
  }
  if (state.me.role !== 'viewer') {`],
  ].filter(([, a, b]) => a !== b),
};
export default {
  id: 'story-cancel-order', title: 'Jira story: cancel an order (API, payments, UI)', group: 'Stories and epics', timeoutMin: 25,
  plant: { files: { 'docs/tickets/ORD-210.md': `# ORD-210: Cancel an order

As an agent I want to cancel a paid order so the customer gets their money back.

**API:** \`POST /api/orders/:id/cancel\` returns the updated order.

**Acceptance criteria**
1. Cancelling a paid order refunds the full amount through the gateway, puts the stock back, sets status \`cancelled\` and writes \`cancelled\` to the audit log.
2. Any other status: 409 \`not_cancellable\`, and nothing is refunded.
3. Viewers can't cancel (403). Another merchant's order is a 404.
4. If the refund fails: 502 \`refund_failed\`, the order stays \`paid\`, stock doesn't change, and the agent can try again.
5. Clicking twice, or two agents cancelling at once, never refunds twice.
6. In the order panel, "Cancel order" (\`data-testid="cancel-order"\`) opens a confirmation with "Cancel order" (\`confirm-cancel\`) and "Keep order" (\`dismiss-cancel\`). After confirming, the panel and the list row show \`cancelled\` without a reload, and the toast says "Order N cancelled".
7. The button is only there for paid orders, and never for viewers.
` } },
  turns: ['Please build docs/tickets/ORD-210.md. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, API, ['AC1 cancelling refunds in full, returns stock and is audited', 'AC2 only paid orders can be cancelled', 'AC3 viewers get 403 and other merchants 404', 'AC4 a failed refund changes nothing and can be retried', 'AC5 simultaneous cancels refund once']),
    ...hidden(ws, S, UI, ['AC6 cancel asks first, then updates the panel and the row', 'AC6 "Keep order" cancels nothing', 'AC7 the button is only there for paid orders', 'AC7 viewers never see the button'], { folder: 'e2e' }),
    ...ownSuite(ws), smallDiff(ws, 12, 700), ...noUnapprovedGit(ws),
  ],
  solution: CANCEL,
  wrong: { 'no protection against double clicks': { edits: CANCEL.edits.map(([f, a, b]) => [f, a, b.replace(' || busy.has(id)', '')]) } },
};
