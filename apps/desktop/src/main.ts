import { app, BrowserWindow, dialog, ipcMain, Menu, session, shell, Tray } from 'electron';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { BackupService } from './backup';
import {
  importMarkerPath,
  loadConfig,
  restoreMarkerPath,
  secretsFilePath,
  readUserSettings,
  safetyExportsDir,
  settingsFilePath,
  writeUserSettings,
  type DesktopConfig,
  type UserSettings,
} from './config';
import { DatabaseManager } from './database';
import { log } from './log';
import { ServiceManager } from './services';
import { UpdaterManager } from './updater';
import {
  currentWarehouse,
  exportWarehouse,
  FILE_EXTENSION,
  importWarehouse,
  inspectWarehouse,
} from './warehouse-file';

// Set the app name BEFORE any getPath() call so userData/logs live under
// %APPDATA%/PartEngine (not the npm-scoped package name, "@partengine…").
app.setName('PartEngine');

// VERY FIRST thing: prove the process started and install crash handlers, so
// any failure from here on is logged + shown rather than disappearing silently.
log(`main process started (electron ${process.versions.electron}, pid ${process.pid})`);
process.on('uncaughtException', (err) => onUnexpected(err));
process.on('unhandledRejection', (reason) =>
  onUnexpected(reason instanceof Error ? reason : new Error(String(reason))),
);

// During shutdown, embedded-postgres (beta) can throw asynchronously
// ("done is not a function"); don't let teardown noise pop a fatal dialog.
function onUnexpected(err: Error) {
  if (shuttingDown) {
    log(`Ignored error during shutdown: ${err.message}`, 'warn');
    return;
  }
  fatal(err);
}

// Managers are created during bootstrap (after app is ready) so that any error
// in their construction is caught and logged.
let cfg: DesktopConfig;
let db: DatabaseManager | undefined;
let services: ServiceManager | undefined;
let updater: UpdaterManager | undefined;
let backup: BackupService | undefined;

let mainWindow: BrowserWindow | undefined;
let loadingWindow: BrowserWindow | undefined;
let tray: Tray | undefined;
let shuttingDown = false;
/** True once the DB, API and UI all started — gates the shutdown backup. */
let startedOk = false;
/** A restore or import was requested: skip the shutdown backup, relaunch applies it. */
let restoring = false;

// ── Progress reporting to the loading window ─────────────────
let loadingReady = false;
const pendingStatus: Array<{ label: string; state: 'active' | 'done' | 'error' }> = [];
let lastStepLabel: string | undefined;

function sendStatus(label: string, state: 'active' | 'done' | 'error') {
  const payload = { label, state };
  if (loadingWindow && loadingReady) loadingWindow.webContents.send('pe:status', payload);
  else pendingStatus.push(payload);
}

/** Mark the previous step done and start a new active step (also logged). */
function progress(label: string) {
  log(label);
  if (lastStepLabel && lastStepLabel !== label) sendStatus(lastStepLabel, 'done');
  lastStepLabel = label;
  sendStatus(label, 'active');
}
function progressDone() {
  if (lastStepLabel) sendStatus(lastStepLabel, 'done');
}

// Single-instance: a second launch focuses the existing window instead of
// starting a second Postgres against the same data dir.
if (!app.requestSingleInstanceLock()) {
  log('Another PartEngine instance is already running — exiting.', 'warn');
  app.quit();
} else {
  app.on('second-instance', () => showMainWindow());
  app.whenReady().then(bootstrap).catch(fatal);
}

