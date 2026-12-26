import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, letters, makeCtx, newComponent, uid, type Ctx } from './helpers';

describeDb('component search', () => {
  let ctx: Ctx;
  // A unique word in every name of this suite, to isolate its parts.
  const tag = `Z${letters()}`.toLowerCase();
  const ids: Record<string, string> = {};
  beforeAll(async () => {
    ctx = await makeCtx();
    const mk = async (code: string, v: string, extra: Record<string, string> = {}) => {
      const c = await newComponent(ctx, { slug: 'capacitors', code: `${code}-${tag}`, name: `Cond ${tag} ${v}`, parameters: { capacitance: v }, ...extra });
      ids[code] = c.id;
    };
    await mk('C100N', '100n', { mpn: `GRM188R71H104${tag.toUpperCase()}`, description: 'MLCC X7R' });
    await mk('C6P8', '6.8p');
    await mk('C1P5', '1.5p');
    await mk('C2P2', '2.2p');
    await mk('C3U3', '3.3u');
  });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  const codes = (r: { items: { internalCode: string }[] }) => r.items.map((i) => i.internalCode.replace(`-${tag}`, ''));

  it('finds a part by natural-language parameter ("condensatore 100nF") despite float noise', async () => {
    const r = await ctx.components.search({ q: `condensatore 100nF ${tag}` } as never);
    expect(codes(r)).toEqual(['C100N']);
  });

  it('keeps pF values distinct (no rounding of the projection)', async () => {
    expect(codes(await ctx.components.search({ q: `condensatore 2.2pF ${tag}` } as never))).toEqual(['C2P2']);
    expect(codes(await ctx.components.search({ q: `condensatore 1.5pF ${tag}` } as never))).toEqual(['C1P5']);
    const pv = await ctx.prisma.componentParameterValue.findFirstOrThrow({ where: { componentId: ids.C6P8, fieldKey: 'capacitance' } });
    expect(Number(pv.numeric)).toBeCloseTo(6.8e-12, 20);
  });

  it('matches every free-text word, in any order', async () => {
    const r = await ctx.components.search({ q: `x7r ${tag} grm188` } as never);
    expect(codes(r)).toEqual(['C100N']);
  });

  it('pasted tabs and spaces are not saved, and "led" also finds the addressable ones', async () => {
    const q = await newComponent(ctx, { slug: 'bjts', name: `BJT \t${tag}led `, parameters: { type: 'NPN', package: '\tSOT-23 ' } });
    expect([q.name, q.parameters]).toEqual([`BJT ${tag}led`, { type: 'NPN', package: 'SOT-23' }]);
    const led = await newComponent(ctx, { slug: 'addressable_leds', name: `LED ${tag}led`, parameters: { color: 'RGBW', chip: 'SK6812', voltage_min: '3.7V', voltage_max: '5.5V' } });
    for (const text of ['led', 'led 5V', 'neopixel']) {
      const r = await ctx.components.search({ q: `${text} ${tag}led` } as never);
      expect(r.items.map((i) => i.id), text).toEqual([led.id]);
    }
    await ctx.prisma.component.deleteMany({ where: { id: { in: [q.id, led.id] } } });
  });

  it('sorts by a quantity unit-aware', async () => {
    const r = await ctx.components.search({ q: tag, sortField: 'capacitance', sortDir: 'asc', limit: 50 } as never);
    expect(codes(r)).toEqual(['C1P5', 'C2P2', 'C6P8', 'C100N', 'C3U3']);
  });

  it.each([
    ['name', undefined],
    ['parameter', 'capacitance'],
  ])('cursor pagination returns every row exactly once (sorted by %s)', async (_label, sortField) => {
    const seen: string[] = [];
    let cursor: string | null | undefined;
    do {
      const page = await ctx.components.search({ q: tag, limit: 2, sortField, cursor: cursor ?? undefined } as never);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    } while (cursor);
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
  });

  it('changing a field type rebuilds the indexed projection', async () => {
    const cat = await ctx.categories.create({ slug: uid('cat').toLowerCase(), name: uid('Categoria') } as never);
    const field = await ctx.categories.addField(cat.id, { key: 'voltage', label: 'Tensione', type: 'QUANTITY', unit: 'V' } as never);
    const c = await ctx.components.create({ internalCode: uid('V'), name: 'V part', categoryId: cat.id, parameters: { voltage: '50' } } as never);
    const range = { categorySlug: cat.slug, ranges: [{ field: 'voltage', from: 40, to: 60 }] };
    expect((await ctx.components.search(range as never)).items.map((i) => i.id)).toEqual([c.id]);

    await ctx.categories.updateField(field.id, { type: 'TEXT' } as never);
    expect((await ctx.components.search(range as never)).items).toHaveLength(0);

    await ctx.categories.updateField(field.id, { type: 'QUANTITY' } as never);
    expect((await ctx.components.search(range as never)).items.map((i) => i.id)).toEqual([c.id]);
  });

  it('removing a field also strips its stored value', async () => {
    const cat = await ctx.categories.create({ slug: uid('cat').toLowerCase(), name: uid('Categoria') } as never);
    const field = await ctx.categories.addField(cat.id, { key: 'color', label: 'Colore', type: 'TEXT' } as never);
    const c = await ctx.components.create({ internalCode: uid('K'), name: 'K', categoryId: cat.id, parameters: { color: 'rosso' } } as never);
    await ctx.categories.removeField(field.id);
    const after = await ctx.prisma.component.findUniqueOrThrow({ where: { id: c.id } });
    expect((after.parameters as Record<string, unknown>).color).toBeUndefined();
  });

  it('drops parameter keys the category does not define', async () => {
    const c = await newComponent(ctx, { slug: 'capacitors', parameters: { capacitance: '1n', bogus: '<script>' } });
    const stored = await ctx.prisma.component.findUniqueOrThrow({ where: { id: c.id } });
    expect(Object.keys(stored.parameters as object)).toEqual(['capacitance']);
  });

  it('a supply voltage finds the parts whose range includes it', async () => {
    await newComponent(ctx, { slug: 'microcontrollers', code: `MCU-${tag}`, name: `Micro ${tag}`, parameters: { voltage_min: '2', voltage_max: '3.6V' } });
    expect(codes(await ctx.components.search({ q: `microcontrollore 3.3V ${tag}` } as never))).toEqual(['MCU']);
    expect(codes(await ctx.components.search({ q: `microcontrollore 5V ${tag}` } as never))).toEqual([]);
  });

  it('a word that names a category still finds a part that only has it in the name', async () => {
    await newComponent(ctx, { slug: 'drivers_interfaces', code: `DRV-${tag}`, name: `Driver motore ${tag}`, parameters: { function: 'H-bridge' } });
    expect(codes(await ctx.components.search({ q: `motore ${tag}` } as never))).toEqual(['DRV']);
  });

  it('reads a range filter in the unit of its field', async () => {
    await newComponent(ctx, { slug: 'batteries', code: `BAT-${tag}`, name: `Cella ${tag}`, parameters: { capacity: '2500mAh' } });
    const find = (from: string, to: string) =>
      ctx.components.search({ q: tag, categorySlug: 'batteries', ranges: [{ field: 'capacity', from, to }] } as never);
    expect(codes(await find('2000mAh', '3Ah'))).toEqual(['BAT']);
    expect(codes(await find('3000mAh', '4Ah'))).toEqual([]);
  });
});
