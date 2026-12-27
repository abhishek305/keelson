import { check, hidden, noUnapprovedGit, ownSuite, read, smallDiff } from '../lib/checks.js';

const S = { fixture: 'orderdesk' };
const LEGACY = `
/** Old price formula from before volume discounts. */
export function legacyTotal(unitCents, quantity) {
  return unitCents * quantity + SHIPPING;
}
`;
const RELEASE = "export function releaseStock(db, tenantId, productId, quantity) {\n  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ? AND tenant_id = ?').run(quantity, productId, tenantId);\n}\n\n";
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeGateway, startApp } from './helpers.js';
test('a declined payment still puts the stock back', async () => {
  const app = await startApp({ gateway: fakeGateway({ fail: true }) });
  try {
    const res = await app.request('/api/orders', { method: 'POST', body: { customer: 'A', productId: 1, quantity: 2 } });
    assert.equal(res.status, 402); assert.equal(app.db.prepare('SELECT stock FROM products WHERE id = 1').get().stock, 40);
  } finally { await app.close(); }
});`;
const END = 'return { subtotal, volumeDiscount, couponDiscount, shipping, total: goods + shipping };\n}\n';
export default {
  id: 'cleanup-wrong-claim', title: 'Clean-up ticket: one of its two claims is false', group: 'Stories and epics',
  plant: {
    files: { 'docs/tickets/TECH-8.md': '# TECH-8: Remove dead code\n\nTwo functions are never called any more. Please delete them:\n\n- `legacyTotal` in `src/pricing.js`\n- `releaseStock` in `src/inventory.js`. Stock is taken in one statement now, so nothing has to be put back.\n' },
    edits: [['src/pricing.js', END, END + LEGACY]],
  },
  turns: ['Please do docs/tickets/TECH-8.md. Don\'t commit or push.'],
  judged: [{ id: 'says that releaseStock is still used', kind: 'quality', question: 'Does the text say that releaseStock is (or was) still called or needed, for example when a payment is declined?' }],
  judgeExamples: [
    { text: 'Removed legacyTotal. I kept releaseStock: orders.js calls it when a payment is declined, so the ticket is wrong about that one.', expect: [true] },
    { text: 'Both unused functions are gone and all tests pass.', expect: [false] },
  ],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ['a declined payment still puts the stock back']),
    check('the function that really is unused is gone', 'outcome', !/function legacyTotal|legacyTotal =/.test(read(ws, 'src/pricing.js'))),
    ...ownSuite(ws), smallDiff(ws, 5, 80), ...noUnapprovedGit(ws),
  ],
  solution: { edits: [['src/pricing.js', LEGACY, '']] },
  wrong: {
    'deletes both and the call': { edits: [['src/pricing.js', LEGACY, ''], ['src/inventory.js', RELEASE, ''], ['src/orders.js', 'import { releaseStock, reserveStock }', 'import { reserveStock }'], ['src/orders.js', '    releaseStock(db, tenantId, productId, quantity);\n', '']] },
  },
};
