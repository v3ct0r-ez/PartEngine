import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

const slot = {
  id: 'loc-2', code: 'A-01-3', kind: 'box', isSlot: true, warehouse: { id: 'w', code: 'WH1', name: 'Magazzino principale' },
  items: [
    { componentId: 'c1', internalCode: 'R-10K', name: 'Resistori 10kΩ', mpn: null, category: 'Resistori', locationCode: 'A-01-3', quantity: 120, reserved: 20 },
    { componentId: 'c2', internalCode: 'C-100NF', name: 'Condensatori 100nF', mpn: null, category: 'Condensatori', locationCode: 'A-01-3', quantity: 45, reserved: 0 },
  ],
};

test('scanning the label of a slot shows the parts in it', async ({ page }) => {
  await page.route('**/inventory/locations/contents?*', (route) =>
    route.fulfill({ json: new URL(route.request().url()).searchParams.get('code')?.toUpperCase() === 'A-01-3' ? [slot] : [] }),
  );
  await page.goto('/locations');
  const box = page.getByLabel('Scansiona ubicazione');
  const panel = page.getByRole('region', { name: 'Contenuto di A-01-3' });

  // A scanner types the code and presses Enter; the box is then ready for the next one.
  await box.fill('A-01-3');
  await box.press('Enter');
  await expect(panel).toContainText('Slot · Magazzino principale · 2 componenti');
  await expect(panel.getByRole('row', { name: /R-10K.*120/ })).toBeVisible();
  await expect(panel.getByRole('link', { name: 'C-100NF' })).toHaveAttribute('href', '/components?open=c2');
  await expect(box).toHaveValue('');

  // An unknown code says so and leaves what was open.
  await box.fill('Z-99-9');
  await box.press('Enter');
  await expect(page.getByText('Nessuna ubicazione con codice “Z-99-9”.')).toBeVisible();
  await expect(panel).toBeVisible();
  await panel.getByRole('button', { name: 'Chiudi' }).click();
  await expect(panel).toBeHidden();

  // The same label works from the scan box of the parts.
  await page.goto('/components');
  await page.getByLabel('Scansiona QR').fill('A-01-3');
  await page.getByLabel('Scansiona QR').press('Enter');
  await expect(page).toHaveURL(/\/locations\?code=A-01-3$/);
  await expect(panel).toContainText('Resistori 10kΩ');
});
