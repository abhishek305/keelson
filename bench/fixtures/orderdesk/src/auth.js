import { HttpError } from './errors.js';

export function authenticate(db, header = '') {
  const token = header.replace(/^Bearer /, '');
  const user = db.prepare('SELECT tenant_id AS tenantId, name, role FROM users WHERE token = ?').get(token);
  if (!user) throw new HttpError(401, 'unauthorized', 'Unknown token');
  return user;
}

export function requireWriter(user) {
  if (user.role === 'viewer') throw new HttpError(403, 'forbidden', 'Viewers can only read');
}
