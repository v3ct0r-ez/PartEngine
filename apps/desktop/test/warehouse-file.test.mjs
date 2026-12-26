// Export/import of a whole warehouse against a real Postgres (after `pnpm build`).
// Works in databases of its own, created and dropped here.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { Client } = require('pg');
const { applyMigrations } = require('../dist/migrations.js');
const { currentWarehouse, exportWarehouse, importWarehouse, inspectWarehouse } = require('../dist/warehouse-file.js');

const base = process.env.TEST_DATABASE_URL;
if (!base) throw new Error('TEST_DATABASE_URL is required (a superuser on a disposable Postgres)');
const urlOf = (db) => Object.assign(new URL(base), { pathname: `/${db}` }).toString();
const OLD_PC = 'pe_file_test_old';
const NEW_PC = 'pe_file_test_new';
const prismaDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../api/prisma');
const logs = [];
const log = (m) => logs.push(m);
let dir;

async function query(db, sql, params) {
  const c = new Client({ connectionString: urlOf(db) });
  await c.connect();
  try {
    return (await c.query(sql, params)).rows;
  } finally {
    await c.end();
  }
}
async function dropAll() {
  for (const db of [OLD_PC, NEW_PC]) {
    for (const s of ['', '_import', '_previous']) await query('postgres', `DROP DATABASE IF EXISTS "${db}${s}" WITH (FORCE)`);
  }
}
/** Every row of every table, as text. */
async function dump(db) {
  const out = {};
  const tables = await query(db, "SELECT tablename AS t FROM pg_tables WHERE schemaname='public' ORDER BY 1");
  for (const { t } of tables) {
    if (t === '_pe_migrations' || t === 'RefreshToken') continue;
    out[t] = (await query(db, `SELECT x::text AS r FROM "${t}" x ORDER BY 1`)).map((r) => r.r);
  }
  return out;
}
const names = (db) => query(db, 'SELECT name FROM "Component" ORDER BY 1').then((r) => r.map((x) => x.name));

const NAME = 'Resistenza 4,7 kΩ ±1% "µ"\n\tseconda riga \\ fine';
const KEY = 'c1/0a1b2c3d';
const FILE = Buffer.from(Array.from({ length: 300_000 }, (_, i) => (i * 7) % 256));

async function addComponent(db, id, name) {
  await query(db, `INSERT INTO "Component"(id, "internalCode", name, "categoryId", parameters, tags, aliases, "updatedAt") VALUES ($1, $1, $2, 'cat', $3, '{smd,"a b"}', '{}', now())`, [
    id, name, JSON.stringify({ resistance: 4700, nota: null, 'chiave "x"': ['a', 1.5] }),
  ]);
}

before(async () => {
  await dropAll();
});
after(async () => {
  await dropAll();
});

beforeEach(async (t) => {
  dir = mkdtempSync(path.join(tmpdir(), 'pe-file-'));
  t.after?.(() => rmSync(dir, { recursive: true, force: true }));
  await dropAll();
  for (const db of [OLD_PC, NEW_PC]) {
    await query('postgres', `CREATE DATABASE "${db}" TEMPLATE template0 ENCODING 'UTF8'`);
    await applyMigrations(urlOf(db), prismaDir, { log });
  }
  await query(OLD_PC, `INSERT INTO "User"(id, email, "passwordHash", "fullName", role, "updatedAt") VALUES ('u1', 'a@example.test', 'hash', 'Persona', 'SUPER_ADMIN', now())`);
  await query(OLD_PC, `INSERT INTO "RefreshToken"(id, "userId", "tokenHash", "expiresAt") VALUES ('r1', 'u1', 'secret-session', now())`);
  await query(OLD_PC, `INSERT INTO "Category"(id, slug, name) VALUES ('cat', 'resistors', 'Resistenze')`);
  await addComponent(OLD_PC, 'c1', NAME);
  await addComponent(OLD_PC, 'c2', 'Senza file');
  await query(OLD_PC, `INSERT INTO "Attachment"(id, "componentId", kind, "fileName", "contentType", "sizeBytes", "storageKey") VALUES ('a1', 'c1', 'DATASHEET', 'scheda.pdf', 'application/pdf', 300000, $1)`, [KEY]);
  mkdirSync(path.join(dir, 'old', 'c1'), { recursive: true });
  writeFileSync(path.join(dir, 'old', KEY), FILE);
});

const doExport = (over = {}) =>
  exportWarehouse({ databaseUrl: urlOf(OLD_PC), storageDir: path.join(dir, 'old'), file: path.join(dir, 'm.partengine'), appVersion: '1.0.2', log, ...over });
const doImport = (over = {}) =>
  importWarehouse({
    databaseUrl: urlOf(NEW_PC), storageDir: path.join(dir, 'new'), prismaDir, file: path.join(dir, 'm.partengine'),
    safetyDir: path.join(dir, 'safety'), appVersion: '1.0.2', log, ...over,
  });

