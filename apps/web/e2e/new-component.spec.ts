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

test('a component just created opens ready to load its pieces', async ({ page }) => {
  const code = `NEW-${Date.now()}`;
  await page.goto('/components');
  await page.getByRole('button', { name: '+ Nuovo', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel(/^Categoria/).selectOption({ label: 'Resistori' });
  await dialog.getByLabel(/^Valore/).fill('4k7');
  await dialog.getByLabel(/^Codice interno/).fill(code);
  await dialog.getByRole('button', { name: 'Salva' }).click();

  await expect(dialog).toBeHidden();
  await expect(page.getByText(code)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nuovo movimento' })).toBeVisible();
  await expect(page.getByLabel('Quantità', { exact: true })).toBeFocused();

  // Editing it afterwards stays on the card; the list has it too.
  await page.getByRole('button', { name: 'Modifica componente' }).click();
  await expect(dialog.getByRole('button', { name: 'Salva' })).toBeEnabled(); // the record is loaded
  await dialog.getByLabel(/^Nome/).fill('Rinominato');
  await dialog.getByRole('button', { name: 'Salva' }).click();
  await expect(page.getByRole('heading', { name: 'Rinominato' })).toBeVisible();
  await page.getByRole('button', { name: /Torna all'elenco/ }).click();
  await page.getByLabel('Ricerca', { exact: true }).fill(code);
  await expect(page.getByRole('cell', { name: code })).toBeVisible();
});

test('changing category keeps the parameters the two have in common', async ({ page }) => {
  await page.goto('/components');
  await page.getByRole('button', { name: '+ Nuovo', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const category = dialog.getByLabel(/^Categoria/);
  await category.selectOption({ label: 'LED' });
  await dialog.getByLabel(/^Colore/).selectOption('RGBW');
  await dialog.getByLabel(/^Tensione diretta/).fill('3.2');
  await dialog.getByLabel(/^Footprint/).selectOption('5050');
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('D-RGBW-3.2V-5050');

  await category.selectOption({ label: 'LED indirizzabili' });
  await expect(dialog.getByLabel(/^Colori/)).toHaveValue('RGBW');
  await dialog.getByLabel(/^Driver integrato/).fill('SK6812');
  await dialog.getByLabel(/^Temperatura del bianco/).fill('3000K');
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue('D-RGBW-SK6812-3000K-5050');

  // Nothing in common: nothing left over.
  await category.selectOption({ label: 'Resistori' });
  await expect(dialog.getByLabel(/^Footprint/)).toHaveValue('');
  await expect(dialog.getByRole('button', { name: 'Salva' })).toBeDisabled();
});
