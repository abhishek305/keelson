import { openDb } from './db.js';
import { demoGateway } from './payments.js';
import { seed } from './seed.js';
import { createApp } from './server.js';

const db = openDb(process.env.DB_PATH ?? ':memory:');
if (!db.prepare('SELECT 1 FROM tenants LIMIT 1').get()) seed(db);
const port = Number(process.env.PORT ?? 3000);
createApp({ db, gateway: demoGateway() }).listen(port, () => console.log(`Orderdesk on http://localhost:${port}`));
