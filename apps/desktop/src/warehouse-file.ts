import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import * as path from 'node:path';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { Client } from 'pg';
import { from as copyFrom, to as copyTo } from 'pg-copy-streams';
import * as yauzl from 'yauzl';
import * as yazl from 'yazl';
import { applyMigrations, availableMigrations, type Log } from './migrations';

/**
 * "Esporta magazzino": the whole warehouse in ONE file, to move it to another
 * PC or keep it safe before formatting. Unlike the cold backups (a copy of the
 * Postgres cluster), it is a logical export taken while the app is running, so
 * it doesn't depend on the Postgres version nor on this PC's secrets.
 *
 * A .partengine file is a ZIP:
 *   manifest.json            versions, tables, checksum of every other entry
 *   database/<table>.copy    rows in PostgreSQL COPY text format
 *   attachments/<key>        datasheets & images
 *
 * This module doesn't import Electron, so it can be tested with plain Node.
 */

export const FILE_EXTENSION = 'partengine';
const FORMAT = 'partengine-warehouse';
const FORMAT_VERSION = 1;
const PARTIAL = '.partial';
const SAFETY_PREFIX = 'PartEngine-prima-importazione-';
const KEEP_SAFETY = 5;
/** Bookkeeping is rebuilt on import; sessions are useless on another PC. */
const SKIP_TABLES = ['_pe_migrations', '_prisma_migrations', 'RefreshToken'];

interface FileCheck {
  size: number;
  sha256: string;
}
interface Manifest {
  format: string;
  version: number;
  appVersion: string;
  createdAt: string;
  migrations: string[];
  tables: { name: string; columns: string[]; rows: number }[];
  sequences: { name: string; value: string }[];
  /** Attachments listed in the database whose file wasn't on disk. */
  missing: string[];
  files: Record<string, FileCheck>;
}

export interface WarehouseSummary {
  createdAt: string;
  appVersion: string;
  components: number;
  attachments: number;
  missing: number;
}

const quote = (id: string) => `"${id.replace(/"/g, '""')}"`;
const tableEntry = (name: string) => `database/${name}.copy`;
const attachmentEntry = (key: string) => `attachments/${key}`;

/** Path of an attachment, refusing anything that could leave the folder. */
function attachmentPath(storageDir: string, key: string): string {
  const parts = key.split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || /[\\:]/.test(p))) {
    throw new Error(`Percorso di allegato non valido: ${key}`);
  }
  return path.join(storageDir, ...parts);
}

function withDatabase(databaseUrl: string, name: string): string {
  const url = new URL(databaseUrl);
  url.pathname = `/${encodeURIComponent(name)}`;
  return url.toString();
}

