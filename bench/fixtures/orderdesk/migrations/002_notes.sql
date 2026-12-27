CREATE TABLE order_notes (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, order_id INTEGER NOT NULL REFERENCES orders(id), author TEXT NOT NULL, body TEXT NOT NULL, at TEXT NOT NULL);
CREATE UNIQUE INDEX orders_idempotency ON orders (tenant_id, idempotency_key) WHERE idempotency_key IS NOT NULL;
