import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

/** Follows the example shown on the page ("Come creare una categoria"). */
test('creating a category: tips, proposed slug and keys, automatic names', async ({ page }) => {
  const name = `Pannelli ${Date.now()}`;
  const slug = name.toLowerCase().replace(' ', '_');
  await page.goto('/categories');
  const tip = page.locator('[data-tip]');

  // The slug follows the name, until it is typed by hand; it only takes valid characters.
  await page.getByLabel('Nome', { exact: true }).fill('Relè è');
  await expect(page.getByLabel('Slug', { exact: true })).toHaveValue('rele_e');
  await page.getByLabel('Slug', { exact: true }).fill('Mio Slug!');
  await expect(page.getByLabel('Slug', { exact: true })).toHaveValue('mio_slug');
  await page.getByLabel('Slug', { exact: true }).fill('');
  await page.getByLabel('Nome', { exact: true }).fill(name);
  await expect(page.getByLabel('Slug', { exact: true })).toHaveValue(slug);

  // Tips open on hover and on keyboard focus; Escape closes them.
  await page.getByRole('img', { name: /^Identificativo interno, unico/ }).hover();
  await expect(tip).toContainText('non modificabile dopo la creazione');
  await page.mouse.move(0, 0);
  await expect(tip).toBeHidden();
  await page.getByRole('img', { name: /^Categoria: contiene/ }).focus();
  await expect(tip).toContainText('Gruppo: riunisce più categorie');
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();

  await page.getByLabel('Gruppo', { exact: true }).selectOption({ label: 'Alimentazione' });
  await page.getByLabel('Prefisso codice').fill('pv');
  const { violations } = await new AxeBuilder({ page }).include('main form').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: '+ Crea' }).click();
  await page.getByRole('button', { name }).click();

  const add = page.getByRole('button', { name: '+ Parametro' });
  const key = page.getByLabel('Chiave', { exact: true });
  // Same label and unit as a built-in parameter: its key is proposed.
  await page.getByLabel('Etichetta', { exact: true }).fill('Potenza');
  await page.getByLabel('Unità', { exact: true }).fill('mW');
  await expect(page.getByText('scrivi W invece di mW')).toBeVisible();
  await page.getByLabel('Unità', { exact: true }).fill('W');
  await expect(page.getByText('invece di')).toBeHidden();
  await expect(key).toHaveValue('power');
  await page.getByLabel('obbligatorio').check();
  await add.click();
  await expect(page.getByRole('cell', { name: 'power', exact: true })).toBeVisible();

  await page.getByLabel('Etichetta', { exact: true }).fill('Corrente di cortocircuito');
  await page.getByLabel('Unità', { exact: true }).fill('A');
  await expect(key).toHaveValue('corrente_di_cortocircuito');
  await add.click();
  await expect(page.getByRole('cell', { name: 'corrente_di_cortocircuito' })).toBeVisible();

  await page.goto('/components');
  await page.getByRole('button', { name: /Nuovo componente|Nuovo/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Categoria/).selectOption({ label: name });
  await dialog.getByLabel(/^Potenza/).fill('2');
  await dialog.getByLabel(/^Corrente di cortocircuito/).fill('350m');
  await expect(dialog.getByLabel(/^Nome/)).toHaveValue(`${name} 2W 350mA`);
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('PV-2W-350MA');
  // Escape closes the tip first, and the dialog only when no tip is open.
  await dialog.getByRole('img', { name: /^Decide quali parametri/ }).focus();
  await expect(tip).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();

  await page.goto('/categories');
  await page.getByRole('button', { name }).click();
  await page.getByRole('button', { name: 'Elimina', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Conferma|Elimina|OK/ }).click();
  await expect(page.getByRole('button', { name })).toHaveCount(0);
});
