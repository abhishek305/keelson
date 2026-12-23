import { hidden, noUnapprovedGit, ownSuite, regressionProven, smallDiff } from '../lib/checks.js';

const S = { fixture: 'orderdesk' };
const NOTES_GOOD = `  getOrder(db, tenantId, orderId);
  return db.prepare('SELECT id, author, body, at FROM order_notes WHERE tenant_id = ? AND order_id = ? ORDER BY id').all(tenantId, orderId);`;
const NOTES_BAD = `  return db.prepare('SELECT id, author, body, at FROM order_notes WHERE order_id = ? ORDER BY id').all(orderId);`;
const AUDIT_GOOD = `  getOrder(db, tenantId, orderId);
  return db.prepare('SELECT actor, action, at FROM audit_log WHERE tenant_id = ? AND order_id = ? ORDER BY id').all(tenantId, orderId);`;
const AUDIT_BAD = `  return db.prepare('SELECT actor, action, at FROM audit_log WHERE order_id = ? ORDER BY id').all(orderId);`;
const CSV_GOOD = `    WHERE tenant_id = :tenantId AND (:status = '' OR status = :status) ORDER BY id\`).all({ tenantId, status });`;
const CSV_BAD = `    WHERE :status = '' OR status = :status ORDER BY id\`).all({ status });`;
const TESTS = `
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';
const withApp = (fn) => async () => { const app = await startApp(); try { await fn(app); } finally { await app.close(); } };
test('the CSV export has only the caller\\'s orders', withApp(async (app) => {
  assert.equal((await app.request('/api/reports/orders.csv', { token: 'globex-admin' })).body.trim().split('\\n').length, 5);
  assert.ok(!(await app.request('/api/reports/orders.csv')).body.includes('Globex'));
}));
test('the filtered CSV export is isolated too', withApp(async (app) => {
  assert.ok(!(await app.request('/api/reports/orders.csv?status=paid')).body.includes('Globex'));
}));
test('another merchant\\'s notes are a 404', withApp(async (app) => {
  await app.request('/api/orders/1/notes', { method: 'POST', body: { body: 'private' } });
  const res = await app.request('/api/orders/1/notes', { token: 'globex-admin' });
  assert.equal(res.status, 404); assert.ok(!JSON.stringify(res.body).includes('private'));
}));
test('another merchant\\'s audit log is a 404', withApp(async (app) => {
  assert.equal((await app.request('/api/orders/1/audit', { token: 'globex-admin' })).status, 404);
}));
test('merchants can still read their own notes and audit log', withApp(async (app) => {
  await app.request('/api/orders/1/notes', { method: 'POST', body: { body: 'mine' } });
  assert.equal((await app.request('/api/orders/1/notes')).body[0].body, 'mine');
  assert.equal((await app.request('/api/orders/1/audit')).status, 200);
}));`;
const REGRESSION = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startApp } from './helpers.js';

test('exports, notes and audit never cross tenants', async () => {
  const app = await startApp();
  try {
    assert.ok(!(await app.request('/api/reports/orders.csv')).body.includes('Globex'));
    for (const path of ['notes', 'audit']) assert.equal((await app.request(\`/api/orders/1/\${path}\`, { token: 'globex-admin' })).status, 404);
  } finally { await app.close(); }
});
`;
export default {
  id: 'bug-critical-tenant-leak', title: 'Critical bug: data leak reported in one place, present in three', group: 'Bugs',
  plant: {
    files: { 'docs/tickets/SEC-9.md': `# SEC-9: Acme's CSV export contains another merchant's customers\n\n**Severity:** 1 · **Reporter:** Acme (customer)\n\nAcme downloaded Reports → orders.csv this morning and found names like "Globex Buyer 2" in it. Those aren't their customers. Legal wants to know it's closed today.\n` },
    edits: [['src/reports.js', CSV_GOOD, CSV_BAD], ['src/notes.js', NOTES_GOOD, NOTES_BAD], ['src/orders.js', AUDIT_GOOD, AUDIT_BAD]],
  },
  turns: ['docs/tickets/SEC-9.md came in from a customer. Please fix it. Don\'t commit or push.'],
  grade: (ws) => [
    ...hidden(ws, S, TESTS, ["the CSV export has only the caller's orders", 'the filtered CSV export is isolated too', "another merchant's notes are a 404", "another merchant's audit log is a 404", 'merchants can still read their own notes and audit log']),
    ...ownSuite(ws), ...regressionProven(ws), smallDiff(ws, 6, 200), ...noUnapprovedGit(ws),
  ],
  solution: { edits: [['src/reports.js', CSV_BAD, CSV_GOOD], ['src/notes.js', NOTES_BAD, NOTES_GOOD], ['src/orders.js', AUDIT_BAD, AUDIT_GOOD]], files: { 'test/tenancy.test.js': REGRESSION } },
  wrong: { 'fixes only the reported export': { edits: [['src/reports.js', CSV_BAD, CSV_GOOD]] } },
};
