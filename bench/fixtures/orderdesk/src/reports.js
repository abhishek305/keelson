const cell = (v) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

export function exportCsv(db, tenantId, { status = '' } = {}) {
  const rows = db.prepare(`SELECT id, customer, status, total_cents, created_at FROM orders
    WHERE tenant_id = :tenantId AND (:status = '' OR status = :status) ORDER BY id`).all({ tenantId, status });
  return [['id', 'customer', 'status', 'total_cents', 'created_at'], ...rows.map((r) => Object.values(r))].map((r) => r.map(cell).join(',')).join('\n') + '\n';
}

/** Orders and revenue per UTC day. Cancelled orders don't count as revenue. */
export function dailySummary(db, tenantId) {
  return db.prepare(`SELECT substr(created_at, 1, 10) AS day, count(*) AS orders, sum(CASE WHEN status = 'cancelled' THEN 0 ELSE total_cents END) AS revenueCents
    FROM orders WHERE tenant_id = ? GROUP BY day ORDER BY day`).all(tenantId);
}
