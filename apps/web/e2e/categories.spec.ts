import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

/** Follows the example shown on the page ("Come creare una categoria"). */
test('creating a category: tips, proposed slug and keys, automatic names', async ({ page }) => {
  const name = `Quarzi ${Date.now()}`;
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

  await page.getByLabel('Gruppo', { exact: true }).selectOption({ label: 'Componenti passivi' });
  await page.getByLabel('Prefisso codice').fill('y');
  const { violations } = await new AxeBuilder({ page }).include('main form').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: '+ Crea' }).click();
  await page.getByRole('button', { name }).click();

  const add = page.getByRole('button', { name: '+ Parametro' });
  const key = page.getByLabel('Chiave', { exact: true });
  // Same label and unit as a built-in parameter: its key is proposed.
  await page.getByLabel('Etichetta', { exact: true }).fill('Frequenza');
  await page.getByLabel('Unità', { exact: true }).fill('MHz');
  await expect(page.getByText('scrivi Hz invece di MHz')).toBeVisible();
  await page.getByLabel('Unità', { exact: true }).fill('Hz');
  await expect(page.getByText('invece di')).toBeHidden();
  await expect(key).toHaveValue('frequency');
  await page.getByLabel('obbligatorio').check();
  await add.click();
  await expect(page.getByRole('cell', { name: 'frequency', exact: true })).toBeVisible();

  await page.getByLabel('Etichetta', { exact: true }).fill('Capacità di carico');
  await page.getByLabel('Unità', { exact: true }).fill('F');
  await expect(key).toHaveValue('capacita_di_carico');
  await add.click();
  await expect(page.getByRole('cell', { name: 'capacita_di_carico' })).toBeVisible();

  await page.goto('/components');
  await page.getByRole('button', { name: /Nuovo componente|Nuovo/ }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Categoria/).selectOption({ label: name });
  await dialog.getByLabel(/^Frequenza/).fill('16M');
  await dialog.getByLabel(/^Capacità di carico/).fill('18p');
  await expect(dialog.getByLabel(/^Nome/)).toHaveValue(`${name} 16MHz 18pF`);
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('Y-16MHZ-18PF');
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
