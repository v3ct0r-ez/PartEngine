import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

const slot = (code: string) => ({ id: code, code, kind: 'box', barcode: null, children: [] });
const main = (code: string, slots: number) => ({
  id: code, code, kind: 'container', barcode: null,
  children: Array.from({ length: slots }, (_, i) => slot(`${code}-${i + 1}`)),
});

test('the slots of a location open and close, and stay as left', async ({ page }) => {
  await page.route('**/inventory/warehouses/*/locations', (route) =>
    route.fulfill({ json: [main('A-01', 20), main('B-01', 3), main('C-01', 0)] }),
  );
  await page.goto('/locations');
  const a = page.getByRole('button', { name: 'Slot di A-01' });
  const b = page.getByRole('button', { name: 'Slot di B-01' });
  const shown = (code: string) => page.getByText(code, { exact: true });

  // Closed at first, with the number of slots; nothing to open without slots.
  await expect(a).toHaveAttribute('aria-expanded', 'false');
  await expect(page.getByText('20 slot')).toBeVisible();
  await expect(shown('A-01-20')).toBeHidden();
  await expect(shown('C-01')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Slot di C-01' })).toHaveCount(0);

  // Each location on its own, remembered after a reload.
  await a.click();
  await expect(shown('A-01-20')).toBeVisible();
  await expect(shown('B-01-1')).toBeHidden();
  await page.reload();
  await expect(shown('A-01-20')).toBeVisible();
  await expect(b).toHaveAttribute('aria-expanded', 'false');

  await page.getByRole('button', { name: 'Apri tutti' }).click();
  await expect(shown('B-01-3')).toBeVisible();
  await page.getByRole('button', { name: 'Chiudi tutti' }).click();
  await expect(shown('A-01-20')).toBeHidden();
  await expect(shown('B-01-1')).toBeHidden();
});

test('several slots are created at once, numbered from the last one', async ({ page }) => {
  // The real API: a location of its own, so that the test can run again.
  const letters = Array.from({ length: 6 }, () => String.fromCharCode(65 + Math.floor(Math.random() * 26))).join('');
  const code = `${letters}-01`;
  await page.goto('/locations');
  await page.getByRole('button', { name: '+ Ubicazione principale' }).click();
  await page.getByLabel('Codice (formato A-01)').fill(code);
  await page.getByRole('button', { name: 'Salva' }).click();
  const row = page.getByRole('listitem').filter({ has: page.getByText(code, { exact: true }) });
  const count = page.getByLabel('Quanti slot');
  const shown = (n: number) => page.getByText(`${code}-${n}`, { exact: true });

  await row.getByRole('button', { name: '+ Slot' }).click();
  await expect(page.getByLabel('Barcode (opzionale)')).toBeVisible();
  await count.fill('101');
  await expect(page.getByRole('button', { name: 'Salva' })).toBeDisabled();
  await count.fill('10');
  await expect(page.getByText(`Verranno creati 10 slot: da ${code}-1 a ${code}-10.`)).toBeVisible();
  await expect(page.getByLabel('Barcode (opzionale)')).toHaveCount(0); // one per slot
  await page.getByRole('button', { name: 'Crea 10 slot' }).click();
  await expect(page.getByText(`Creati 10 slot: da ${code}-1 a ${code}-10`)).toBeVisible();
  await expect(shown(10)).toBeVisible();
  await expect(row.getByText('10 slot')).toBeVisible();

  // One more, still the default.
  await row.getByRole('button', { name: '+ Slot' }).click();
  await expect(page.getByText(`Verrà creato lo slot ${code}-11.`)).toBeVisible();
  await page.getByRole('button', { name: 'Salva' }).click();
  await expect(shown(11)).toBeVisible();

  // Numbers already taken: nothing is created, and it says why.
  await row.getByRole('button', { name: '+ Slot' }).click();
  await count.fill('3');
  await page.getByLabel('Dal numero (opzionale)').fill('11');
  await page.getByRole('button', { name: 'Crea 3 slot' }).click();
  await expect(page.getByText(`Nessuno slot creato: ${code}-11 esiste già`)).toBeVisible();
  await expect(shown(12)).toHaveCount(0);
});