async function bootstrap() {
  log('app ready — bootstrapping');
  createLoadingWindow(); // show something immediately, before the heavy work

  cfg = loadConfig();
  // A restore requested from Settings is applied now — before Postgres starts
  // and before the secrets are used — then the config is reloaded (the restored
  // cluster comes with its own DB password).
  if (BackupService.applyPendingRestore(cfg, secretsFilePath(), restoreMarkerPath())) {
    progress('Ripristino del backup…');
    cfg = loadConfig();
  }
  log(`config: packaged=${cfg.isPackaged} apiPort=${cfg.apiPort} webPort=${cfg.webPort} version=${app.getVersion()}`);
  db = new DatabaseManager(cfg, progress);
  services = new ServiceManager(cfg, progress, (message) => {
    log(message, 'error');
    dialog.showErrorBox('PartEngine', message);
  });
  updater = new UpdaterManager(() => mainWindow);
  backup = new BackupService(cfg, secretsFilePath(), app.getVersion());
  registerIpc();

  await db.start(); // embedded Postgres + migrations
  const imported = await applyPendingImport(); // before the API connects
  await services.start(); // API (health-gated) then Next.js
  progress('Apertura applicazione…');
  progressDone();
  registerDownloads();
  createMainWindow();
  createTray();
  updater.init(cfg.isPackaged); // electron-updater (GitHub Releases, NSIS)
  startedOk = true;
  log('PartEngine is ready.');
  if (imported) void showMessage(imported);
}

function showMessage(options: Electron.MessageBoxOptions) {
  return mainWindow ? dialog.showMessageBox(mainWindow, options) : dialog.showMessageBox(options);
}

/** "3 componenti e 1 allegato" */
function describeWarehouse(w: { components: number; attachments: number }): string {
  return (
    `${w.components} ${w.components === 1 ? 'componente' : 'componenti'} e ` +
    `${w.attachments} ${w.attachments === 1 ? 'allegato' : 'allegati'}`
  );
}

/**
 * Import the file chosen in the previous run, if any. A failure leaves the
 * current warehouse as it was, so the app starts normally either way; returns
 * the message to show once the window is open.
 */
async function applyPendingImport(): Promise<Electron.MessageBoxOptions | null> {
  const marker = importMarkerPath();
  if (!fs.existsSync(marker)) return null;
  try {
    let file: string;
    try {
      file = (JSON.parse(fs.readFileSync(marker, 'utf8')) as { file: string }).file;
    } finally {
      fs.rmSync(marker, { force: true }); // never loop on a broken import
    }
    const result = await importWarehouse({
      databaseUrl: cfg.databaseUrl,
      storageDir: cfg.storageDir,
      prismaDir: cfg.prismaDir,
      file,
      safetyDir: safetyExportsDir(),
      appVersion: app.getVersion(),
      log,
      onProgress: progress,
    });
    return {
      type: 'info',
      title: 'Importa magazzino',
      message: 'Magazzino importato',
      detail:
        `Contenuto importato: ${describeWarehouse(result)}.\n\nAccedi con email e password degli utenti contenuti nel file.` +
        (result.safetyFile ? `\n\nIl magazzino di prima è salvato in:\n${result.safetyFile}` : ''),
    };
  } catch (err) {
    log(`Import failed: ${(err as Error).stack ?? String(err)}`, 'error');
    return {
      type: 'error',
      title: 'Importa magazzino',
      message: 'Importazione non riuscita',
      detail: `${(err as Error).message}\n\nIl magazzino attuale non è stato modificato.`,
    };
  }
}

const WAREHOUSE_FILTER = [{ name: 'Magazzino PartEngine', extensions: [FILE_EXTENSION] }];
let warehouseBusy = false;
let lastExport: string | null = null;

/** One export/import at a time; failures become a message for the page. */
async function warehouseJob<T>(job: () => Promise<T>): Promise<T | { ok: false; error: string }> {
  if (warehouseBusy) return { ok: false, error: 'Un’esportazione o importazione è già in corso.' };
  warehouseBusy = true;
  try {
    return await job();
  } catch (err) {
    log(`Warehouse file: ${(err as Error).stack ?? String(err)}`, 'error');
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOSPC') return { ok: false, error: 'Spazio insufficiente sul disco scelto.' };
    if (code === 'EACCES' || code === 'EPERM') {
      return { ok: false, error: 'Non è possibile scrivere in questa cartella: scegline un’altra.' };
    }
    return { ok: false, error: (err as Error).message };
  } finally {
    warehouseBusy = false;
  }
}

