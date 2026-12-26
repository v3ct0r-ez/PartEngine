import { contextBridge, ipcRenderer } from 'electron';

/**
 * Minimal, locked-down preload. contextIsolation is on and nodeIntegration is
 * off, so the web UI gets only this small, explicit surface — no raw Node/IPC
 * access from the renderer.
 *
 * The `updater` bridge lets the existing web UpdateBanner drive the desktop
 * auto-updater (electron-updater) with no server round-trip.
 */
contextBridge.exposeInMainWorld('partengine', {
  isDesktop: true,
  platform: process.platform,
  // From the main process (app.getVersion() = the released version); a sandboxed
  // preload can't see the main process environment.
  version: String(ipcRenderer.sendSync('app:version') ?? ''),
  updater: {
    status: () => ipcRenderer.invoke('updater:status'),
    check: () => ipcRenderer.invoke('updater:check'),
    download: () => ipcRenderer.invoke('updater:download'),
    install: () => ipcRenderer.invoke('updater:install'),
    /** Subscribe to live updater state; returns an unsubscribe function. */
    onEvent: (cb: (state: unknown) => void) => {
      const listener = (_e: unknown, state: unknown) => cb(state);
      ipcRenderer.on('updater:event', listener);
      return () => ipcRenderer.removeListener('updater:event', listener);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (patch: unknown) => ipcRenderer.invoke('settings:save', patch),
    pickFolder: () => ipcRenderer.invoke('settings:pickFolder'),
    openPath: (p: string) => ipcRenderer.invoke('settings:openPath', p),
    /** Restore a backup (native confirmation, then the app restarts). */
    restoreBackup: (name: string) => ipcRenderer.invoke('settings:restoreBackup', name),
  },
  warehouse: {
    /** Export everything to one file (native "Save as"). */
    export: () => ipcRenderer.invoke('warehouse:export'),
    /** Pick a file, check it, confirm natively; then the app restarts and imports it. */
    import: () => ipcRenderer.invoke('warehouse:import'),
    /** Show the last exported file in its folder. */
    reveal: () => ipcRenderer.invoke('warehouse:reveal'),
  },
  window: {
    minimize: () => ipcRenderer.invoke('win:minimize'),
    maximize: () => ipcRenderer.invoke('win:maximize'),
    close: () => ipcRenderer.invoke('win:close'),
    enterFullscreen: () => ipcRenderer.invoke('win:enterFullscreen'),
  },
  print: {
    /** Print a label HTML document silently to the chosen/default printer (no dialog). */
    label: (html: string, size: { widthMm: number; heightMm: number }) => ipcRenderer.invoke('print:label', html, size),
    /** List the installed printers (names). */
    listPrinters: () => ipcRenderer.invoke('print:listPrinters'),
  },
  attachments: {
    /** Mark the next download as an attachment to open in the default viewer
     *  (instead of the usual "Save as" dialog). */
    openNext: () => ipcRenderer.invoke('download:openNext'),
  },
});
