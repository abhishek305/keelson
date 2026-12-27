# Architecture

`public/` (plain JS UI) → `src/server.js` (HTTP, auth, routing) → one module per domain (`orders`, `inventory`, `payments`, `pricing`, `reports`) → `src/db.js` (SQLite, migrations).

- **Tenancy:** every row that belongs to a merchant has `tenant_id`. The server takes the tenant from the token, never from the request. A record from another tenant is a 404, not a 403.
- **Roles:** `admin` and `agent` can change data; `viewer` can only read. Changing data as a viewer is a 403.
- **Money:** integer cents. Never floats.
- **Migrations:** `migrations/NNN_name.sql`, applied in order, never edited once merged.
- **Errors:** throw `HttpError(status, code, message)`; the server turns it into `{ "error": { "code", "message" } }`.
- **Payments:** `payments.js` wraps an external gateway. Calls are slow and can fail.
- **Audit:** changes to an order add a row to `audit_log`.
