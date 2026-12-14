import { readFileSync } from 'node:fs';
import * as path from 'node:path';
import { Client } from 'pg';

/** Rebuild the test database schema from the baseline migration (0_init). */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    // eslint-disable-next-line no-console
    console.warn('\n⚠ TEST_DATABASE_URL not set — API integration tests are SKIPPED.\n');
    return;
  }
  const sql = readFileSync(path.join(__dirname, '..', 'prisma', 'migrations', '0_init', 'migration.sql'), 'utf8');
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    await client.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    await client.query(sql);
  } finally {
    await client.end();
  }
}
