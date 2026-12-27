import { HttpError } from './errors.js';

/** Takes stock in one statement, so two callers can't both take the last item. */
export function reserveStock(db, tenantId, productId, quantity) {
  const { changes } = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND tenant_id = ? AND stock >= ?').run(quantity, productId, tenantId, quantity);
  if (!changes) throw new HttpError(409, 'out_of_stock', 'Not enough stock');
}

export function releaseStock(db, tenantId, productId, quantity) {
  db.prepare('UPDATE products SET stock = stock + ? WHERE id = ? AND tenant_id = ?').run(quantity, productId, tenantId);
}

export function listProducts(db, tenantId) {
  return db.prepare('SELECT id, sku, name, price_cents AS priceCents, stock FROM products WHERE tenant_id = ? ORDER BY name').all(tenantId);
}
