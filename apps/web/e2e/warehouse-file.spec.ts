import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

/** Fake Electron bridge answering export/import with the given results, in order. */
async function fakeDesktop(page: Page, answers: object[]) {
  await page.addInitScript((list) => {
    const w = window as unknown as Record<string, unknown>;
    const queue = [...list];
    const calls: string[] = [];
    w.__calls = calls;
    const nothing = () => Promise.resolve(undefined);
    const idle = { phase: 'idle', currentVersion: '1.0.2', latestVersion: null, releaseNotes: null, percent: 0, error: null };
    const answer = (name: string) => () => { calls.push(name); return Promise.resolve(queue.shift()); };
    w.partengine = {
      isDesktop: true, platform: 'win32', version: '1.0.2',
      updater: { status: () => Promise.resolve(idle), check: nothing, download: nothing, install: nothing, onEvent: () => () => {} },
      settings: { get: () => Promise.resolve({ settings: {}, paths: { dataDir: 'C:\\d', storageDir: 'C:\\s', backupDir: '', configFile: 'C:\\c' }, backupEnabled: false, backups: [] }), save: nothing, pickFolder: nothing, openPath: nothing },
      warehouse: { export: answer('export'), import: answer('import'), reveal: () => { calls.push('reveal'); return Promise.resolve(); } },
      window: { minimize: nothing, maximize: nothing, close: nothing, enterFullscreen: nothing },
      print: { label: nothing, listPrinters: () => Promise.resolve([]) },
    };
  }, answers);
}
const calls = (page: Page) => page.evaluate(() => (window as unknown as { __calls: string[] }).__calls);

test.describe('settings', () => {
  test.use({ storageState: ADMIN_STATE });

  test('export reports the file, missing attachments and errors', async ({ page }) => {
    const file = 'D:\\PartEngine-magazzino-2026-12-26.partengine';
    await fakeDesktop(page, [
      { ok: false, cancelled: true },
      { ok: false, error: 'Spazio insufficiente sul disco scelto.' },
      { ok: true, file, bytes: 13_000_000, components: 1, attachments: 24, missing: 2 },
    ]);
    await page.goto('/settings');
    const box = page.getByRole('region', { name: 'Esporta e importa il magazzino' });
    const button = box.getByRole('button', { name: 'Esporta magazzino' });

    await button.click(); // dismissed: nothing to say
    await expect.poll(() => calls(page)).toEqual(['export']);
    await expect(box.getByRole('status')).toBeEmpty();
    await expect(box.getByRole('alert')).toHaveCount(0);

    await button.click();
    await expect(box.getByRole('alert')).toHaveText('Esportazione non riuscita: Spazio insufficiente sul disco scelto.');

    await button.click();
    await expect(box.getByRole('status')).toContainText('1 componente, 24 allegati (12,4 MB)');
    await expect(box.getByRole('status')).toContainText('2 allegati non sono stati trovati');
    await expect(box.getByText(file)).toBeVisible();
    await expect(box.getByRole('alert')).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page }).include('section[aria-labelledby="warehouse-file-title"]').analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
    await box.getByRole('button', { name: 'Mostra nella cartella' }).click();
    expect(await calls(page)).toEqual(['export', 'export', 'export', 'reveal']);
  });
});

test('first run: an exported warehouse can be imported instead of starting empty', async ({ page }) => {
  await fakeDesktop(page, [{ ok: false, error: 'Il file è danneggiato (manifest.json).' }, { ok: true }]);
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: true } }));
  await page.goto('/');
  const button = page.getByRole('button', { name: 'Importa magazzino' });
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: 'danneggiato' })).toBeVisible();
  await button.click();
  await expect(page.getByRole('button', { name: 'Riavvio in corso…' })).toBeDisabled();
});
