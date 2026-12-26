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