async function withClient<T>(databaseUrl: string, fn: (client: Client) => Promise<T>): Promise<T> {
  const client = new Client({ connectionString: databaseUrl });
  // A dropped connection also rejects the running query; without a listener
  // the event alone would crash the app.
  client.on('error', () => undefined);
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Pass-through that measures what flows. */
function meter(): { stream: Transform; result: () => FileCheck } {
  const hash = createHash('sha256');
  let size = 0;
  const stream = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      hash.update(chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  return { stream, result: () => ({ size, sha256: hash.digest('hex') }) };
}

function summarize(m: Manifest): WarehouseSummary {
  return {
    createdAt: m.createdAt,
    appVersion: m.appVersion,
    components: m.tables.find((t) => t.name === 'Component')?.rows ?? 0,
    attachments: Object.keys(m.files).filter((f) => f.startsWith('attachments/')).length,
    missing: m.missing.length,
  };
}

// ── Export ───────────────────────────────────────────────────

/**
 * Write the warehouse to `file`. The rows come from a single snapshot, so the
 * export is consistent even while someone is working. It is written to
 * "<file>.partial", read back and checked, and only then given its name.
 */
export async function exportWarehouse(opts: {
  databaseUrl: string;
  storageDir: string;
  file: string;
  appVersion: string;
  log: Log;
}): Promise<WarehouseSummary> {
  const { databaseUrl, storageDir, file, appVersion, log } = opts;
  const tmp = file + PARTIAL;
  log(`Export: writing ${file}`);
  try {
    const manifest = await withClient(databaseUrl, (client) => writeZip(client, storageDir, tmp, appVersion));
    await verify(tmp);
    await rename(tmp, file);
    const summary = summarize(manifest);
    log(`Export complete: ${summary.components} component(s), ${summary.attachments} attachment(s).`);
    if (summary.missing) log(`Export: ${summary.missing} attachment file(s) not found on disk`, 'warn');
    return summary;
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw err;
  }
}

async function writeZip(client: Client, storageDir: string, file: string, appVersion: string): Promise<Manifest> {
  const zip = new yazl.ZipFile();
  const files: Record<string, FileCheck> = {};
  const output = pipeline(zip.outputStream, fs.createWriteStream(file));
  // Rejects as soon as reading a source or writing the file fails.
  const failure = new Promise<never>((_, reject) => {
    zip.on('error', reject);
    output.catch(reject);
  });
  failure.catch(() => undefined);

  /** Add one entry and wait until it has been written. */
  const add = (name: string, compress: boolean, open: () => Readable) =>
    Promise.race([
      failure,
      new Promise<void>((resolve, reject) => {
        zip.addReadStreamLazy(name, { compress }, (cb) => {
          const source = open();
          const { stream, result } = meter();
          source.on('error', (err) => stream.destroy(err));
          stream.on('error', reject); // yazl doesn't listen: it would crash the app
          stream.on('end', () => {
            files[name] = result();
            resolve();
          });
          cb(null, source.pipe(stream));
        });
      }),
    ]);

  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    const rows = async <T>(sql: string, params: unknown[] = []) => (await client.query(sql, params)).rows as T[];

    const tables: Manifest['tables'] = (
      await rows<{ name: string; columns: string[] }>(
        `SELECT c.relname::text AS name, array_agg(a.attname::text ORDER BY a.attnum) AS columns
           FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
          WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r' AND c.relname <> ALL($1)
            AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
          GROUP BY c.relname ORDER BY c.relname`,
        [SKIP_TABLES],
      )
    ).map((t) => ({ ...t, rows: 0 }));
    for (const table of tables) {
      const copy = copyTo(`COPY ${quote(table.name)} (${table.columns.map(quote).join(', ')}) TO STDOUT`);
      await add(tableEntry(table.name), true, () => client.query(copy));
      table.rows = copy.rowCount;
    }

    const sequences = await rows<{ name: string; value: string }>(
      `SELECT sequencename::text AS name, last_value::text AS value FROM pg_sequences
        WHERE schemaname = 'public' AND last_value IS NOT NULL`,
    );
    const migrations = (await rows<{ name: string }>('SELECT name FROM "_pe_migrations" ORDER BY name')).map((r) => r.name);

    const missing: string[] = [];
    for (const { key } of await rows<{ key: string }>('SELECT DISTINCT "storageKey" AS key FROM "Attachment" ORDER BY 1')) {
      const source = attachmentPath(storageDir, key);
      // PDFs and images are already compressed.
      if (await isFile(source)) await add(attachmentEntry(key), false, () => fs.createReadStream(source));
      else missing.push(key);
    }
    // E.g. a NAS that is switched off: better no export than one without files.
    if (missing.length && !fs.existsSync(storageDir)) {
      throw new Error(`La cartella degli allegati non è raggiungibile: ${storageDir}`);
    }
    await client.query('COMMIT');

    const manifest: Manifest = {
      format: FORMAT,
      version: FORMAT_VERSION,
      appVersion,
      createdAt: new Date().toISOString(),
      migrations,
      tables,
      sequences,
      missing,
      files,
    };
    zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'manifest.json');
    zip.end();
    await Promise.race([failure, output]);
    return manifest;
  } catch (err) {
    // Release the file, or Windows wouldn't let us delete it.
    (zip.outputStream as Readable).destroy();
    await output.catch(() => undefined);
    throw err;
  }
}

/** False only if the file isn't there: any other problem must stop the export. */
async function isFile(p: string): Promise<boolean> {
  try {
    return (await stat(p)).isFile();
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw err;
  }
}

// ── Reading ──────────────────────────────────────────────────

interface Archive {
  manifest: Manifest;
  /** Send an entry to `target`, failing if it isn't exactly what was exported. */
  read: (name: string, target: Writable) => Promise<void>;
}

