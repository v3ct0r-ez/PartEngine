// Shape of the `window.partengine` bridge injected by the Electron preload.
// Absent when running as a plain web app (the banner falls back to the HTTP API).

export interface DesktopUpdaterState {
  phase: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error';
  currentVersion: string;
  latestVersion: string | null;
  releaseNotes: string | null;
  percent: number;
  /** Bytes; absent in versions before 1.0.2. */
  transferred?: number;
  total?: number;
  error: string | null;
  /** ISO time of the last successful check. */
  checkedAt?: string | null;
}

export interface DesktopSettings {
  settings: { dataDir?: string; storageDir?: string; backupDir?: string; backupKeep?: number; printerName?: string };
  paths: { dataDir: string; storageDir: string; backupDir: string; configFile: string };
  backupEnabled: boolean;
  backups: { name: string; at: string; complete?: boolean }[];
}

/** Outcome of an export/import; `cancelled` = a native dialog was dismissed. */
export interface WarehouseFileResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  file?: string;
  bytes?: number;
  components?: number;
  attachments?: number;
  /** Attachments whose file wasn't found on disk. */
  missing?: number;
}

export interface DesktopPrinter {
  name: string;
  displayName: string;
}

export interface PartEngineBridge {
  isDesktop: true;
  platform: string;
  version: string;
  updater: {
    status: () => Promise<DesktopUpdaterState>;
    check: () => Promise<DesktopUpdaterState>;
    download: () => Promise<DesktopUpdaterState>;
    install: () => Promise<void>;
    onEvent: (cb: (state: DesktopUpdaterState) => void) => () => void;
  };
  settings: {
    get: () => Promise<DesktopSettings>;
    save: (patch: { dataDir?: string; storageDir?: string; backupDir?: string; backupKeep?: number; printerName?: string }) => Promise<{ ok: boolean }>;
    pickFolder: () => Promise<string | null>;
    openPath: (p: string) => Promise<string>;
    restoreBackup?: (name: string) => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
  };
  /** Absent in versions before 1.0.2. */
  warehouse?: {
    export: () => Promise<WarehouseFileResult>;
    import: () => Promise<WarehouseFileResult>;
    reveal: () => Promise<void>;
  };
  window: {
    minimize: () => void;
    maximize: () => void;
    close: () => void;
    enterFullscreen: () => void;
  };
  print: {
    label: (html: string, size: { widthMm: number; heightMm: number }) => Promise<{ ok: boolean; error?: string }>;
    listPrinters: () => Promise<DesktopPrinter[]>;
  };
  attachments?: {
    openNext: () => Promise<void>;
  };
}

declare global {
  interface Window {
    partengine?: PartEngineBridge;
  }
}

export {};
