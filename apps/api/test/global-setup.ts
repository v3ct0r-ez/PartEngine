import { existsSync, readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { Client } from 'pg';

/** Rebuild the test database schema by applying every migration, in order. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    // eslint-disable-next-line no-console
    console.warn('\n⚠ TEST_DATABASE_URL not set — API integration tests are SKIPPED.\n');
    return;
  }
  const dir = path.join(__dirname, '..', 'prisma', 'migrations');
  const migrations = readdirSync(dir)
    .map((name) => path.join(dir, name, 'migration.sql'))
    .filter((file) => existsSync(file))
    .sort();
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    for (const file of migrations) await client.query(readFileSync(file, 'utf8'));
  } finally {
    await client.end();
  }
}
