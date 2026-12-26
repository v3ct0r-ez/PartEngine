import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

const NOTES = '### Novità\n- **Stella** sul fornitore\n  preferito.\n\n### Correzioni\n- Allegati oltre 10 MB.\n';
const base = { currentVersion: '1.0.2', latestVersion: '9.9.9', releaseNotes: NOTES, percent: 0, error: null };

/** Fake Electron bridge: `__emit` plays the main process, `__calls` records what the UI asks. */
async function openWithUpdater(page: Page, state: object) {
  await page.addInitScript((initial) => {
    const w = window as unknown as Record<string, unknown>;
    let listener: ((s: unknown) => void) | undefined;
    const calls: string[] = [];
    const nothing = () => Promise.resolve(undefined);
    w.__calls = calls;
    w.__emit = (s: unknown) => listener?.(s);
    w.partengine = {
      isDesktop: true, platform: 'win32', version: '1.0.2',
      updater: {
        status: () => Promise.resolve(initial),
        check: nothing,
        download: () => { calls.push('download'); return Promise.resolve(initial); },
        install: () => { calls.push('install'); return Promise.resolve(); },
        onEvent: (cb: (s: unknown) => void) => { listener = cb; return () => { listener = undefined; }; },
      },
      settings: { get: nothing, save: nothing, pickFolder: nothing, openPath: nothing },
      window: { minimize: nothing, maximize: nothing, close: nothing, enterFullscreen: nothing },
      print: { label: nothing, listPrinters: () => Promise.resolve([]) },
    };
  }, state);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
}
const emit = (page: Page, state: object) =>
  page.evaluate((s) => (window as unknown as { __emit: (s: unknown) => void }).__emit(s), { ...base, ...state });
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls);

test('update notice: available → download → install, with release notes', async ({ page }) => {
  await openWithUpdater(page, { ...base, phase: 'available' });
  const card = page.getByRole('region', { name: 'Aggiornamento di PartEngine' });
  await expect(card.getByText('È disponibile PartEngine 9.9.9')).toBeVisible();

  await card.getByRole('button', { name: 'Novità' }).click();
  await expect(card.getByText('Stella sul fornitore preferito.')).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('[aria-label="Aggiornamento di PartEngine"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  await card.getByRole('button', { name: 'Scarica' }).click();
  expect(await calls(page)).toEqual(['download']);
  await emit(page, { phase: 'downloading', percent: 45, transferred: 90 * 1024 * 1024, total: 200 * 1024 * 1024 });
  await expect(card.getByText('90 di 200 MB')).toBeVisible();
  await expect(card.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '45');

  await emit(page, { phase: 'downloaded', percent: 100 });
  await card.getByRole('button', { name: 'Installa e riavvia' }).click();
  expect(await calls(page)).toEqual(['download', 'install']);
});

test('update notice: can be put off and reopened, reports a failed download, stays silent when offline', async ({ page }) => {
  await openWithUpdater(page, { ...base, phase: 'available' });
  const card = page.getByRole('region', { name: 'Aggiornamento di PartEngine' });
  await card.getByRole('button', { name: 'Più tardi' }).click();
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: 'Aggiorna a 9.9.9' }).click();
  await expect(card).toBeVisible();

  await emit(page, { phase: 'error', error: 'net::ERR_CONNECTION_RESET' });
  await expect(card.getByText('Aggiornamento non riuscito')).toBeVisible();
  await card.getByRole('button', { name: 'Riprova' }).click();
  expect(await calls(page)).toEqual(['download']);

  await emit(page, { phase: 'error', latestVersion: null, error: 'net::ERR_INTERNET_DISCONNECTED' });
  await expect(card).toBeHidden();
});
