import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { Client } from 'pg';
import type { DesktopConfig } from './config';
import { log } from './log';
import { applyMigrations } from './migrations';
import { assertPortFree } from './ports';

// embedded-postgres is ESM-only; imported dynamically (await import) inside
// start() since this is a CommonJS module. Held loosely-typed (thin wrapper).
type EmbeddedPostgresInstance = {
  initialise: () => Promise<void>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  createDatabase: (name: string) => Promise<void>;
};

/**
 * Manages an embedded PostgreSQL instance bundled inside the app — no Docker, no
 * system Postgres. First launch initialises a data dir under the user's app-data
 * folder; every launch starts the server, ensures the DB exists, and applies any
 * pending SQL migrations.
 */
export class DatabaseManager {
  private pg?: EmbeddedPostgresInstance;

  constructor(
    private readonly cfg: DesktopConfig,
    private readonly onProgress: (label: string) => void = () => undefined,
  ) {}

  async start(): Promise<void> {
    const firstRun = !fs.existsSync(path.join(this.cfg.dataDir, 'PG_VERSION'));
    fs.mkdirSync(this.cfg.dataDir, { recursive: true });
    await assertPortFree(this.cfg.pgPort, 'database');

    const { default: EmbeddedPostgresCtor } = (await import('embedded-postgres')) as {
      default: new (opts: Record<string, unknown>) => EmbeddedPostgresInstance;
    };
    this.pg = new EmbeddedPostgresCtor({
      databaseDir: this.cfg.dataDir,
      user: this.cfg.pgUser,
      password: this.cfg.pgPassword,
      port: this.cfg.pgPort,
      persistent: true,
      // Force UTF-8: on Windows initdb otherwise defaults to WIN1252, which
      // cannot store symbols like "Ω"/"µ"/"°C" used in component units
      // ("no equivalent in encoding WIN1252"). --no-locale uses the C locale,
      // which is compatible with UTF-8. Applies to FIRST init only.
      initdbFlags: ['--encoding=UTF8', '--no-locale'],
      // Route Postgres' own output into the app log: in the packaged GUI app
      // console output is lost, and it's the only place startup failures
      // (bad data dir, lock file, port…) are explained.
      onLog: (m: unknown) => {
        const line = String(m ?? '').trim();
        if (line) log(`[pg] ${line}`);
      },
      onError: (e: unknown) => log(`[pg] ${e instanceof Error ? e.message : String(e ?? '')}`, 'error'),
    });

    try {
      if (firstRun) {
        this.onProgress('Inizializzazione database (prima esecuzione)…');
        await this.pg.initialise();
      }
      this.onProgress('Avvio del database PostgreSQL…');
      await this.pg.start();
    } catch (err) {
      // embedded-postgres rejects with no reason; point the user at the log.
      throw new Error(
        `Il database non si è avviato${err instanceof Error && err.message ? `: ${err.message}` : ''}. ` +
          'Dettagli nel file di log (righe [pg]).',
      );
    }
    this.started = true;

    // Checked on EVERY launch (not only the first): if a previous first run was
    // interrupted between initdb and CREATE DATABASE, this repairs it.
    await this.ensureDatabase();
    await applyMigrations(this.cfg.databaseUrl, this.cfg.prismaDir, {
      log,
      onPending: () => this.onProgress('Applicazione delle migrazioni…'),
    });
  }

  private started = false;

  private async ensureDatabase(): Promise<void> {
    const client = new Client({
      host: '127.0.0.1',
      port: this.cfg.pgPort,
      user: this.cfg.pgUser,
      password: this.cfg.pgPassword,
      database: 'postgres',
    });
    await client.connect();
    try {
      const { rowCount } = await client.query('SELECT 1 FROM pg_database WHERE datname = $1', [
        this.cfg.pgDatabase,
      ]);
      if (!rowCount) {
        this.onProgress('Creazione del database…');
        await client.query(`CREATE DATABASE "${this.cfg.pgDatabase.replace(/"/g, '')}"`);
      }
    } finally {
      await client.end();
    }
  }

  /**
   * Stop Postgres cleanly. embedded-postgres' own stop() hard-kills the server
   * on Windows (taskkill /f), so every quit was a crash: crash recovery on the
   * next start, a stale postmaster.pid and only crash-consistent backups. We use
   * `pg_ctl stop -m fast` (clean checkpoint + shutdown) and fall back to the
   * library stop only if that fails. Throws if the server could not be stopped,
   * so the caller skips the cold backup of a possibly-running cluster.
   */
  async stop(): Promise<void> {
    if (!this.pg || !this.started) return;
    log('Stopping PostgreSQL…');
    try {
      await this.pgCtlStop();
      this.started = false;
      log('PostgreSQL stopped.');
      return;
    } catch (err) {
      log(`pg_ctl stop failed (${(err as Error).message}); falling back`, 'warn');
    }
    await this.pg.stop();
    this.started = false;
  }

  private async pgCtlStop(): Promise<void> {
    const platform = process.platform === 'win32' ? 'windows' : process.platform;
    const pkg = `@embedded-postgres/${platform}-${process.arch}`;
    const { pg_ctl } = (await import(pkg)) as { pg_ctl: string };
    await new Promise<void>((resolve, reject) => {
      execFile(
        pg_ctl,
        ['stop', '-D', this.cfg.dataDir, '-m', 'fast', '-w', '-t', '60'],
        { windowsHide: true },
        (err, _stdout, stderr) => (err ? reject(new Error(stderr?.trim() || err.message)) : resolve()),
      );
    });
  }
}