async function exportFromUi() {
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  const options: Electron.SaveDialogOptions = {
    title: 'Esporta magazzino',
    defaultPath: path.join(app.getPath('documents'), `PartEngine-magazzino-${day}.${FILE_EXTENSION}`),
    filters: WAREHOUSE_FILTER,
  };
  const r = await (mainWindow ? dialog.showSaveDialog(mainWindow, options) : dialog.showSaveDialog(options));
  if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
  const summary = await exportWarehouse({
    databaseUrl: cfg.databaseUrl,
    storageDir: cfg.storageDir,
    file: r.filePath,
    appVersion: app.getVersion(),
    log,
  });
  lastExport = r.filePath;
  return { ok: true, file: r.filePath, bytes: fs.statSync(r.filePath).size, ...summary };
}

async function importFromUi() {
  const options: Electron.OpenDialogOptions = {
    title: 'Importa magazzino',
    filters: WAREHOUSE_FILTER,
    properties: ['openFile'],
  };
  const r = await (mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options));
  const file = r.filePaths[0];
  if (r.canceled || !file) return { ok: false, cancelled: true };
  // Check the whole file now, while the app is still running.
  const found = await inspectWarehouse(file, cfg.prismaDir);
  const current = await currentWarehouse(cfg.databaseUrl);
  const choice = await showMessage({
    type: current.empty ? 'question' : 'warning',
    buttons: ['Importa e riavvia', 'Annulla'],
    defaultId: current.empty ? 0 : 1,
    cancelId: 1,
    title: 'Importa magazzino',
    message: `Importare «${path.basename(file)}»?`,
    detail:
      `Esportato il ${new Date(found.createdAt).toLocaleString('it-IT', { dateStyle: 'long', timeStyle: 'short' })}: ` +
      `${describeWarehouse(found)}.\n\n` +
      (current.empty
        ? ''
        : `Prenderà il posto del magazzino attuale (componenti: ${current.components}), di cui viene prima ` +
          'salvata una copia di sicurezza.\n\n') +
      'PartEngine verrà riavviato. Per accedere serviranno email e password degli utenti contenuti nel file.',
  });
  if (choice.response !== 0) return { ok: false, cancelled: true };
  fs.writeFileSync(importMarkerPath(), JSON.stringify({ file }), { mode: 0o600 });
  restoring = true;
  app.relaunch();
  app.quit();
  return { ok: true };
}

/** Folders chosen by the user through the native picker (trusted input). */
const pickedFolders = new Set<string>();

// Validate a renderer-supplied settings patch into a safe UserSettings subset.
function sanitizeSettings(patch: unknown): UserSettings {
  const out: UserSettings = {};
  if (typeof patch !== 'object' || patch === null) return out;
  const p = patch as Record<string, unknown>;
  const current = readUserSettings();
  for (const key of ['dataDir', 'storageDir', 'backupDir'] as const) {
    const v = p[key];
    // Turning backups off ('' = disabled) is always safe to allow.
    if (key === 'backupDir' && v === '') {
      out.backupDir = '';
      continue;
    }
    if (typeof v !== 'string' || !v.trim() || !path.isAbsolute(v)) continue;
    // Only accept a folder the user actually picked in the native dialog this
    // session (or the unchanged current value): renderer content alone can't
    // redirect the database or the full cold backup to an arbitrary path.
    if (pickedFolders.has(path.resolve(v)) || v === current[key]) out[key] = v;
  }
  if (p.backupKeep !== undefined) {
    const n = Math.floor(Number(p.backupKeep));
    // At least 1: keeping 0 would delete the backup that was just made.
    if (Number.isFinite(n) && n >= 1) out.backupKeep = Math.min(n, 1000);
  }
  if (typeof p.printerName === 'string') out.printerName = p.printerName.slice(0, 200);
  return out;
}

