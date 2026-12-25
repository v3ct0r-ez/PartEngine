import { afterAll, beforeAll, expect, it } from 'vitest';
import { ReorderService } from '../src/purchasing/reorder.service';
import { describeDb, makeCtx, newComponent, newLocation, uid, type Ctx } from './helpers';

describeDb('reorder below minimum', () => {
  let ctx: Ctx;
  let reorder: ReorderService;
  beforeAll(async () => {
    ctx = await makeCtx();
    reorder = new ReorderService(ctx.prisma);
  });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  async function lowPart(opts: { min: number; have: number; ideal?: number }) {
    const c = await newComponent(ctx, { minQty: opts.min });
    if (opts.ideal != null) await ctx.prisma.component.update({ where: { id: c.id }, data: { idealQty: opts.ideal } });
    const loc = await newLocation(ctx);
    if (opts.have > 0) {
      await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: opts.have, toLocationId: loc.id } as never);
    }
    return { c, loc };
  }
  const find = async (id: string) => (await reorder.suggestions()).find((r) => r.componentId === id);

  it('suggests a part at or below minimum, up to the ideal level, with the preferred supplier', async () => {
    const { c } = await lowPart({ min: 10, have: 4, ideal: 50 });
    const cheap = await ctx.suppliers.create({ name: uid('Cheap') } as never);
    const pref = await ctx.suppliers.create({ name: uid('Pref') } as never);
    await ctx.prisma.supplierPart.createMany({
      data: [
        { supplierId: cheap.id, componentId: c.id, unitPrice: 0.01 },
        { supplierId: pref.id, componentId: c.id, unitPrice: 0.05, isPreferred: true, moq: 100 },
      ],
    });
    const row = await find(c.id);
    expect(row).toBeDefined();
    expect(row!.available).toBe(4);
    expect(row!.supplier?.id).toBe(pref.id);
    // 50 − 4 = 46, raised to the preferred supplier's minimum order (100).
    expect(row!.quantity).toBe(100);
    expect(row!.offers).toHaveLength(2);
  });

  it('setting the preferred supplier is exclusive, reversible, and leaves prices alone', async () => {
    const { c } = await lowPart({ min: 10, have: 0 });
    const cheap = await ctx.suppliers.create({ name: uid('Cheap') } as never);
    const dear = await ctx.suppliers.create({ name: uid('Dear') } as never);
    const p1 = await ctx.suppliers.upsertPart({ supplierId: dear.id, componentId: c.id, unitPrice: 0.05 } as never);
    const p2 = await ctx.suppliers.upsertPart({ supplierId: cheap.id, componentId: c.id, unitPrice: 0.01 } as never);
    expect((await find(c.id))?.supplier?.id).toBe(cheap.id);

    await ctx.suppliers.setPreferredPart(p1.id, true);
    expect((await find(c.id))?.supplier?.id).toBe(dear.id);
    const before = await ctx.prisma.supplierPart.findUniqueOrThrow({ where: { id: p1.id } });
    expect(before.updatedAt).toEqual(p1.updatedAt);

    const swapped = await ctx.suppliers.setPreferredPart(p2.id, true);
    expect(swapped.filter((p) => p.isPreferred).map((p) => p.id)).toEqual([p2.id]);

    await ctx.suppliers.setPreferredPart(p1.id, true);
    await ctx.suppliers.setPreferredPart(p1.id, false);
    expect((await find(c.id))?.supplier?.id).toBe(cheap.id);
    await expect(ctx.suppliers.setPreferredPart('missing', true)).rejects.toThrow('non trovato');
  });

  it('ignores parts above minimum, without minimum, or deleted', async () => {
    const ok = await lowPart({ min: 5, have: 20 });
    const noMin = await lowPart({ min: 0, have: 0 });
    const gone = await lowPart({ min: 5, have: 0 });
    await ctx.components.remove(gone.c.id);
    const ids = new Set((await reorder.suggestions()).map((r) => r.componentId));
    expect(ids.has(ok.c.id)).toBe(false);
    expect(ids.has(noMin.c.id)).toBe(false);
    expect(ids.has(gone.c.id)).toBe(false);
  });

  it('reservations count against availability', async () => {
    const { c, loc } = await lowPart({ min: 5, have: 8 });
    expect(await find(c.id)).toBeUndefined();
    await ctx.inventory.reserve({ componentId: c.id, locationId: loc.id, quantity: 4 } as never);
    expect((await find(c.id))?.available).toBe(4);
  });

  it('creates one draft per supplier, and the drafted quantity stops the suggestion', async () => {
    const a = await lowPart({ min: 10, have: 0 });
    const b = await lowPart({ min: 10, have: 0 });
    const s1 = await ctx.suppliers.create({ name: uid('S1') } as never);
    const s2 = await ctx.suppliers.create({ name: uid('S2') } as never);
    const ra = await find(a.c.id);
    const created = await reorder.createDrafts({
      lines: [
        { componentId: a.c.id, supplierId: s1.id, quantity: ra!.quantity },
        { componentId: b.c.id, supplierId: s2.id, quantity: 25, unitPrice: 0.2 },
      ],
    });
    expect(created).toHaveLength(2);
    expect(created.every((o) => o.status === 'DRAFT')).toBe(true);
    expect(new Set(created.map((o) => o.code)).size).toBe(2);
    expect(created.every((o) => /^RIO-\d{8}-\d{3}$/.test(o.code))).toBe(true);

    // Covered by the drafts → no longer suggested.
    expect(await find(a.c.id)).toBeUndefined();
    expect(await find(b.c.id)).toBeUndefined();

    // Cancelling a draft brings the suggestion back.
    await ctx.orders.cancel(created[1].id);
    expect((await find(b.c.id))?.inDraft).toBe(0);
  });

  it('a second batch on the same day continues the numbering', async () => {
    const p = await lowPart({ min: 3, have: 0 });
    const s = await ctx.suppliers.create({ name: uid('S') } as never);
    const [first] = await reorder.createDrafts({ lines: [{ componentId: p.c.id, supplierId: s.id, quantity: 1 }] });
    const [second] = await reorder.createDrafts({ lines: [{ componentId: p.c.id, supplierId: s.id, quantity: 1 }] });
    expect(Number(second.code.slice(-3))).toBe(Number(first.code.slice(-3)) + 1);
  });

  it('refuses deleted components and unknown suppliers', async () => {
    const p = await lowPart({ min: 3, have: 0 });
    const s = await ctx.suppliers.create({ name: uid('S') } as never);
    await expect(reorder.createDrafts({ lines: [{ componentId: p.c.id, supplierId: 'nope', quantity: 1 }] })).rejects.toThrow();
    await ctx.components.remove(p.c.id);
    await expect(reorder.createDrafts({ lines: [{ componentId: p.c.id, supplierId: s.id, quantity: 1 }] })).rejects.toThrow();
  });
});
