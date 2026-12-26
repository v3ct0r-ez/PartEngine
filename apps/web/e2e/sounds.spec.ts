import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';
import { E2E_ADMIN } from './helpers';

test.use({ storageState: ADMIN_STATE });

/** Counts sounds: every sound of the default style goes through one filter. */
async function countSounds(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __sounds: number };
    w.__sounds = 0;
    const create = BaseAudioContext.prototype.createBiquadFilter;
    BaseAudioContext.prototype.createBiquadFilter = function () {
      w.__sounds++;
      return create.call(this);
    };
  });
  return () => page.evaluate(() => (window as unknown as { __sounds: number }).__sounds);
}

test('preferences: sound style, preview and menu clicks', async ({ page }) => {
  const sounds = await countSounds(page);
  await page.goto('/preferences');
  const style = page.getByRole('combobox', { name: 'Stile' });
  await expect(style).toHaveValue('soft');

  const group = page.getByRole('group', { name: 'Ascolta' });
  for (const name of ['Conferma', 'Errore', 'Carico', 'Scarico']) await group.getByRole('button', { name, exact: true }).click();
  expect(await sounds()).toBe(4);

  // Without menu clicks, changing page is silent.
  const clicks = page.getByLabel('Clic quando cambi pagina o scheda');
  const saved = () => page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes('/preferences') && r.ok());
  await Promise.all([saved(), clicks.click()]);
  await page.getByRole('navigation').getByRole('link', { name: 'Fornitori' }).click();
  await expect(page.getByRole('heading', { name: 'Fornitori' })).toBeVisible();
  expect(await sounds()).toBe(4);

  await page.goto('/preferences');
  await expect(clicks).not.toBeChecked();
  await Promise.all([saved(), clicks.click()]);
  await Promise.all([saved(), style.selectOption('crystal')]);
  await page.reload();
  await expect(style).toHaveValue('crystal');
  await Promise.all([saved(), style.selectOption('soft')]);
});

test('one action plays one sound', async ({ page, request }) => {
  const login = await request.post('/api/auth/login', { data: { email: E2E_ADMIN.email, password: E2E_ADMIN.password } });
  const headers = { authorization: `Bearer ${(await login.json()).accessToken}` };
  const categories = await (await request.get('/api/categories', { headers })).json();
  const res = await request.post('/api/components', {
    headers,
    data: {
      name: 'Da eliminare', internalCode: `DEL-${Date.now()}`, parameters: { resistance: 10 },
      categoryId: categories.find((c: { slug: string }) => c.slug === 'resistors').id,
    },
  });
  const sounds = await countSounds(page);
  await page.goto(`/components?open=${(await res.json()).id}`);
  await page.getByRole('button', { name: 'Modifica componente' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Elimina', exact: true }).click();
  await page.waitForTimeout(400);
  const before = await sounds();
  await page.getByRole('dialog').last().getByRole('button', { name: /Conferma|Elimina|OK/ }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  // The deletion sound, without the generic "saved" one on top.
  expect(await sounds()).toBe(before + 1);
});
