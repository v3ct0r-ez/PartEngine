import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

/** Values written the usual way are accepted, and two different screws are two codes. */
test('usual units are accepted and different parts get different codes', async ({ page }) => {
  const newPart = async (category: string) => {
    await page.goto('/components');
    await page.getByRole('button', { name: /Nuovo componente|Nuovo/ }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel(/^Categoria/).selectOption({ label: category });
    return dialog;
  };

  let dialog = await newPart('Batterie e accumulatori');
  await expect(dialog.getByLabel(/^Capacità/)).toHaveAttribute('placeholder', 'es. 2000mAh');
  await dialog.getByLabel(/^Capacità/).fill('2500mAh');
  await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue(/-2\.5AH$/);
  await expect(dialog.getByText('valore non valido')).toHaveCount(0);

  const code = async (thread: string, length: string) => {
    dialog = await newPart('Viteria');
    await dialog.getByLabel(/^Filettatura/).fill(thread);
    await dialog.getByLabel(/^Lunghezza/).fill(length);
    await dialog.getByLabel(/^Testa/).selectOption('Svasata');
    await expect(dialog.getByLabel(/^Codice interno/)).toHaveValue(/SVASATA/);
    return dialog.getByLabel(/^Codice interno/).inputValue();
  };
  expect(await code('M3', '10')).not.toBe(await code('M4', '20'));
});