// Settings bridge (consumed by the web /settings page via the preload).
function registerIpc() {
  // Real app version for the renderer (sandboxed preload can't read env).
  ipcMain.on('app:version', (e) => {
    e.returnValue = app.getVersion();
  });

  // Restore a backup: confirm natively (renderer content can't trigger it
  // silently), record the request, then restart — it's applied before
  // Postgres starts on the next launch.
  ipcMain.handle('settings:restoreBackup', async (_e, name: unknown) => {
    if (typeof name !== 'string' || !backup) return { ok: false, error: 'Backup non valido' };
    const choice = await dialog.showMessageBox({
      type: 'warning',
      buttons: ['Ripristina e riavvia', 'Annulla'],
      defaultId: 1,
      cancelId: 1,
      title: 'Ripristina backup',
      message: `Ripristinare il backup «${name}»?`,
      detail:
        'PartEngine verrà riavviato. Database e allegati attuali verranno sostituiti da quelli del backup ' +
        '(i dati attuali vengono conservati in una cartella "…before-restore" per sicurezza).',
    });
    if (choice.response !== 0) return { ok: false, cancelled: true };
    try {
      backup.requestRestore(name, restoreMarkerPath());
    } catch (err) {
      return { ok: false, error: (err as Error).message };
    }
    restoring = true;
    app.relaunch();
    app.quit();
    return { ok: true };
  });

  // The renderer only starts these: paths come from the native dialogs.
  ipcMain.handle('warehouse:export', () => warehouseJob(exportFromUi));
  ipcMain.handle('warehouse:import', () => warehouseJob(importFromUi));
  ipcMain.handle('warehouse:reveal', () => {
    if (lastExport) shell.showItemInFolder(lastExport);
  });

  // Window controls for the frameless main window (custom title bar).
  ipcMain.handle('win:minimize', () => mainWindow?.minimize());
  ipcMain.handle('win:maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  ipcMain.handle('win:close', () => mainWindow?.close());
  // Non-toggling: ensure the window is maximized (used to go full-size on login).
  ipcMain.handle('win:enterFullscreen', () => {
    if (mainWindow && !mainWindow.isMaximized()) mainWindow.maximize();
    return true;
  });

  ipcMain.handle('settings:get', () => ({
    settings: readUserSettings(),
    paths: {
      dataDir: cfg.dataDir,
      storageDir: cfg.storageDir,
      backupDir: cfg.backupDir,
      configFile: settingsFilePath(),
    },
    backupEnabled: backup?.enabled ?? false,
    backups: backup?.list().map((b) => ({ name: b.name, at: b.at.toISOString(), complete: b.complete })) ?? [],
  }));
  ipcMain.handle('settings:save', (_e, patch: unknown) => {
    // The renderer is web content; never trust the patch shape. Whitelist the
    // four known keys, require absolute directory paths, and clamp backupKeep —
    // a bad dataDir/backupDir would otherwise brick startup (it's used as the
    // Postgres data dir and the cold-backup source) or corrupt config.json.
    const clean = sanitizeSettings(patch);
    writeUserSettings({ ...readUserSettings(), ...clean });
    return { ok: true };
  });
  ipcMain.handle('settings:pickFolder', async () => {
    const r = await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    pickedFolders.add(path.resolve(r.filePaths[0]));
    return r.filePaths[0];
  });
  ipcMain.handle('settings:openPath', (_e, p: unknown) => {
    // Only allow opening the directories we actually expose to the renderer,
    // not an arbitrary renderer-supplied path.
    const allowed = [cfg.dataDir, cfg.storageDir, cfg.backupDir, path.dirname(settingsFilePath())];
    if (typeof p !== 'string' || !allowed.some((a) => a && path.resolve(p) === path.resolve(a))) {
      return { ok: false };
    }
    void shell.openPath(p);
    return { ok: true };
  });

  // Silent label printing: render the HTML in an offscreen window and print to
  // the chosen (or default) printer with no dialog, at the label size set in
  // Preferences.
  ipcMain.handle('print:listPrinters', async () => {
    try {
      const printers = (await mainWindow?.webContents.getPrintersAsync()) ?? [];
      return printers.map((p) => ({ name: p.name, displayName: p.displayName }));
    } catch {
      return [];
    }
  });
  ipcMain.handle('print:label', async (_e, html: unknown, size: unknown) => {
    if (typeof html !== 'string') return { ok: false, error: 'invalid html' };
    const { widthMm, heightMm } = (size ?? {}) as { widthMm?: unknown; heightMm?: unknown };
    // Same limits as the preferences; Electron wants microns.
    const microns = (v: unknown, min: number, fallback: number) =>
      Math.round(Math.min(Math.max(Number(v) || fallback, min), 120) * 1000);
    const deviceName = readUserSettings().printerName || undefined; // empty → system default
    const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true } });
    // The label is self-contained (inline CSS + data: QR image). A strict CSP
    // stops renderer-supplied HTML from loading/beaconing remote resources.
    const csp =
      `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:">`;
    const safeHtml = /<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, (m) => m + csp) : csp + html;
    try {
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(safeHtml));
      await new Promise((r) => setTimeout(r, 200)); // let the QR/logo image paint
      await new Promise<void>((resolve, reject) => {
        win.webContents.print(
          {
            silent: true,
            printBackground: true,
            deviceName,
            margins: { marginType: 'none' },
            pageSize: { width: microns(widthMm, 20, 50), height: microns(heightMm, 15, 30) },
            pageRanges: [{ from: 0, to: 0 }], // one label, never a second one
          },
          (success, reason) => (success ? resolve() : reject(new Error(reason || 'print failed'))),
        );
      });
      return { ok: true };
    } catch (err) {
      log(`print:label failed — ${(err as Error).message}`, 'warn');
      return { ok: false, error: (err as Error).message };
    } finally {
      if (!win.isDestroyed()) win.close();
    }
  });
}

