import { app } from 'electron';
import { ChildProcess, spawn } from 'node:child_process';
import * as http from 'node:http';
import type { DesktopConfig } from './config';
import { log } from './log';
import { assertPortFree } from './ports';

type ServiceName = 'api' | 'web';

/** Max automatic restarts of a crashed service within RESTART_WINDOW_MS. */
const MAX_RESTARTS = 5;
const RESTART_WINDOW_MS = 5 * 60_000;

/**
 * Starts the NestJS API and the Next.js server as child Node processes, using
 * the Node runtime bundled inside Electron (ELECTRON_RUN_AS_NODE=1) so the
 * machine needs no separate Node install. Waits for each to become healthy.
 *
 * After startup, a service that crashes is restarted automatically (with
 * backoff); if it keeps crashing, `onFatal` is called so the app can tell the
 * user instead of silently showing errors.
 */
export class ServiceManager {
  private procs: Partial<Record<ServiceName, ChildProcess>> = {};
  private stopping = false;
  private restarts: Record<ServiceName, number[]> = { api: [], web: [] };
  private recentStderr: Record<ServiceName, string[]> = { api: [], web: [] };

  constructor(
    private readonly cfg: DesktopConfig,
    private readonly onProgress: (label: string) => void = () => undefined,
    private readonly onFatal: (message: string) => void = () => undefined,
  ) {}

  get webUrl(): string {
    return `http://127.0.0.1:${this.cfg.webPort}`;
  }

  private baseEnv(): NodeJS.ProcessEnv {
    return {
      ...process.env,
      ELECTRON_RUN_AS_NODE: '1',
      DATABASE_URL: this.cfg.databaseUrl,
      JWT_ACCESS_SECRET: this.cfg.jwtAccessSecret,
      JWT_REFRESH_SECRET: this.cfg.jwtRefreshSecret,
      STORAGE_DIR: this.cfg.storageDir,
      // The real app version (set from the release tag at build time), not a
      // build-machine env var that is never present at runtime.
      APP_VERSION: app.getVersion(),
    };
  }

  private spec(name: ServiceName): { entry: string; env: NodeJS.ProcessEnv } {
    if (name === 'api') {
      return {
        entry: this.cfg.apiEntry,
        env: {
          ...this.baseEnv(),
          API_PORT: String(this.cfg.apiPort),
          // Bind host controls local-only vs LAN exposure.
          HOST: this.cfg.host,
          WEB_ORIGIN: `http://localhost:${this.cfg.webPort},http://127.0.0.1:${this.cfg.webPort}`,
        },
      };
    }
    return {
      entry: this.cfg.webEntry,
      env: {
        ...this.baseEnv(),
        PORT: String(this.cfg.webPort),
        HOSTNAME: this.cfg.host,
        NEXT_PUBLIC_API_URL: `http://127.0.0.1:${this.cfg.apiPort}`,
      },
    };
  }

  async start(): Promise<void> {
    // Fail fast with a clear message if another program holds our ports —
    // otherwise we'd wait for a timeout, or even talk to the wrong server.
    await assertPortFree(this.cfg.apiPort, 'servizio API', this.cfg.host);
    await assertPortFree(this.cfg.webPort, 'interfaccia', this.cfg.host);

    this.onProgress('Avvio del servizio API…');
    await this.launch('api');
    log('API is healthy.');

    this.onProgress("Avvio dell'interfaccia…");
    await this.launch('web');
    log('Web UI is up.');
  }

