import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

const main = (code: string, slots: number) => [
  { id: code, code, kind: 'container', parentId: null },
  ...Array.from({ length: slots }, (_, i) => ({ id: `${code}-${i + 1}`, code: `${code}-${i + 1}`, kind: 'box', parentId: code })),
];

/** A part with stock in one slot, in a warehouse with 20 + 3 slots. */
async function openPart(page: Page) {
  const sent: Record<string, unknown>[] = [];
  await page.route('**/components/part-1', (r) =>
    r.fulfill({ json: { id: 'part-1', internalCode: 'R-10K', name: 'Resistori 10kΩ', parameters: {}, category: { slug: 'resistors', name: 'Resistori' } } }));
  await page.route('**/inventory/warehouses', (r) =>
    r.fulfill({ json: [{ id: 'w', code: 'WH1', name: 'Magazzino principale', locations: [...main('A-01', 20), ...main('B-01', 3)] }] }));
  await page.route('**/inventory/components/part-1/stock', (r) =>
    r.fulfill({ json: { quantity: 100, reserved: 0, onOrder: 0, available: 100, minQty: 0, health: 'OK',
      byLocation: [{ locationId: 'A-01-4', locationCode: 'A-01-4', quantity: 100, reserved: 0, available: 100 }] } }));
  await page.route('**/inventory/components/part-1/movements', (r) => r.fulfill({ json: [] }));
  await page.route('**/inventory/movements', (r) => { sent.push(r.request().postDataJSON()); return r.fulfill({ json: {} }); });
  await page.goto('/components?open=part-1');
  await page.getByRole('button', { name: 'Ubicazioni' }).click();
  return sent;
}

test('slots are picked under their location, by mouse, keyboard or scanner', async ({ page }) => {
  const sent = await openPart(page);
  const to = page.getByRole('button', { name: /^A ubicazione/ });
  const item = (name: string | RegExp) => page.getByRole('treeitem', { name, exact: true });

  // Closed groups first; opening one leaves the other alone.
  await to.click();
  await expect(page.getByRole('treeitem')).toHaveText(['A-0120 slot', 'B-013 slot']);
  const axe = await new AxeBuilder({ page }).include('[role="tree"]').analyze();
  expect(axe.violations).toEqual([]);
  await item(/^A-01 /).click();
  await expect(item('A-01-20')).toBeAttached();
  await expect(page.getByRole('tree')).toBeInViewport({ ratio: 1 });
  await expect(item('B-01-1')).toHaveCount(0);
  await item('A-01-16').click();
  await expect(to).toContainText('A-01-16');
  await expect(page.getByRole('tree')).toHaveCount(0);

  // The movement goes to that slot.
  await page.getByLabel('Quantità', { exact: true }).fill('4');
  await page.getByRole('button', { name: 'Registra movimento' }).click();
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toMatchObject({ type: 'INBOUND', quantity: 4, toLocationId: 'A-01-16' });

  // Reopened, it shows the group of the chosen slot. Arrows and Enter work.
  await to.click();
  await expect(item('A-01-16')).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(to).toContainText('A-01-17');

  // A scanner types into the focused field: the exact code wins over A-01-10…
  await expect(to).toBeFocused();
  await page.keyboard.type('a-01-1');
  await expect(item('A-01-10')).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(to).toHaveText('A-01-1');

  // Escape and a click outside leave the choice as it was.
  await to.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('tree')).toHaveCount(0);
  await to.click();
  await page.getByRole('heading', { name: 'Nuovo movimento' }).click();
  await expect(page.getByRole('tree')).toHaveCount(0);
  await expect(to).toHaveText('A-01-1');
});

test('a short list needs no opening', async ({ page }) => {
  await openPart(page);
  await page.getByRole('button', { name: 'Scarico' }).click();
  await page.getByRole('button', { name: /^Da ubicazione/ }).click();
  await page.getByRole('treeitem', { name: 'A-01-4 100 pz' }).click();
  await expect(page.getByRole('button', { name: /^Da ubicazione/ })).toContainText('A-01-4');
});
