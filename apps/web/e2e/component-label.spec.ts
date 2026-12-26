import { expect, test } from '@playwright/test';
import { ADMIN_STATE } from './global-setup';

test.use({ storageState: ADMIN_STATE });

// Real parts: the first two printed on two labels, the third broke "MECCANIC / O".
const PARTS = [
  { code: 'J-PUSHINCAGECLAMP-2PIN-3.5-FEMMINA-17.5A', name: 'Connettori Push-in CAGE CLAMP 2 pin 3.5 Femmina 17.5A' },
  { code: 'D-VERDE-3.3V-20MA-199MCD-518NM-0603', name: 'LED Verde 3.3V 20mA 199mcd 518nm 0603' },
  { code: 'D-ARANCIONE-2.3V-20MA-315MCD-605NM-0603', name: 'LED Arancione 2.3V 20mA 315mcd 605nm 0603' },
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
    const lines = async (part: string) => (await info.locator(part).innerText()).split('\n');
    // Nothing is missing, no word is broken, and "D-" is not left alone.
    const codeLines = await lines('.code');
    expect(codeLines.join('')).toBe(code);
    expect((await lines('.name')).join(' ')).toBe(name);
    for (const l of codeLines.slice(0, -1)) expect(l).toMatch(/-$/);
    if (code.startsWith('D-')) expect(codeLines[0].length).toBeGreaterThan(2);

    // All the text is inside its column, which is inside the margins.
    const { below, wide } = await info.evaluate((el) => {
      const label = el.parentElement!.getBoundingClientRect();
      const texts = [...el.children].map((c) => c.getBoundingClientRect().bottom);
      return {
        below: Math.max(...texts) - (label.bottom - (2 * 96) / 25.4),
        wide: el.scrollWidth - el.clientWidth,
      };
    });
    expect(below).toBeLessThan(1);
    expect(wide).toBeLessThanOrEqual(0);

    // Every QR module is a whole number of printer dots, and starts on one.
    const qr = await info.evaluate((el) => {
      const box = el.parentElement!.querySelector<HTMLElement>('.qr')!;
      const dots = (mm: string) => (parseFloat(mm) / 25.4) * 203;
      const modules = box.querySelector('svg')!.viewBox.baseVal.width;
      return { module: dots(box.style.width) / modules, left: dots(box.style.left), top: dots(box.style.top) };
    });
    expect(qr.module).toBeGreaterThan(4.9);
    for (const v of Object.values(qr)) expect(Math.abs(v - Math.round(v))).toBeLessThan(0.01);

    const print = await context.newPage();
    await print.setContent((await frame.getAttribute('srcdoc'))!);
    const pdf = (await print.pdf({ preferCSSPageSize: true })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page\b/g)).toHaveLength(1);
  });
}
