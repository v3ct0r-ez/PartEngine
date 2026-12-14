import { app } from 'electron';
import { appendFileSync, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

const MAX_BYTES = 10 * 1024 * 1024; // rotate at 10 MB
const KEEP = 5; // partengine.log + .1 … .5
const CHECK_EVERY = 500; // stat the file only every N writes

function logDir(): string {
  // app.getPath('logs') throws before the app is ready; fall back to a temp dir
  // so the earliest startup crashes are still captured.
  try {
    return app.getPath('logs');
  } catch {
    return path.join(os.tmpdir(), 'PartEngine-logs');
  }
}

let writes = 0;

/** Size-based rotation: partengine.log → .1 → … → .5 (oldest dropped). */
function rotateIfNeeded(file: string) {
  if (writes++ % CHECK_EVERY !== 0) return;
  try {
    if (!existsSync(file) || statSync(file).size < MAX_BYTES) return;
    rmSync(`${file}.${KEEP}`, { force: true });
    for (let i = KEEP - 1; i >= 1; i--) {
      if (existsSync(`${file}.${i}`)) renameSync(`${file}.${i}`, `${file}.${i + 1}`);
    }
    renameSync(file, `${file}.1`);
  } catch {
    /* rotation is best-effort */
  }
}

/**
 * Append a timestamped line to console and the app log.
 *
 * Writes are SYNCHRONOUS (appendFileSync): a buffered stream would lose its
 * contents if the process crashes hard during startup, which is exactly when we
 * most need the log. Synchronous append guarantees each line is on disk. The
 * file is rotated by size so a long-running LAN server can't fill the disk.
 */
export function log(message: string, level: 'info' | 'warn' | 'error' = 'info'): void {
  const line = `[${new Date().toISOString()}] [${level}] ${message}`;
  // eslint-disable-next-line no-console
  console[level === 'info' ? 'log' : level](line);
  try {
    const dir = logDir();
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'partengine.log');
    rotateIfNeeded(file);
    appendFileSync(file, line + '\n');
  } catch {
    /* logging must never crash the launcher */
  }
}
