import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

test('the label of a location fills the available space', async ({ page }) => {
  await page.route('**/inventory/warehouses/*/locations', (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({ json: [{ id: 'loc-1', code: 'A-01', kind: 'container', barcode: null, children: [] }] })
      : route.fallback(),
  );
  await page.goto('/locations');
  await page.getByRole('button', { name: 'Etichetta' }).first().click();
  const label = page.frameLocator('iframe[title="Anteprima A-01"]');
  await expect(label.locator('text')).toHaveText(['A-01', 'Contenitore']);

  const box = await label.locator('svg').evaluate((svg) => {
    const l = svg.getBoundingClientRect();
    return [...svg.querySelectorAll('text')].map((t) => {
      const r = t.getBoundingClientRect();
      return { left: (r.left - l.left) / l.width, right: (r.right - l.left) / l.width };
    });
  });
  for (const line of box) {
    // As wide as the 2 mm margins allow on a 50 mm label, and never past the edge.
    expect(line.right - line.left).toBeGreaterThan(0.88);
    expect(line.left).toBeGreaterThan(0.02);
    expect(line.right).toBeLessThan(0.98);
  }
});
