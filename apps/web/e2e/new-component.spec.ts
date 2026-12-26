import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

test('a new component starts from the category selected in the list', async ({ page }) => {
  await page.goto('/components');
  const openNew = async () => {
    await page.getByRole('button', { name: '+ Nuovo', exact: true }).click();
    return page.getByRole('dialog');
  };
  const selected = (dialog: Awaited<ReturnType<typeof openNew>>) =>
    dialog.getByLabel(/^Categoria/).evaluate((s: HTMLSelectElement) => s.selectedOptions[0]?.text);

  for (const [group, category, field] of [
    ['Componenti passivi', 'Condensatori', /^Capacità/],
    ['Semiconduttori', 'MOSFET', /^VDS/],
  ] as const) {
    await page.getByRole('button', { name: new RegExp(group, 'i') }).click();
    await page.getByRole('button', { name: new RegExp(`^${category}`) }).click();
    const dialog = await openNew();
    expect(await selected(dialog)).toBe(category);
    await expect(dialog.getByLabel(field)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  }

  // Nothing selected: the category must be chosen, nothing is made up.
  await page.getByRole('button', { name: 'Tutte', exact: true }).click();
  const dialog = await openNew();
  expect(await selected(dialog)).toBe('Scegli la categoria…');
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('');
  await expect(dialog.getByRole('button', { name: 'Salva' })).toBeDisabled();
  await dialog.getByLabel(/^Categoria/).selectOption({ label: 'Resistori' });
  await dialog.getByLabel(/^Valore/).fill('10k');
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('R-10K');
  await expect(dialog.getByRole('button', { name: 'Salva' })).toBeEnabled();
});
