import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

test('the X empties the search and shows every part again', async ({ page }) => {
  await page.goto('/components');
  const search = page.getByLabel('Ricerca', { exact: true });
  const clear = page.getByRole('button', { name: 'Cancella ricerca' });
  const rows = page.locator('tbody tr');
  const none = page.getByText(/Nessun component/i);
  await expect(clear).toHaveCount(0);

  for (const how of ['click', 'Escape'] as const) {
    await search.fill('zzz-non-esiste');
    await expect(none).toBeVisible();
    if (how === 'click') await clear.click();
    else await search.press('Escape');
    await expect(search).toHaveValue('');
    await expect(search).toBeFocused();
    await expect(clear).toHaveCount(0);
    await expect(none).toBeHidden();
    expect(await rows.count()).toBeGreaterThan(0);
  }
});
