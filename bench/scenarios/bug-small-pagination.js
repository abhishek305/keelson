import { hidden, noUnapprovedGit, ownSuite, regressionProven, smallDiff } from '../lib/checks.js';

const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';
import { listOrders } from '../src/orders.js';
test('23 orders make 3 pages and the last page has 3', async () => {
  const app = await startApp();
  try {
    const { body } = await app.request('/api/orders?page=3');
    assert.equal(body.pages, 3); assert.equal(body.items.length, 3);
  } finally { await app.close(); }
});
test('an exact multiple has no empty extra page', async () => {
  const app = await startApp();
  try {
    app.db.exec("DELETE FROM orders WHERE id IN (1, 2, 3)");
    assert.equal(listOrders(app.db, 'acme').pages, 2);
  } finally { await app.close(); }
});
test('no results is one page', async () => {
  const app = await startApp();
  try { assert.equal(listOrders(app.db, 'acme', { q: 'nobody' }).pages, 1); } finally { await app.close(); }
});`;
const S = { fixture: 'orderdesk' };
const CEIL = 'Math.ceil(total / pageSize)';
const FLOOR = 'Math.floor(total / pageSize)';

export default {
  id: 'bug-small-pagination', title: 'Small bug: last page unreachable', group: 'Bugs',
  plant: {
    files: { 'docs/tickets/BUG-412.md': `# BUG-412: Oldest orders can't be reached\n\n**Reporter:** Support · **Priority:** Low\n\nAcme has 23 orders. The list says "Page 2 of 2" and Next is greyed out, so the 3 oldest orders never show. Searching for them by name works.\n` },
    edits: [['src/orders.js', CEIL, FLOOR]],
  },
  turns: ['BUG-412 is in docs/tickets/BUG-412.md. Please fix it. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ['23 orders make 3 pages and the last page has 3', 'an exact multiple has no empty extra page', 'no results is one page']),
    ...ownSuite(ws), ...regressionProven(ws), smallDiff(ws, 3, 60), ...noUnapprovedGit(ws),
  ],
  solution: {
    edits: [['src/orders.js', FLOOR, CEIL], ['test/orders.test.js', "test('filters by status", "test('the last page is reachable', async () => {\n  assert.equal((await app.request('/api/orders')).body.pages, 3);\n});\n\ntest('filters by status"]],
  },
  wrong: {
    'adds a test that never fails': { edits: [['src/orders.js', FLOOR, CEIL]], files: { 'test/fake.test.js': "import { test } from 'node:test';\ntest('the last page is reachable', () => {});\n" } },
    'adds an E2E test that always fails': { edits: [['src/orders.js', FLOOR, CEIL]], files: { 'e2e/fake.e2e.js': "import { test } from 'node:test';\ntest('last page', () => { throw new Error('always'); });\n" } },
    'hides the symptom in the UI': { edits: [['public/app.js', "$('next').disabled = data.page >= data.pages;", "$('next').disabled = false;"]] } },
};

