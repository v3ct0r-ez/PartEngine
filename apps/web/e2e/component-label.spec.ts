import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

// Real parts: the first printed on two labels, the second broke "MECCANIC / O".
const PARTS = [
  { code: 'J-PUSHINCAGECLAMP-2PIN-3.5-FEMMINA-17.5A', name: 'Connettori Push-in CAGE CLAMP 2 pin 3.5 Femmina 17.5A' },
  { code: 'K-230V-8A-250V-DPDT-MECCANICO', name: 'Relè 230V 8A 250V DPDT Meccanico' },
];

for (const { code, name } of PARTS) {
  test(`the label of ${code} fits on one label`, async ({ page, context }) => {
    await page.route('**/components/part-1', (route) =>
      route.fulfill({ json: { id: 'part-1', internalCode: code, name, parameters: {}, category: { slug: 'relays', name: 'Relè' } } }),
    );
    await page.goto('/components?open=part-1');
    await page.getByRole('button', { name: 'Etichetta' }).click();
    const frame = page.locator(`iframe[title="Anteprima ${code}"]`);
    const info = frame.contentFrame().locator('.info');
    await expect(info).toContainText(name);

    // All the text is inside its column, which is inside the margins.
    const { below, wide, lastWordLines } = await info.evaluate((el) => {
      const label = el.parentElement!.getBoundingClientRect();
      const texts = [...el.children].map((c) => c.getBoundingClientRect().bottom);
      const node = el.querySelector('.code')!.firstChild!;
      const range = document.createRange();
      range.setStart(node, node.textContent!.lastIndexOf('-') + 1);
      range.setEnd(node, node.textContent!.length);
      return {
        below: Math.max(...texts) - (label.bottom - (2 * 96) / 25.4),
        wide: el.scrollWidth - el.clientWidth,
        lastWordLines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size,
      };
    });
    expect(below).toBeLessThan(1);
    expect(wide).toBeLessThanOrEqual(0);
    expect(lastWordLines).toBe(1);

    const print = await context.newPage();
    await print.setContent((await frame.getAttribute('srcdoc'))!);
    const pdf = (await print.pdf({ preferCSSPageSize: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  });
}