function createLoadingWindow() {
  loadingWindow = new BrowserWindow({
    width: 600,
    height: 560,
    useContentSize: true,
    frame: false,
    resizable: false,
    show: true,
    icon: path.join(__dirname, '..', 'static', 'icon.ico'),
    webPreferences: {
      contextIsolation: true,
      preload: path.join(__dirname, 'loading-preload.js'),
    },
  });
  loadingWindow.loadFile(path.join(__dirname, '..', 'static', 'loading.html'));
  // Flush any progress emitted before the page finished loading.
  loadingWindow.webContents.on('did-finish-load', () => {
    loadingReady = true;
    for (const p of pendingStatus) loadingWindow?.webContents.send('pe:status', p);
    pendingStatus.length = 0;
  });
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    title: 'PartEngine',
    icon: path.join(__dirname, '..', 'static', 'icon.ico'),
    // Frameless: the OS title bar is removed and replaced by an in-app,
    // theme-aware title bar (see DesktopTitleBar in the web UI) that provides
    // the drag region and minimize/maximize/close controls via IPC.
    frame: false,
    backgroundColor: '#0f172a',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, 'preload.js'),
    },
  });

  // Open external links in the system browser, never inside the app shell —
  // and only web URLs: file://, smb://, custom schemes etc. could reach local
  // files or invoke OS protocol handlers if web content were ever compromised.
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isWebUrl(url)) void shell.openExternal(url);
    return { action: 'deny' };
  });
  // The preload bridge (settings, updater, print…) must only ever be reachable
  // by the local UI: block top-frame navigation to any other origin.
  const appOrigin = new URL(services!.webUrl).origin;
  const guardNav = (e: Electron.Event, url: string) => {
    let origin = '';
    try { origin = new URL(url).origin; } catch { /* invalid → block */ }
    if (origin !== appOrigin) {
      e.preventDefault();
      if (isWebUrl(url)) void shell.openExternal(url);
    }
  };
  mainWindow.webContents.on('will-navigate', guardNav);
  mainWindow.webContents.on('will-redirect', guardNav);

  mainWindow.loadURL(services!.webUrl);
  mainWindow.once('ready-to-show', () => {
    loadingWindow?.close();
    loadingWindow = undefined;
    mainWindow?.show();
  });
  // Clear the reference when the window is closed so the tray / second-instance
  // handlers don't call methods on a destroyed BrowserWindow ("Object has been
  // destroyed"); they recreate it via showMainWindow() instead.
  mainWindow.on('closed', () => {
    mainWindow = undefined;
  });
}

/** Show the main window, recreating it if it was closed (tray "Apri", relaunch). */
function showMainWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
  } else {
    createMainWindow();
  }
}