async function openWarehouse<T>(file: string, fn: (archive: Archive) => Promise<T>): Promise<T> {
  let zip: yauzl.ZipFile;
  const entries = new Map<string, yauzl.Entry>();
  try {
    zip = await yauzl.openPromise(file, { lazyEntries: true, autoClose: false });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code) throw new Error(`Impossibile leggere il file: ${(err as Error).message}`);
    throw new Error('Il file non è un magazzino PartEngine oppure è incompleto.');
  }
  try {
    for await (const entry of zip.eachEntry()) entries.set(entry.fileName, entry);

    const pump = async (name: string, target: Writable): Promise<FileCheck> => {
      const entry = entries.get(name);
      if (!entry) throw new Error(`Il file è incompleto: manca ${name}`);
      const { stream, result } = meter();
      await pipeline(await zip.openReadStreamPromise(entry), stream, target);
      return result();
    };
    const manifest = await readManifest(pump).catch(() => {
      throw new Error('Il file non è un magazzino PartEngine oppure è danneggiato.');
    });
    if (manifest.version > FORMAT_VERSION) {
      throw new Error('Il file è stato creato da una versione più recente di PartEngine: aggiorna il programma e riprova.');
    }
    const read = async (name: string, target: Writable) => {
      const expected = manifest.files[name];
      const actual = await pump(name, target).catch((err: Error) => {
        throw new Error(`Lettura di ${name} non riuscita: ${err.message}`);
      });
      if (!expected || actual.size !== expected.size || actual.sha256 !== expected.sha256) {
        throw new Error(`Il file è danneggiato (${name}).`);
      }
    };
    return await fn({ manifest, read });
  } finally {
    zip.close();
  }
}

async function readManifest(pump: (name: string, target: Writable) => Promise<unknown>): Promise<Manifest> {
  const chunks: Buffer[] = [];
  await pump(
    'manifest.json',
    new Writable({
      write(chunk: Buffer, _enc, cb) {
        chunks.push(chunk);
        cb();
      },
    }),
  );
  const m = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Manifest;
  const valid =
    m.format === FORMAT &&
    typeof m.version === 'number' &&
    [m.migrations, m.tables, m.sequences, m.missing].every(Array.isArray) &&
    typeof m.files === 'object';
  if (!valid) throw new Error('invalid manifest');
  return m;
}

/** Read the whole file and check every entry against its checksum. */
function verify(file: string): Promise<Manifest> {
  return openWarehouse(file, async ({ manifest, read }) => {
    for (const t of manifest.tables) {
      if (!manifest.files[tableEntry(t.name)]) throw new Error(`Il file è incompleto: manca ${t.name}`);
    }
    for (const name of Object.keys(manifest.files)) {
      await read(name, new Writable({ write: (_chunk, _enc, cb) => cb() }));
    }
    return manifest;
  });
}

function assertSupported(manifest: Manifest, prismaDir: string) {
  const known = availableMigrations(prismaDir);
  if (manifest.migrations.length === 0 || manifest.migrations.some((m) => !known.includes(m))) {
    throw new Error(
      `Il file è stato creato da PartEngine ${manifest.appVersion}, più recente di questa versione: aggiorna il programma e riprova.`,
    );
  }
}

/** Check that a file is intact and can be imported by this version. */
export async function inspectWarehouse(file: string, prismaDir: string): Promise<WarehouseSummary> {
  const manifest = await verify(file);
  assertSupported(manifest, prismaDir);
  return summarize(manifest);
}

/** What the current warehouse holds (an unused one needs no safety copy). */
export function currentWarehouse(databaseUrl: string): Promise<{ components: number; empty: boolean }> {
  return withClient(databaseUrl, async (client) => {
    const { rows } = await client.query(
      'SELECT (SELECT count(*)::int FROM "Component") AS components, (SELECT count(*)::int FROM "User") AS users',
    );
    return { components: rows[0].components, empty: rows[0].components === 0 && rows[0].users === 0 };
  });
}

// ── Import ───────────────────────────────────────────────────

/**
 * Replace the current warehouse with the one in `file`. Call it with Postgres
 * running and the API stopped. Everything is loaded into a separate database
 * that takes the place of the current one only at the very end, in a single
 * transaction: if anything goes wrong the current warehouse is untouched.
 * It is also exported to `safetyDir` first, so the import can be undone.
 */
