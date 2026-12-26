import { expect, test } from '@playwright/test';
import { E2E_ADMIN } from './helpers';

/**
 * The range filters travel as nested query keys (ranges[0][field]=…). They only
 * work with the extended query parser, which Express 5 no longer uses by
 * default: this goes through the real HTTP stack, unlike the API unit tests.
 */
test('range filters reach the component search', async ({ request }) => {
  const login = await request.post('/api/auth/login', {
    data: { email: E2E_ADMIN.email, password: E2E_ADMIN.password },
  });
  const headers = { authorization: `Bearer ${(await login.json()).accessToken}` };

  const categories = await (await request.get('/api/categories', { headers })).json();
  const resistors = (categories.items ?? categories).find((c: { slug: string }) => c.slug === 'resistors');
  expect(resistors, 'seeded category').toBeTruthy();

  const tag = `E2E-${Date.now()}`;
  for (const [suffix, resistance] of [['LOW', 100], ['MID', 10_000], ['HIGH', 1_000_000]] as const) {
    const res = await request.post('/api/components', {
      headers,
      data: { name: `${tag} ${suffix}`, internalCode: `${tag}-${suffix}`, categoryId: resistors.id, parameters: { resistance } },
    });
    expect(res.status(), await res.text()).toBe(201);
  }

  const query = new URLSearchParams({
    categorySlug: 'resistors',
    'ranges[0][field]': 'resistance',
    'ranges[0][from]': '1k',
    'ranges[0][to]': '100k',
    limit: '100',
  });
  const res = await request.get(`/api/components/search?${query}`, { headers });
  expect(res.status(), await res.text()).toBe(200);
  const codes = (await res.json()).items.map((c: { internalCode: string }) => c.internalCode).filter((c: string) => c.startsWith(tag));
  expect(codes).toEqual([`${tag}-MID`]);
});