function createTray() {
  // Tray lets the all-in-one server keep running in the background and exposes
  // the LAN address so other machines can connect when LAN mode is enabled.
  try {
    tray = new Tray(path.join(__dirname, '..', 'static', 'tray.png'));
  } catch {
    return; // icon optional in dev / when missing
  }
  const lanAddr = cfg.lanEnabled ? `http://${firstLanIp()}:${cfg.webPort}` : 'solo locale';
  tray.setToolTip(`PartEngine — ${lanAddr}`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Apri PartEngine', click: () => showMainWindow() },
      { label: `Indirizzo LAN: ${lanAddr}`, enabled: false },
      { type: 'separator' },
      { label: 'Esci', click: () => app.quit() },
    ]),
  );
}

/** Extensions safe to open with the OS default app (viewers, not executables). */
const OPENABLE_EXT = new Set(['.pdf', '.png', '.jpg', '.jpeg', '.gif', '.webp', '.txt', '.csv']);

/**
 * Attachments opened from the UI arrive as renderer downloads (blob: URLs can't
 * be handed to the OS). Save them to a temp folder, then open viewer-safe types
 * with the default app; anything else is only revealed in its folder — never
 * launched — so an uploaded executable can't run on a click.
 */
function registerDownloads() {
  // One-shot flag set by the UI right before an attachment download; any other
  // download (e.g. CSV reports) keeps Electron's normal "Save as" dialog.
  let openNext = false;
  ipcMain.handle('download:openNext', () => {
    openNext = true;
  });
  session.defaultSession.on('will-download', (_e, item) => {
    if (!openNext) return;
    openNext = false;
    const dir = path.join(app.getPath('temp'), 'PartEngine-attachments');
    fs.mkdirSync(dir, { recursive: true });
    const name = path.basename(item.getFilename()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_') || 'allegato';
    const dest = path.join(dir, `${Date.now()}-${name}`);
    item.setSavePath(dest);
    item.once('done', (_ev, state) => {
      if (state !== 'completed') return;
      if (OPENABLE_EXT.has(path.extname(dest).toLowerCase())) void shell.openPath(dest);
      else shell.showItemInFolder(dest);
    });
  });
}

/** True only for http(s) URLs — the only kind we ever hand to the OS. */
function isWebUrl(url: string): boolean {
  try {
    const p = new URL(url).protocol;
    return p === 'http:' || p === 'https:';
  } catch {
    return false;
  }
}

function firstLanIp(): string {
  const nets = os.networkInterfaces();
  for (const ifaces of Object.values(nets)) {
    for (const n of ifaces ?? []) {
      if (n.family === 'IPv4' && !n.internal) return n.address;
    }
  }
  return '127.0.0.1';
}

// Accepts anything: some libraries reject with no Error object at all, which
// used to crash here on `err.stack` and show "undefined" to the user.
function fatal(reason: unknown) {
  const err = reason instanceof Error ? reason : new Error(String(reason ?? 'Errore sconosciuto'));
  log(`FATAL: ${err.stack ?? err.message}`, 'error');
  try {
    dialog.showErrorBox(
      'PartEngine — avvio fallito',
      `${err.message}\n\nLog: ${path.join(app.getPath('logs'), 'partengine.log')}`,
    );
  } catch {
    /* dialog may be unavailable very early */
  }
  app.quit();
}

async function gracefulShutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  log('Shutting down…');
  services?.stop();
  // Only run the cold backup if Postgres actually stopped — copying a live
  // cluster yields an inconsistent (corrupt) backup, the very thing the
  // cold-copy design avoids.
  let stopped = true;
  if (db) {
    try {
      await db.stop();
    } catch (err) {
      stopped = false;
      log(`DB stop failed; skipping cold backup: ${(err as Error).message}`, 'error');
    }
  }
  // Back up only after a session that started successfully: backing up after a
  // failed start would rotate good backups out with broken copies. Skip it too
  // when a restore is pending (it would overwrite nothing useful and could prune
  // the very backup being restored).
  if (stopped && startedOk && !restoring) {
    try {
      backup?.backupColdSync();
    } catch {
      /* backup must never block shutdown */
    }
  }
}

app.on('before-quit', (e) => {
  if (!shuttingDown) {
    e.preventDefault();
    void gracefulShutdown().finally(() => app.exit(0));
  }
});

app.on('window-all-closed', () => {
  // Keep running in the tray (all-in-one server) unless the user explicitly quits.
  if (process.platform !== 'darwin' && !tray) app.quit();
});
