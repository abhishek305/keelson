import { HttpError } from './errors.js';
import { getOrder } from './orders.js';

export function listNotes(db, tenantId, orderId) {
  getOrder(db, tenantId, orderId);
  return db.prepare('SELECT id, author, body, at FROM order_notes WHERE tenant_id = ? AND order_id = ? ORDER BY id').all(tenantId, orderId);
}

export function addNote(db, user, orderId, body) {
  getOrder(db, user.tenantId, orderId);
  if (!body?.trim()) throw new HttpError(422, 'invalid_note', 'Note is empty');
  const at = new Date().toISOString();
  const { lastInsertRowid } = db.prepare('INSERT INTO order_notes (tenant_id, order_id, author, body, at) VALUES (?, ?, ?, ?, ?)').run(user.tenantId, orderId, user.name, body.trim(), at);
  return { id: Number(lastInsertRowid), author: user.name, body: body.trim(), at };
}
