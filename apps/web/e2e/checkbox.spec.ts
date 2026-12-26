import { expect, test, type Locator, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

/** Clicks all around the box, then on it: only the last one may count. */
async function onlyTheBoxCounts(page: Page, box: Locator) {
  await box.scrollIntoViewIfNeeded();
  const before = await box.isChecked();
  const b = (await box.boundingBox())!;
  const label = (await box.locator('xpath=ancestor::label[1]').boundingBox())!;
  const midX = b.x + b.width / 2;
  const midY = b.y + b.height / 2;
  const around = [
    [b.x - 4, midY], [b.x + b.width + 4, midY], [midX, b.y - 4], [midX, b.y + b.height + 4],
    [label.x + 6, label.y + 6], [label.x + label.width - 30, midY], // the text and the empty space
  ].filter(([x, y]) => x < b.x || x > b.x + b.width || y < b.y || y > b.y + b.height);
  for (const [x, y] of around) {
    await page.mouse.click(x, y);
    expect(await box.isChecked(), `click at ${x - b.x},${y - b.y} from the box`).toBe(before);
  }
  await page.mouse.click(midX, midY);
  await expect(box).toBeChecked({ checked: !before });
  await page.mouse.click(midX, midY);
  await expect(box).toBeChecked({ checked: before });
  // The keyboard works as always.
  await box.press('Space');
  await expect(box).toBeChecked({ checked: !before });
  await box.press('Space');
  await expect(box).toBeChecked({ checked: before });
}

test('a checkbox changes only from inside the box', async ({ page }) => {
  await page.goto('/components');
  await page.getByRole('button', { name: /Nuovo componente|Nuovo/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Categoria/).selectOption({ label: 'Condensatori' });
  await onlyTheBoxCounts(page, dialog.getByLabel('Polarizzato'));

  await page.goto('/preferences');
  await onlyTheBoxCounts(page, page.getByLabel('Bordo etichetta'));
});
