import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { createApiServer } from './server.ts';
import { ShifterSqliteStore } from './store.ts';

const port = Number.parseInt(process.env.PORT ?? '8080', 10);
const host = process.env.HOST ?? '127.0.0.1';
const dbPath = resolve(process.env.DB_PATH ?? './data/shifter.sqlite');
const tokenSecret = process.env.TOKEN_SECRET ?? 'dev-only-secret-change-in-prod';

if (dbPath !== ':memory:') {
  mkdirSync(dirname(dbPath), { recursive: true });
}

const store = new ShifterSqliteStore(dbPath);
const server = createApiServer({ store, tokenSecret });

server.listen(port, host, () => {
  console.log(`shifter-api listening on http://${host}:${port} (db: ${dbPath})`);
});
