import { TAXONOMY, type TaxonomyGroup } from '@partengine/core';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { SeedService } from '../src/seed/seed.service';
import { describeDb, makeCtx, type Ctx } from './helpers';

/** What a future version would ship: today's taxonomy plus these. */
const withNew = (...extra: TaxonomyGroup[]): TaxonomyGroup[] => [
  ...TAXONOMY.map((g) => ({ ...g, categories: [...g.categories, ...extra.filter((e) => e.slug === g.slug).flatMap((e) => e.categories)] })),
  ...extra.filter((e) => !TAXONOMY.some((g) => g.slug === e.slug)),
];
const leaf = (slug: string, name: string) => ({
  slug, name, codePrefix: 'ZZ', fields: [{ key: 'power', label: 'Potenza', type: 'QUANTITY' as const, unit: 'W' }],
});

describeDb('default categories after an update', () => {
  let ctx: Ctx;
  let seed: SeedService;
  beforeAll(async () => {
    ctx = await makeCtx();
    seed = new SeedService(ctx.prisma);
  });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  const all = () => ctx.prisma.category.findMany({ include: { fields: { orderBy: { id: 'asc' } } }, orderBy: { id: 'asc' } });
  const bySlug = (slug: string) => ctx.prisma.category.findUnique({ where: { slug }, include: { fields: true, parent: true } });

  it('adds only the new ones, leaves everything else untouched, and never brings back a deleted one', async () => {
    const passive = (await bySlug('passive'))!;
    // The user's own category and an edited default one.
    await ctx.categories.create({ slug: 'my_tubes', name: 'Valvole', parentId: passive.id } as never);
    await ctx.categories.update((await bySlug('fans'))!.id, { name: 'Le mie ventole' } as never);
    await ctx.categories.remove((await bySlug('gps_gsm_modules'))!.id);
    const before = await all();
    expect(await seed.syncDefaultCategories()).toEqual([]); // plain restart
    expect(await all()).toEqual(before);

    const next = withNew({ slug: 'passive', name: 'x', categories: [leaf('test_varistors', 'Varistori')] });
    expect(await seed.syncDefaultCategories(next)).toEqual(['test_varistors']);
    const added = (await bySlug('test_varistors'))!;
    expect([added.parent?.slug, added.isSystem, added.fields.map((f) => f.key)]).toEqual(['passive', true, ['power']]);
    expect(added.sortOrder).toBe(Math.max(...before.filter((c) => c.parentId === passive.id).map((c) => c.sortOrder)) + 1);
    expect((await all()).filter((c) => c.id !== added.id)).toEqual(before);

    await ctx.categories.remove(added.id);
    expect(await seed.syncDefaultCategories(next)).toEqual([]);
    expect(await all()).toEqual(before);
  });

  it('parameters added by the user go last, in the order they were added', async () => {
    const cat = await ctx.categories.create({ slug: 'test_order', name: 'Ordine' } as never);
    for (const key of ['zeta', 'alfa', 'mu']) await ctx.categories.addField(cat.id, { key, label: key, type: 'STRING' } as never);
    const fields = (await ctx.categories.get(cat.id)).fields;
    expect(fields.map((f) => [f.key, f.sortOrder])).toEqual([['zeta', 0], ['alfa', 1], ['mu', 2]]);
  });

  it("keeps the user's category when a new default has the same slug or name", async () => {
    const passive = (await bySlug('passive'))!;
    await ctx.categories.create({ slug: 'test_crystals', name: 'I miei quarzi', parentId: passive.id } as never);
    await ctx.categories.create({ slug: 'mie_antenne', name: 'antenne ', parentId: passive.id } as never);
    const before = await all();
    const next = withNew({ slug: 'passive', name: 'x', categories: [leaf('test_crystals', 'Quarzi'), leaf('test_antennas', 'Antenne')] });
    expect(await seed.syncDefaultCategories(next)).toEqual([]);
    expect(await all()).toEqual(before);
  });

  it('creates a missing group, even if its slug is taken by a category', async () => {
    const passive = (await bySlug('passive'))!;
    await ctx.categories.create({ slug: 'test_robotics', name: 'Robot vari', parentId: passive.id } as never);
    const next = withNew(
      { slug: 'test_robotics', name: 'Robotica', categories: [leaf('test_servos', 'Servo')] },
      { slug: 'test_optics', name: 'Ottica', categories: [leaf('test_lenses', 'Lenti'), leaf('test_prisms', 'Prismi')] },
    );
    expect(await seed.syncDefaultCategories(next)).toEqual(['test_servos', 'test_lenses', 'test_prisms']);
    const servos = (await bySlug('test_servos'))!;
    expect([servos.parent?.slug, servos.parent?.name, servos.parent?.isGroup]).toEqual(['test_robotics_2', 'Robotica', true]);
    expect((await bySlug('test_lenses'))!.parentId).toBe((await bySlug('test_prisms'))!.parentId);
    expect((await bySlug('test_robotics'))!.name).toBe('Robot vari');
  });
});
