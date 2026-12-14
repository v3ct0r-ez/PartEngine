import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import * as path from 'node:path';
import type { DesktopConfig } from './config';
import { log } from './log';

const PREFIX = 'partengine-backup-';
const PARTIAL = '.partial';

export interface BackupInfo {
  name: string;
  at: Date;
  /** true = full backup (database + attachments + secrets); false = legacy DB-only copy. */
  complete: boolean;
}

/**
 * Cold backups to a user-chosen folder (e.g. a NAS), taken on shutdown while
 * PostgreSQL is STOPPED so the copy is consistent (pg_dump isn't shipped with
 * embedded-postgres). A backup is a folder with everything needed to restore
 * on this or another PC:
 *
 *   partengine-backup-<timestamp>/
 *     pgdata/         the database cluster
 *     attachments/    datasheets & images
 *     secrets.json    DB password + JWT secrets (the cluster needs its password)
 *     manifest.json   app version & date
 *
 * Copies are written to "<name>.partial" and renamed only when complete, so an
 * interrupted copy never counts as a backup nor pushes a good one out.
 */
export class BackupService {
  constructor(
    private readonly cfg: DesktopConfig,
    private readonly secretsFile: string,
    private readonly appVersion: string,
  ) {}

  get enabled(): boolean {
    return !!this.cfg.backupDir;
  }

  list(): BackupInfo[] {
    if (!this.cfg.backupDir || !existsSync(this.cfg.backupDir)) return [];
    return readdirSync(this.cfg.backupDir)
      .filter((d) => d.startsWith(PREFIX) && !d.endsWith(PARTIAL))
      .map((d) => {
        const dir = path.join(this.cfg.backupDir, d);
        return { name: d, at: statSync(dir).mtime, complete: existsSync(path.join(dir, 'manifest.json')) };
      })
      .sort((a, b) => b.at.getTime() - a.at.getTime());
  }

  /** Full cold backup (call only with Postgres stopped). Prunes to backupKeep (≥1). */
  backupColdSync(): string | null {
    if (!this.enabled) return null;
    if (!existsSync(path.join(this.cfg.dataDir, 'PG_VERSION'))) return null;
    const ts = new Date().toISOString().replace(/[:.]/g, '-');
    const final = path.join(this.cfg.backupDir, `${PREFIX}${ts}`);
    const tmp = final + PARTIAL;
    try {
      mkdirSync(this.cfg.backupDir, { recursive: true });
      this.cleanupPartials();
      log(`Backup: copying data → ${final}`);
      cpSync(this.cfg.dataDir, path.join(tmp, 'pgdata'), { recursive: true });
      if (existsSync(this.cfg.storageDir)) {
        cpSync(this.cfg.storageDir, path.join(tmp, 'attachments'), { recursive: true });
      }
      if (existsSync(this.secretsFile)) cpSync(this.secretsFile, path.join(tmp, 'secrets.json'));
      writeFileSync(
        path.join(tmp, 'manifest.json'),
        JSON.stringify({ format: 2, appVersion: this.appVersion, createdAt: new Date().toISOString() }, null, 2),
      );
      renameSync(tmp, final);
      this.prune();
      log('Backup complete.');
      return final;
    } catch (err) {
      log(`Backup failed: ${(err as Error).message}`, 'error');
      rmSync(tmp, { recursive: true, force: true });
      return null;
    }
  }

  private cleanupPartials() {
    for (const d of readdirSync(this.cfg.backupDir)) {
      if (d.startsWith(PREFIX) && d.endsWith(PARTIAL)) {
        rmSync(path.join(this.cfg.backupDir, d), { recursive: true, force: true });
      }
    }
  }

  private prune() {
    const keep = Math.max(1, this.cfg.backupKeep);
    for (const old of this.list().slice(keep)) {
      rmSync(path.join(this.cfg.backupDir, old.name), { recursive: true, force: true });
    }
  }

  // ── Restore ────────────────────────────────────────────────

  /** Folder of a backup, validated (must be one of ours and look restorable). */
  private backupPath(name: string): string {
    if (!name.startsWith(PREFIX) || name.includes('/') || name.includes('\\') || name.endsWith(PARTIAL)) {
      throw new Error('Backup non valido');
    }
    const dir = path.join(this.cfg.backupDir, name);
    const pgdata = existsSync(path.join(dir, 'pgdata', 'PG_VERSION')) ? path.join(dir, 'pgdata') : dir;
    if (!existsSync(path.join(pgdata, 'PG_VERSION'))) throw new Error('Il backup non contiene un database valido');
    return dir;
  }

  /** Mark a backup to be restored at the next start (applied before Postgres starts). */
  requestRestore(name: string, markerFile: string) {
    this.backupPath(name);
    writeFileSync(markerFile, JSON.stringify({ name, backupDir: this.cfg.backupDir }), { mode: 0o600 });
  }

  /**
   * Apply a pending restore, if any. Must run BEFORE Postgres starts and BEFORE
   * the secrets are loaded. The current data is moved aside (not deleted) to
   * "<dir>.before-restore", so a wrong restore can still be undone by hand.
   * Returns true if a restore was applied (the caller reloads its config).
   */
  static applyPendingRestore(cfg: DesktopConfig, secretsFile: string, markerFile: string): boolean {
    if (!existsSync(markerFile)) return false;
    let req: { name: string; backupDir: string };
    try {
      req = JSON.parse(readFileSync(markerFile, 'utf8'));
    } finally {
      rmSync(markerFile, { force: true }); // never loop on a broken marker
    }
    const svc = new BackupService({ ...cfg, backupDir: req.backupDir }, secretsFile, '');
    const src = svc.backupPath(req.name);
    const full = existsSync(path.join(src, 'pgdata', 'PG_VERSION'));
    log(`Restore: applying backup ${req.name} (${full ? 'complete' : 'database only'})`);

    const setAside = (target: string) => {
      if (!existsSync(target)) return;
      const aside = `${target}.before-restore`;
      rmSync(aside, { recursive: true, force: true }); // keep only the latest safety copy
      try {
        renameSync(target, aside);
      } catch {
        cpSync(target, aside, { recursive: true }); // e.g. across volumes
        rmSync(target, { recursive: true, force: true });
      }
      log(`Restore: previous data kept in ${aside}`);
    };

    setAside(cfg.dataDir);
    cpSync(full ? path.join(src, 'pgdata') : src, cfg.dataDir, { recursive: true });
    // Postgres refuses a data dir readable by others ("invalid permissions") on
    // POSIX; the copy is created with default permissions, so tighten it.
    try {
      chmodSync(cfg.dataDir, 0o700);
    } catch {
      /* not applicable on every filesystem (e.g. Windows) */
    }
    if (full && existsSync(path.join(src, 'attachments'))) {
      setAside(cfg.storageDir);
      cpSync(path.join(src, 'attachments'), cfg.storageDir, { recursive: true });
    }
    // The restored cluster only accepts the password it was created with.
    if (full && existsSync(path.join(src, 'secrets.json'))) {
      if (existsSync(secretsFile)) cpSync(secretsFile, `${secretsFile}.before-restore`);
      cpSync(path.join(src, 'secrets.json'), secretsFile);
    }
    log('Restore complete.');
    return true;
  }
}
