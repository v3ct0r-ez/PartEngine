import { expect, test, type Page } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';
import { E2E_ADMIN } from './helpers';

test.use({ storageState: ADMIN_STATE });

/** First note (Hz) of the sounds of the default style. */
const NAMES: Record<number, string> = {
  784: 'success', 349: 'error', 494: 'remove', 587: 'open', 880: 'close', 392: 'print', 1175: 'click',
};

/** Lists the sounds played: each goes through one filter, then its first note. */
async function recordSounds(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { __sounds: (number | null)[] };
    w.__sounds = [];
    const filter = BaseAudioContext.prototype.createBiquadFilter;
    BaseAudioContext.prototype.createBiquadFilter = function () {
      w.__sounds.push(null);
      return filter.call(this);
    };
    const osc = BaseAudioContext.prototype.createOscillator;
    BaseAudioContext.prototype.createOscillator = function () {
      const o = osc.call(this);
      const set = o.frequency.setValueAtTime.bind(o.frequency);
      o.frequency.setValueAtTime = (f, at) => {
        if (w.__sounds.at(-1) === null) w.__sounds[w.__sounds.length - 1] = f;
        return set(f, at);
      };
      return o;
    };
  });
  const all = async () => {
    const notes = await page.evaluate(() => (window as unknown as { __sounds: number[] }).__sounds);
    return notes.map((f) => NAMES[f] ?? String(f));
  };
  /** The sounds of one action, once it is over. */
  const during = async (action: () => Promise<unknown>) => {
    await page.waitForTimeout(300); // past the last sound
    const before = (await all()).length;
    await action();
    await page.waitForTimeout(400);
    return (await all()).slice(before);
  };
  return { all, during };
}

test('preferences: sound style, preview and interface sounds', async ({ page }) => {
  const sounds = await recordSounds(page);
  await page.goto('/preferences');
  const style = page.getByRole('combobox', { name: 'Stile' });
  await expect(style).toHaveValue('soft');

  const group = page.getByRole('group', { name: 'Ascolta' });
  for (const name of ['Conferma', 'Errore', 'Carico', 'Scarico']) await group.getByRole('button', { name, exact: true }).click();
  expect(await sounds.all()).toHaveLength(4);

  // Without them, changing page is silent.
  const clicks = page.getByLabel('Clic, aperture e chiusure');
  const saved = () => page.waitForResponse((r) => r.request().method() !== 'GET' && r.url().includes('/preferences') && r.ok());
  await Promise.all([saved(), clicks.click()]);
  await page.getByRole('navigation').getByRole('link', { name: 'Fornitori' }).click();
  await expect(page.getByRole('heading', { name: 'Fornitori' })).toBeVisible();
  expect(await sounds.all()).toHaveLength(4);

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
  const { during } = await recordSounds(page);
  await page.goto(`/components?open=${(await res.json()).id}`);
  const dialogs = page.getByRole('dialog');
  expect(await during(() => page.getByRole('button', { name: 'Modifica componente' }).click())).toEqual(['open']);
  expect(await during(() => dialogs.getByRole('button', { name: 'Elimina', exact: true }).click())).toEqual(['open']);
  expect(await during(async () => {
    await dialogs.last().getByRole('button', { name: /Conferma|Elimina|OK/ }).click();
    await expect(dialogs).toHaveCount(0);
  })).toEqual(['remove']); // without the generic "saved" one on top
});

test('no control is silent: open, close, print, save, choose', async ({ page }) => {
  await page.route('**/inventory/warehouses/*/locations', (route) =>
    route.fulfill({ json: [{ id: 'a', code: 'A-01', kind: 'drawer', barcode: null, children: [] }] }),
  );
  const { during } = await recordSounds(page);
  const press = (name: string) => during(() => page.getByRole('button', { name, exact: true }).last().click());
  await page.goto('/locations');
  await expect(page.getByText('A-01', { exact: true }).last()).toBeVisible();

  expect(await press('Etichetta')).toEqual(['open']);
  expect(await press('Stampa')).toEqual(['print']);
  expect(await press('Chiudi')).toEqual(['close']);
  expect(await press('+ Slot')).toEqual(['open']);
  expect(await during(() => page.keyboard.press('Escape'))).toEqual(['close']);
  expect(await press('+ Slot')).toEqual(['open']);
  expect(await press('Annulla')).toEqual(['close']);
  expect(await press('Elimina')).toEqual(['open']);
  expect(await press('Annulla')).toEqual(['close']);

  // Changing page, saving (one sound, not a click too) and choosing.
  expect(await during(() => page.getByRole('navigation').getByRole('link', { name: 'Produttori' }).click())).toEqual(['click']);
  await page.getByPlaceholder(/nome/i).or(page.getByLabel(/nome/i)).first().fill(`Suoni ${Date.now()}`);
  expect(await during(() => page.locator('form button[type=submit]').first().click())).toEqual(['success']);
  await page.goto('/categories');
  await page.locator('main select').first().focus();
  expect(await during(() => page.keyboard.press('ArrowDown'))).toEqual(['click']);
});

test('the login has its sounds, unless they were turned off on this PC', async ({ browser }) => {
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  const page = await context.newPage();
  const { during } = await recordSounds(page);
  await page.goto('/');
  await page.getByLabel('Email').fill(E2E_ADMIN.email);
  await page.getByLabel('Password').fill('sbagliata');
  expect(await during(() => page.getByRole('button', { name: 'Accedi' }).click())).toEqual(['error']);
  await page.evaluate(() => localStorage.setItem('soundConfig', JSON.stringify({ enabled: false })));
  await page.reload();
  await page.getByLabel('Email').fill(E2E_ADMIN.email);
  await page.getByLabel('Password').fill('sbagliata');
  expect(await during(() => page.getByRole('button', { name: 'Accedi' }).click())).toEqual([]);
  await context.close();
});
