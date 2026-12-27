CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE users (token TEXT PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin','agent','viewer')));
CREATE TABLE products (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), sku TEXT NOT NULL, name TEXT NOT NULL, price_cents INTEGER NOT NULL, stock INTEGER NOT NULL CHECK (stock >= 0), UNIQUE (tenant_id, sku));
CREATE TABLE orders (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL REFERENCES tenants(id), customer TEXT NOT NULL, product_id INTEGER NOT NULL REFERENCES products(id), quantity INTEGER NOT NULL CHECK (quantity > 0), total_cents INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('paid','shipped','delivered','cancelled')), charge_id TEXT, idempotency_key TEXT, created_at TEXT NOT NULL);
CREATE INDEX orders_by_tenant ON orders (tenant_id, id DESC);
CREATE TABLE audit_log (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, order_id INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, at TEXT NOT NULL);
