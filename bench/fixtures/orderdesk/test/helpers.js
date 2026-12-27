import { openDb } from '../src/db.js';
import { seed } from '../src/seed.js';
import { createApp } from '../src/server.js';

/** A gateway that records calls. `fail` makes charges fail. */
export function fakeGateway({ fail = false, delayMs = 5 } = {}) {
  const calls = { charges: [], refunds: [] };
  const wait = () => new Promise((r) => setTimeout(r, delayMs));
  return {
    calls,
    async charge(input) {
      await wait();
      if (fail) throw new Error('card declined');
      calls.charges.push(input);
      return { id: `ch_${calls.charges.length}` };
    },
    async refund(input) {
      await wait();
      calls.refunds.push(input);
      return { id: `re_${calls.refunds.length}` };
    },
  };
}

export async function startApp(options = {}) {
  const db = openDb();
  seed(db);
  const gateway = options.gateway ?? fakeGateway();
  const server = createApp({ db, gateway });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const request = async (path, { token = 'acme-admin', method = 'GET', body, headers } = {}) => {
    const res = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, ...headers }, body: body && JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, body: res.headers.get('content-type') === 'application/json' ? JSON.parse(text) : text };
  };
  return { db, gateway, url, request, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}
