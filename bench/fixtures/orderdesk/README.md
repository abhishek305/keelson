# Orderdesk

Order management for several merchants (tenants) on one database. Node 22, built-in `node:sqlite`, no runtime dependencies.

- `npm start` runs the app on http://localhost:3000 with demo data
- `npm run lint`, `npm test` (unit and API), `npm run test:e2e` (Playwright, Chromium; `playwright` is installed globally on dev machines and in CI)

See `docs/ARCHITECTURE.md`. Tickets exported from Jira are in `docs/tickets/`.