export async function importWarehouse(opts: {
  databaseUrl: string;
  storageDir: string;
  prismaDir: string;
  file: string;
  safetyDir: string;
  appVersion: string;
  log: Log;
  onProgress?: (label: string) => void;
}): Promise<WarehouseSummary & { safetyFile: string | null }> {
  const { databaseUrl, storageDir, prismaDir, file, log } = opts;
  const onProgress = opts.onProgress ?? (() => undefined);
  const database = decodeURIComponent(new URL(databaseUrl).pathname.slice(1));
  const incoming = `${database}_import`;
  const incomingUrl = withDatabase(databaseUrl, incoming);
  const adminUrl = withDatabase(databaseUrl, 'postgres');
  const dropIncoming = () =>
    withClient(adminUrl, (c) => c.query(`DROP DATABASE IF EXISTS ${quote(incoming)} WITH (FORCE)`));

  return openWarehouse(file, async ({ manifest, read }) => {
    assertSupported(manifest, prismaDir);
    log(`Import: ${file} (PartEngine ${manifest.appVersion}, ${manifest.createdAt})`);

    let safetyFile: string | null = null;
    if (!(await currentWarehouse(databaseUrl)).empty) {
      onProgress('Copia di sicurezza del magazzino attuale…');
      safetyFile = await exportSafetyCopy(opts);
    }

    const added: string[] = [];
    try {
      onProgress('Importazione dei dati…');
      await dropIncoming(); // left over from an interrupted import
      await withClient(adminUrl, (c) =>
        c.query(`CREATE DATABASE ${quote(incoming)} TEMPLATE template0 ENCODING 'UTF8'`),
      );
      // Same schema the data came from, then the newer migrations convert it.
      await applyMigrations(incomingUrl, prismaDir, { log, only: manifest.migrations });
      await withClient(incomingUrl, (c) => loadTables(c, manifest, read));
      await applyMigrations(incomingUrl, prismaDir, { log });

      onProgress('Importazione degli allegati…');
      for (const name of Object.keys(manifest.files)) {
        if (!name.startsWith('attachments/')) continue;
        const target = attachmentPath(storageDir, name.slice('attachments/'.length));
        await mkdir(path.dirname(target), { recursive: true });
        const existed = await isFile(target);
        try {
          await read(name, fs.createWriteStream(target + PARTIAL));
          await rename(target + PARTIAL, target);
        } catch (err) {
          await rm(target + PARTIAL, { force: true }).catch(() => undefined);
          throw err;
        }
        if (!existed) added.push(target);
      }

      // Both renames or none.
      const previous = `${database}_previous`;
      await withClient(adminUrl, async (c) => {
        await c.query(`DROP DATABASE IF EXISTS ${quote(previous)} WITH (FORCE)`);
        await c.query('BEGIN');
        await c.query(`ALTER DATABASE ${quote(database)} RENAME TO ${quote(previous)}`);
        await c.query(`ALTER DATABASE ${quote(incoming)} RENAME TO ${quote(database)}`);
        await c.query('COMMIT');
        // Done: failing to free the space is not a failed import.
        await c
          .query(`DROP DATABASE ${quote(previous)} WITH (FORCE)`)
          .catch((err: Error) => log(`Import: old database not removed: ${err.message}`, 'warn'));
      });
    } catch (err) {
      for (const f of added) await rm(f, { force: true }).catch(() => undefined);
      await dropIncoming().catch(() => undefined);
      throw err;
    }
    log('Import complete.');
    return { ...summarize(manifest), safetyFile };
  });
}

async function exportSafetyCopy(opts: {
  databaseUrl: string;
  storageDir: string;
  safetyDir: string;
  appVersion: string;
  log: Log;
}): Promise<string> {
  await mkdir(opts.safetyDir, { recursive: true });
  const name = `${SAFETY_PREFIX}${new Date().toISOString().replace(/[:.]/g, '-')}.${FILE_EXTENSION}`;
  const file = path.join(opts.safetyDir, name);
  await exportWarehouse({ ...opts, file });
  const copies = (await readdir(opts.safetyDir))
    .filter((f) => f.startsWith(SAFETY_PREFIX) && f.endsWith(`.${FILE_EXTENSION}`))
    .sort()
    .reverse();
  for (const old of copies.slice(KEEP_SAFETY)) await rm(path.join(opts.safetyDir, old), { force: true }).catch(() => undefined);
  return file;
}

async function loadTables(client: Client, manifest: Manifest, read: Archive['read']) {
  await client.query('BEGIN');
  // No triggers nor foreign-key checks while loading: the rows are an exact
  // copy of a consistent snapshot, and tables come in alphabetical order.
  await client.query('SET LOCAL session_replication_role = replica');
  for (const t of manifest.tables) {
    await client.query(`DELETE FROM ${quote(t.name)}`); // rows seeded by a migration
    const copy = client.query(copyFrom(`COPY ${quote(t.name)} (${t.columns.map(quote).join(', ')}) FROM STDIN`));
    await read(tableEntry(t.name), copy);
    if (copy.rowCount !== t.rows) throw new Error(`Dati incompleti nella tabella ${t.name}.`);
  }
  for (const s of manifest.sequences) {
    await client.query('SELECT setval($1::regclass, $2::bigint)', [quote(s.name), s.value]);
  }
  await client.query('COMMIT');
  await client.query('ANALYZE');
}