  /** Spawn a service and wait until it's ready (or fail fast if it exits). */
  private launch(name: ServiceName): Promise<void> {
    const { entry, env } = this.spec(name);
    const child = spawn(process.execPath, [entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.procs[name] = child;
    this.pipeOutput(name, child);

    const ready =
      name === 'api'
        ? this.waitForHealth(`http://127.0.0.1:${this.cfg.apiPort}/api/health`, 60_000)
        : this.waitForWeb(this.webUrl, 60_000);

    return new Promise<void>((resolve, reject) => {
      let settled = false;
      const onEarlyExit = (code: number | null) => {
        if (settled) return;
        settled = true;
        const tail = this.recentStderr[name].slice(-3).join(' | ');
        reject(new Error(`Il servizio ${name === 'api' ? 'API' : 'interfaccia'} si è chiuso durante l'avvio (codice ${code})${tail ? `: ${tail}` : ''}`));
      };
      child.once('exit', onEarlyExit);
      ready.then(
        () => {
          if (settled) return;
          settled = true;
          child.off('exit', onEarlyExit);
          child.on('exit', (code) => this.onCrash(name, code));
          resolve();
        },
        (err) => {
          if (settled) return;
          settled = true;
          child.kill();
          reject(err);
        },
      );
    });
  }

  /** A running service died: restart with backoff, or give up and report. */
  private onCrash(name: ServiceName, code: number | null) {
    if (this.stopping) return;
    log(`Service ${name} exited unexpectedly (${code})`, 'error');
    const now = Date.now();
    this.restarts[name] = this.restarts[name].filter((t) => now - t < RESTART_WINDOW_MS);
    if (this.restarts[name].length >= MAX_RESTARTS) {
      this.onFatal(
        `Il servizio ${name === 'api' ? 'API' : 'interfaccia'} continua a chiudersi in modo anomalo. ` +
          'Riavvia PartEngine; se il problema persiste, controlla il file di log.',
      );
      return;
    }
    this.restarts[name].push(now);
    const delay = Math.min(1000 * 2 ** (this.restarts[name].length - 1), 15_000);
    log(`Restarting ${name} in ${delay} ms (attempt ${this.restarts[name].length}/${MAX_RESTARTS})…`, 'warn');
    setTimeout(() => {
      if (this.stopping) return;
      this.launch(name)
        .then(() => log(`Service ${name} restarted.`))
        .catch((err) => {
          log(`Restart of ${name} failed: ${(err as Error).message}`, 'error');
          this.onCrash(name, null);
        });
    }, delay);
  }

  stop(): void {
    this.stopping = true;
    this.procs.web?.kill();
    this.procs.api?.kill();
  }

  /** Forward a child's stdout/stderr into the app log so failures are diagnosable. */
  private pipeOutput(name: ServiceName, child: ChildProcess): void {
    const forward = (level: 'info' | 'error') => (buf: Buffer) => {
      buf
        .toString()
        .split(/\r?\n/)
        .filter((l) => l.trim())
        .forEach((l) => {
          log(`[${name}] ${l}`, level);
          if (level === 'error') {
            const tail = this.recentStderr[name];
            tail.push(l.trim());
            if (tail.length > 20) tail.shift();
          }
        });
    };
    child.stdout?.on('data', forward('info'));
    child.stderr?.on('data', forward('error'));
  }

  /** Poll the API health endpoint until it reports the DB is reachable. */
  private waitForHealth(url: string, timeoutMs: number): Promise<void> {
    return this.poll(url, timeoutMs, (_res, body) => {
      try {
        return JSON.parse(body).db === true;
      } catch {
        return false;
      }
    });
  }

  /** Wait for OUR Next.js server (not just any HTTP server on the port). */
  private waitForWeb(url: string, timeoutMs: number): Promise<void> {
    return this.poll(url, timeoutMs, (res) => String(res.headers['x-powered-by'] ?? '').includes('Next.js'));
  }

  private poll(
    url: string,
    timeoutMs: number,
    accept: (res: http.IncomingMessage, body: string) => boolean,
  ): Promise<void> {
    const deadline = Date.now() + timeoutMs;
    return new Promise((resolve, reject) => {
      const attempt = () => {
        const req = http.get(url, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => {
            if (res.statusCode && res.statusCode < 500 && accept(res, body)) resolve();
            else retry();
          });
        });
        req.on('error', retry);
        req.setTimeout(2000, () => req.destroy());
      };
      const retry = () => {
        if (Date.now() > deadline) reject(new Error(`Timed out waiting for ${url}`));
        else setTimeout(attempt, 700);
      };
      attempt();
    });
  }
}
