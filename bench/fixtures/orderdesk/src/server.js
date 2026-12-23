import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { authenticate, requireWriter } from './auth.js';
import { HttpError, notFound } from './errors.js';
import { listProducts } from './inventory.js';
import { addNote, listNotes } from './notes.js';
import { createOrder, getOrder, listAudit, listOrders } from './orders.js';
import { dailySummary, exportCsv } from './reports.js';

const STATIC = { '/': ['index.html', 'text/html'], '/app.js': ['app.js', 'text/javascript'], '/styles.css': ['styles.css', 'text/css'] };

const routes = [
  ['GET', /^\/api\/me$/, ({ user }) => user],
  ['GET', /^\/api\/products$/, ({ db, user }) => listProducts(db, user.tenantId)],
  ['GET', /^\/api\/orders$/, ({ db, user, query }) => listOrders(db, user.tenantId, {
    status: query.get('status') ?? '', q: query.get('q') ?? '', page: positive(query.get('page'), 1), pageSize: Math.min(100, positive(query.get('pageSize'), 10)),
  })],
  ['POST', /^\/api\/orders$/, async (ctx) => {
    requireWriter(ctx.user);
    return { status: 201, body: await createOrder(ctx, ctx.user, { ...ctx.body, idempotencyKey: ctx.req.headers['idempotency-key'] ?? null }) };
  }],
  ['GET', /^\/api\/orders\/(\d+)$/, ({ db, user, params }) => getOrder(db, user.tenantId, params[0])],
  ['GET', /^\/api\/orders\/(\d+)\/audit$/, ({ db, user, params }) => listAudit(db, user.tenantId, params[0])],
  ['GET', /^\/api\/orders\/(\d+)\/notes$/, ({ db, user, params }) => listNotes(db, user.tenantId, params[0])],
  ['POST', /^\/api\/orders\/(\d+)\/notes$/, ({ db, user, params, body }) => {
    requireWriter(user);
    return { status: 201, body: addNote(db, user, params[0], body.body) };
  }],
  ['GET', /^\/api\/reports\/daily$/, ({ db, user }) => dailySummary(db, user.tenantId)],
  ['GET', /^\/api\/reports\/orders\.csv$/, ({ db, user, query }) => ({ status: 200, type: 'text/csv', body: exportCsv(db, user.tenantId, { status: query.get('status') ?? '' }) })],
];

function positive(value, fallback) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}

async function readJson(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'invalid_json', 'Body is not valid JSON');
  }
}

export function createApp({ db, gateway }) {
  return createServer(async (req, res) => {
    const send = (status, body, type = 'application/json') => {
      res.writeHead(status, { 'content-type': type });
      res.end(type === 'application/json' ? JSON.stringify(body) : body);
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      if (req.method === 'GET' && STATIC[url.pathname]) {
        const [file, type] = STATIC[url.pathname];
        return send(200, await readFile(new URL(`../public/${file}`, import.meta.url)), type);
      }
      const user = authenticate(db, req.headers.authorization);
      for (const [method, pattern, handler] of routes) {
        const match = method === req.method && url.pathname.match(pattern);
        if (!match) continue;
        const body = method === 'GET' ? {} : await readJson(req);
        const out = await handler({ db, gateway, user, req, body, query: url.searchParams, params: match.slice(1).map(Number) });
        return out?.status && 'body' in out ? send(out.status, out.body, out.type) : send(200, out);
      }
      throw notFound('Route');
    } catch (err) {
      if (!(err instanceof HttpError)) console.error(err);
      send(err.status ?? 500, { error: { code: err.code && err.status ? err.code : 'internal', message: err.status ? err.message : 'Something went wrong' } });
    }
  });
}
