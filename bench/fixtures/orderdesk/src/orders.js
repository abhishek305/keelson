import { transaction } from './db.js';
import { HttpError, notFound } from './errors.js';
import { releaseStock, reserveStock } from './inventory.js';
import { quote } from './pricing.js';

const COLUMNS = `o.id, o.customer, o.product_id AS productId, p.name AS product, o.quantity,
  o.total_cents AS totalCents, o.status, o.created_at AS createdAt`;
const FROM = 'FROM orders o JOIN products p ON p.id = o.product_id';

export function listOrders(db, tenantId, { status = '', q = '', page = 1, pageSize = 10 } = {}) {
  const where = 'WHERE o.tenant_id = :tenantId AND (:status = \'\' OR o.status = :status) AND instr(lower(o.customer), lower(:q)) > 0';
  const total = db.prepare(`SELECT count(*) AS n ${FROM} ${where}`).get({ tenantId, status, q }).n;
  const items = db.prepare(`SELECT ${COLUMNS} ${FROM} ${where} ORDER BY o.id DESC LIMIT :limit OFFSET :offset`)
    .all({ tenantId, status, q, limit: pageSize, offset: (page - 1) * pageSize });
  return { items, total, page, pageSize, pages: Math.max(1, Math.ceil(total / pageSize)) };
}

export function getOrder(db, tenantId, id) {
  const order = db.prepare(`SELECT ${COLUMNS} ${FROM} WHERE o.tenant_id = ? AND o.id = ?`).get(tenantId, id);
  if (!order) throw notFound('Order');
  return order;
}

export function audit(db, user, orderId, action) {
  db.prepare('INSERT INTO audit_log (tenant_id, order_id, actor, action, at) VALUES (?, ?, ?, ?, ?)').run(user.tenantId, orderId, user.name, action, new Date().toISOString());
}

export function listAudit(db, tenantId, orderId) {
  getOrder(db, tenantId, orderId);
  return db.prepare('SELECT actor, action, at FROM audit_log WHERE tenant_id = ? AND order_id = ? ORDER BY id').all(tenantId, orderId);
}

const inFlight = new WeakMap();

/** Reserves stock, charges, then saves. The same idempotency key always returns the same order. */
export async function createOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey = null }) {
  if (!customer?.trim()) throw new HttpError(422, 'invalid_customer', 'Customer is required');
  if (!idempotencyKey) return placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey });
  if (!inFlight.has(db)) inFlight.set(db, new Map());
  const pending = inFlight.get(db);
  const key = `${user.tenantId}:${idempotencyKey}`;
  if (!pending.has(key)) {
    pending.set(key, placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey }).finally(() => pending.delete(key)));
  }
  return pending.get(key);
}

async function placeOrder({ db, gateway }, user, { customer, productId, quantity, idempotencyKey }) {
  const { tenantId } = user;
  const existing = idempotencyKey && db.prepare('SELECT id FROM orders WHERE tenant_id = ? AND idempotency_key = ?').get(tenantId, idempotencyKey);
  if (existing) return getOrder(db, tenantId, existing.id);
  const product = db.prepare('SELECT price_cents FROM products WHERE id = ? AND tenant_id = ?').get(productId, tenantId);
  if (!product) throw notFound('Product');
  const { total } = quote({ unitCents: product.price_cents, quantity });
  reserveStock(db, tenantId, productId, quantity);
  let charge;
  try {
    charge = await gateway.charge({ amountCents: total, idempotencyKey });
  } catch {
    releaseStock(db, tenantId, productId, quantity);
    throw new HttpError(402, 'payment_failed', 'The payment was declined');
  }
  return transaction(db, () => {
    const { lastInsertRowid } = db.prepare(`INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, idempotency_key, created_at)
      VALUES (?, ?, ?, ?, ?, 'paid', ?, ?, ?)`).run(tenantId, customer.trim(), productId, quantity, total, charge.id, idempotencyKey, new Date().toISOString());
    audit(db, user, lastInsertRowid, 'created');
    return getOrder(db, tenantId, lastInsertRowid);
  });
}
