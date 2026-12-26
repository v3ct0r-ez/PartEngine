import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

test('native controls follow the theme and the arrows change the number', async ({ page }) => {
  await page.goto('/preferences');
  const field = page.locator('input[type="number"]').first();
  await expect(field).toBeVisible();
  const scheme = (dark: boolean) =>
    field.evaluate((el, on) => {
      document.documentElement.classList.toggle('dark', on);
      return getComputedStyle(el).colorScheme;
    }, dark);
  expect(await scheme(true)).toBe('dark');
  expect(await scheme(false)).toBe('light');

  // The drawn arrows still work: upper half adds, lower half subtracts.
  const start = Number(await field.inputValue());
  await field.hover();
  const { arrows, middle } = await field.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = getComputedStyle(el);
    return { arrows: r.right - parseFloat(s.paddingRight) - parseFloat(s.borderRightWidth) - 7, middle: r.top + r.height / 2 };
  });
  await page.mouse.click(arrows, middle - 5);
  await expect.poll(async () => Number(await field.inputValue())).toBeGreaterThan(start);
  await page.mouse.click(arrows, middle + 5);
  await expect(field).toHaveValue(String(start));
});
