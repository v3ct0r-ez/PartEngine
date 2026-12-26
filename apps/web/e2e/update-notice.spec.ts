import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

const NOTES = '### Novità\n- **Stella** sul fornitore\n  preferito.\n\n### Correzioni\n- Allegati oltre 10 MB.\n';
const base = { currentVersion: '1.0.2', latestVersion: '9.9.9', releaseNotes: NOTES, percent: 0, error: null };

/** Fake Electron bridge: `__emit` plays the main process, `__calls` records what the UI asks. */
async function openWithUpdater(page: Page, state: object, path = '/', heading = 'Dashboard') {
  await page.addInitScript((initial) => {
    const w = window as unknown as Record<string, unknown>;
    const listeners = new Set<(s: unknown) => void>();
    const calls: string[] = [];
    const nothing = () => Promise.resolve(undefined);
    w.__calls = calls;
    const send = (s: unknown) => listeners.forEach((cb) => cb(s));
    w.__emit = send;
    w.partengine = {
      isDesktop: true, platform: 'win32', version: '1.0.2',
      updater: {
        status: () => Promise.resolve(initial),
        // Answers when the test calls __checked, like a real round-trip.
        check: () => { calls.push('check'); return new Promise((done) => { w.__checked = (s: unknown) => { send(s); done(s); }; }); },
        download: () => { calls.push('download'); return Promise.resolve(initial); },
        install: () => { calls.push('install'); return Promise.resolve(); },
        onEvent: (cb: (s: unknown) => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; },
      },
      settings: { get: () => Promise.resolve({ settings: {}, paths: { dataDir: 'C:\\d', storageDir: 'C:\\s', backupDir: '', configFile: 'C:\\c' }, backupEnabled: false, backups: [] }), save: nothing, pickFolder: nothing, openPath: nothing },
      window: { minimize: nothing, maximize: nothing, close: nothing, enterFullscreen: nothing },
      print: { label: nothing, listPrinters: () => Promise.resolve([]) },
    };
  }, state);
  await page.goto(path);
  await expect(page.getByRole('heading', { name: heading, exact: true })).toBeVisible();
}
const emit = (page: Page, state: object) =>
  page.evaluate((s) => (window as unknown as { __emit: (s: unknown) => void }).__emit(s), { ...base, ...state });
const answerCheck = (page: Page, state: object) =>
  page.evaluate((s) => (window as unknown as { __checked: (s: unknown) => void }).__checked(s), { ...base, ...state });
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

test('settings: the check button reports every outcome and brings the notice back', async ({ page }) => {
  await openWithUpdater(page, { ...base, phase: 'idle', latestVersion: null }, '/settings', 'Impostazioni');
  const section = page.getByRole('region', { name: 'Aggiornamenti', exact: true });
  const button = section.getByRole('button', { name: 'Verifica aggiornamenti' });
  const card = page.getByRole('region', { name: 'Aggiornamento di PartEngine' });

  await button.click();
  await expect(section.getByText('Controllo in corso…')).toBeVisible();
  await expect(button).toBeDisabled();
  await answerCheck(page, { phase: 'not-available', latestVersion: null, checkedAt: '2026-12-26T10:00:00.000Z' });
  await expect(section.getByText('Hai già la versione più recente.')).toBeVisible();
  await expect(section.getByText(/Ultimo controllo: 26\/12\/26/)).toBeVisible();

  await button.click();
  await answerCheck(page, { phase: 'error', latestVersion: null, error: 'net::ERR_INTERNET_DISCONNECTED' });
  await expect(section.getByText(/Controllo non riuscito/)).toBeVisible();
  await expect(card).toBeHidden();

  await button.click();
  await answerCheck(page, { phase: 'available' });
  await expect(section.getByText(/È disponibile la versione 9.9.9/)).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).include('[aria-labelledby="updates-title"]').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  await card.getByRole('button', { name: 'Più tardi' }).click();
  await expect(card).toBeHidden();
  await button.click();
  await expect(card).toBeVisible();
  // Offline now, but the update found before is still on offer.
  await answerCheck(page, { phase: 'available', error: 'net::ERR_INTERNET_DISCONNECTED' });
  await expect(section.getByText(/Controllo non riuscito/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Scarica' })).toBeVisible();

  await emit(page, { phase: 'downloading', percent: 10 });
  await expect(section.getByText(/Download in corso: versione 9.9.9/)).toBeVisible();
  await expect(button).toBeDisabled();
  expect(await calls(page)).toEqual(['check', 'check', 'check', 'check']);
});

test('settings: the check button works in the browser too', async ({ page }) => {
  await page.route('**/api/updates/check', (route) =>
    route.fulfill({
      json: {
        currentVersion: '1.0.2', latestVersion: 'v9.9.9', updateAvailable: true, releaseUrl: null, releaseNotes: NOTES,
        publishedAt: null, checkedAt: '2026-12-26T10:00:00.000Z', applying: false, error: null,
      },
    }),
  );
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Verifica aggiornamenti' }).click();
  await expect(page.getByText('È disponibile la versione 9.9.9: usa l’avviso in alto per aggiornare.')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Aggiornamento di PartEngine' })).toBeVisible();
});
