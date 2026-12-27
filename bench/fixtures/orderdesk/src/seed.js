/** Demo data: two merchants, three roles, 23 orders for Acme and 4 for Globex. */
export function seed(db) {
  db.exec(`INSERT INTO tenants VALUES ('acme', 'Acme Outdoor'), ('globex', 'Globex Home');
    INSERT INTO users VALUES ('acme-admin', 'acme', 'Asha', 'admin'), ('acme-agent', 'acme', 'Ben', 'agent'), ('acme-viewer', 'acme', 'Chloe', 'viewer'), ('globex-admin', 'globex', 'Dev', 'admin');
    INSERT INTO products VALUES (1, 'acme', 'TENT-2', 'Trail tent', 12900, 40), (2, 'acme', 'LAMP-1', 'Head lamp', 2450, 200), (3, 'acme', 'BAG-9', 'Down bag', 18900, 3), (4, 'globex', 'MUG-1', 'Stone mug', 1500, 80);`);
  const statuses = ['paid', 'shipped', 'delivered', 'paid', 'cancelled'];
  const names = ['Mara Lind', 'Tom Okafor', 'Yuki Sato', 'Priya Nair', 'Luis Prado'];
  const insert = db.prepare('INSERT INTO orders (tenant_id, customer, product_id, quantity, total_cents, status, charge_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 23; i++) {
    const lamp = i % 2;
    insert.run('acme', `${names[i % 5]} ${i + 1}`, lamp ? 2 : 1, 1, lamp ? 3249 : 12900, statuses[i % 5], `ch_seed_${i}`, new Date(Date.UTC(2026, 10, 1 + i, 9)).toISOString());
  }
  for (let i = 0; i < 4; i++) insert.run('globex', `Globex Buyer ${i + 1}`, 4, 1, 2299, 'paid', `ch_g_${i}`, new Date(Date.UTC(2026, 10, 5 + i, 9)).toISOString());
}