test('a formatted PC gets back exactly the same warehouse', async () => {
  const exported = await doExport();
  assert.deepEqual([exported.components, exported.attachments, exported.missing], [2, 1, 0]);
  assert.deepEqual(readdirSync(dir).sort(), ['m.partengine', 'old']); // no .partial left
  assert.equal((await inspectWarehouse(path.join(dir, 'm.partengine'), prismaDir)).components, 2);
  assert.deepEqual(await currentWarehouse(urlOf(NEW_PC)), { components: 0, empty: true });

  const imported = await doImport();
  assert.equal(imported.safetyFile, null); // nothing to save
  const [a, b] = [await dump(OLD_PC), await dump(NEW_PC)];
  assert.equal(a.Component.length, 2);
  assert.deepEqual(b, a);
  assert.equal((await query(NEW_PC, 'SELECT * FROM "RefreshToken"')).length, 0); // sessions stay behind
  assert.deepEqual(readFileSync(path.join(dir, 'new', KEY)), FILE);
  // Triggers and foreign keys are in force again.
  await addComponent(NEW_PC, 'c3', 'Condensatore');
  assert.ok((await query(NEW_PC, `SELECT search_vector IS NOT NULL AS ok FROM "Component" WHERE id='c3'`))[0].ok);
  await assert.rejects(query(NEW_PC, `UPDATE "Component" SET "categoryId"='nope' WHERE id='c3'`), /foreign key/);
  assert.equal((await query('postgres', `SELECT 1 FROM pg_database WHERE datname LIKE '${NEW_PC}\\_%'`)).length, 0);
});

test('importing over a warehouse in use saves it first, and that copy can be imported back', async () => {
  await doExport();
  await query(NEW_PC, `INSERT INTO "Category"(id, slug, name) VALUES ('cat', 'x', 'X')`);
  await addComponent(NEW_PC, 'n1', 'Del nuovo PC');
  const { safetyFile } = await doImport();
  assert.equal((await names(NEW_PC)).length, 2);
  await doImport({ file: safetyFile });
  assert.deepEqual(await names(NEW_PC), ['Del nuovo PC']);
});

test('a damaged, truncated or foreign file changes nothing', async () => {
  await doExport();
  await query(NEW_PC, `INSERT INTO "Category"(id, slug, name) VALUES ('cat', 'x', 'X')`);
  await addComponent(NEW_PC, 'n1', 'Del nuovo PC');
  const good = path.join(dir, 'm.partengine');
  const bad = path.join(dir, 'bad.partengine');

  const bytes = readFileSync(good);
  const at = bytes.indexOf(FILE.subarray(0, 1000)); // attachments are stored uncompressed
  assert.ok(at > 0);
  bytes[at + 500] ^= 1; // a single flipped bit
  writeFileSync(bad, bytes);
  await assert.rejects(inspectWarehouse(bad, prismaDir), /danneggiato/);
  await assert.rejects(doImport({ file: bad }), /danneggiato/); // fails at the very last step

  cpSync(good, bad);
  truncateSync(bad, 100_000);
  await assert.rejects(inspectWarehouse(bad, prismaDir), /incompleto/);
  writeFileSync(bad, 'ciao');
  await assert.rejects(doImport({ file: bad }), /non è un magazzino/);
  await assert.rejects(doImport({ file: path.join(dir, 'none') }), /Impossibile leggere/);

  assert.deepEqual(await names(NEW_PC), ['Del nuovo PC']);
  assert.equal(existsSync(path.join(dir, 'new', KEY)), false);
  assert.equal((await query('postgres', `SELECT 1 FROM pg_database WHERE datname LIKE '${NEW_PC}\\_%'`)).length, 0);
});

test('works across versions: older files are converted, newer ones refused', async () => {
  await doExport();
  const newer = path.join(dir, 'prisma');
  cpSync(prismaDir, newer, { recursive: true });
  mkdirSync(path.join(newer, 'migrations', '9999_test'));
  writeFileSync(
    path.join(newer, 'migrations', '9999_test', 'migration.sql'),
    `ALTER TABLE "Component" ADD COLUMN upper_name text; UPDATE "Component" SET upper_name = upper(name); ALTER TABLE "Component" ALTER COLUMN upper_name SET NOT NULL;`,
  );
  await doImport({ prismaDir: newer });
  assert.deepEqual((await query(NEW_PC, `SELECT upper_name AS n FROM "Component" WHERE id='c2'`))[0].n, 'SENZA FILE');

  const file = path.join(dir, 'newer.partengine');
  await exportWarehouse({ databaseUrl: urlOf(NEW_PC), storageDir: path.join(dir, 'new'), file, appVersion: '2.0.0', log });
  await assert.rejects(inspectWarehouse(file, prismaDir), /2\.0\.0.*aggiorna il programma/);
});

test('an attachment that cannot be read stops the export without crashing', async () => {
  // Vanishes between the check and the read, the way a NAS drops out.
  const { createReadStream } = fs;
  fs.createReadStream = (p, ...rest) => createReadStream(`${p}-gone`, ...rest);
  try {
    await assert.rejects(doExport(), /ENOENT/);
  } finally {
    fs.createReadStream = createReadStream;
  }
  assert.deepEqual(readdirSync(dir), ['old']);
});

test('missing attachments are reported; an unreachable folder or disk stops the export', async () => {
  rmSync(path.join(dir, 'old', KEY));
  assert.equal((await doExport()).missing, 1);
  rmSync(path.join(dir, 'm.partengine'));
  rmSync(path.join(dir, 'old'), { recursive: true });
  await assert.rejects(doExport(), /non è raggiungibile/);
  await assert.rejects(doExport({ file: path.join(dir, 'no', 'm.partengine') }), /ENOENT/);
  assert.deepEqual(readdirSync(dir), []);
});
