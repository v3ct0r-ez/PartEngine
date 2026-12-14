import { afterAll, beforeAll, expect, it } from 'vitest';
import { KitsService } from '../src/kits/kits.service';
import { describeDb, makeCtx, newComponent, newLocation, stock, uid, type Ctx } from './helpers';

describeDb('kits', () => {
  let ctx: Ctx;
  let kits: KitsService;
  beforeAll(async () => {
    ctx = await makeCtx();
    kits = new KitsService(ctx.prisma as never, ctx.notifications);
  });
  afterAll(() => ctx.prisma.$disconnect());

  const inbound = (componentId: string, locationId: string, quantity: number) =>
    ctx.inventory.createMovement({ type: 'INBOUND', componentId, quantity, toLocationId: locationId } as never);
  const qtyAt = async (componentId: string, locationId: string) =>
    (await stock(ctx, componentId)).byLocation.find((b: { locationId: string }) => b.locationId === locationId)?.quantity;

  it('build consumes atomically: one short line → nothing consumed', async () => {
    const [c1, c2] = [await newComponent(ctx), await newComponent(ctx)];
    const a = await newLocation(ctx);
    await inbound(c1.id, a.id, 10);
    await inbound(c2.id, a.id, 3);
    const kit = await kits.create({ code: uid('KIT'), name: 'T', lines: [{ componentId: c1.id, quantity: 2 }, { componentId: c2.id, quantity: 2 }] });

    await expect(kits.build(kit.id, { locationId: a.id, quantity: 2 })).rejects.toThrow(/nessun componente è stato prelevato/);
    expect(await qtyAt(c1.id, a.id)).toBe(10);
    expect(await qtyAt(c2.id, a.id)).toBe(3);

    await kits.build(kit.id, { locationId: a.id, quantity: 1 });
    expect(await qtyAt(c1.id, a.id)).toBe(8);
    expect(await qtyAt(c2.id, a.id)).toBe(1);
    const movs = await ctx.prisma.stockMovement.count({ where: { reference: `KIT ${kit.code}`, type: 'OUTBOUND' } });
    expect(movs).toBe(2);
  });

  it('reserved stock is not consumable', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await inbound(c.id, a.id, 10);
    await ctx.inventory.reserve({ componentId: c.id, locationId: a.id, quantity: 8 } as never);
    const kit = await kits.create({ code: uid('KIT'), name: 'T', lines: [{ componentId: c.id, quantity: 3 }] });

    await expect(kits.build(kit.id, { locationId: a.id, quantity: 1 })).rejects.toThrow();
    expect(await qtyAt(c.id, a.id)).toBe(10);
    const detail = await kits.findOne(kit.id);
    expect(detail.lines[0].available).toBe(2);
    expect(detail.buildable).toEqual([]);
  });

  it('buildable per location = min over lines of floor(available / qty), only where every component is stocked', async () => {
    const [c1, c2] = [await newComponent(ctx), await newComponent(ctx)];
    const [a, b, c] = [await newLocation(ctx), await newLocation(ctx), await newLocation(ctx)];
    await inbound(c1.id, a.id, 10); // 10/3 → 3
    await inbound(c2.id, a.id, 9); //   9/2 → 4  ⇒ A: 3
    await inbound(c1.id, b.id, 30); // 30/3 → 10
    await inbound(c2.id, b.id, 11); // 11/2 → 5 ⇒ B: 5
    await inbound(c1.id, c.id, 100); // C lacks c2 ⇒ not listed
    await ctx.inventory.reserve({ componentId: c2.id, locationId: b.id, quantity: 2 } as never); // B: 9/2 → 4
    const kit = await kits.create({ code: uid('KIT'), name: 'T', lines: [{ componentId: c1.id, quantity: 3 }, { componentId: c2.id, quantity: 2 }] });

    const d = await kits.findOne(kit.id);
    expect(d.buildable.map((x) => [x.locationId, x.buildable])).toEqual([
      [b.id, 4],
      [a.id, 3],
    ]);
    expect(d.lines.find((l) => l.componentId === c1.id)?.available).toBe(140);
    const listed = (await kits.findAll()).find((k) => k.id === kit.id)!;
    expect(listed.maxBuildable).toBe(4);
    expect(listed.bestLocationCode).toBe(b.code);
    expect(listed.lineCount).toBe(2);
  });

  it('from-bom keeps matched lines, merges repeats and reports the unmatched ones', async () => {
    const [c1, c2] = [await newComponent(ctx), await newComponent(ctx)];
    const gone = await newComponent(ctx);
    const bom = await ctx.bom.create({
      code: uid('BOM'),
      name: 'Scheda',
      lines: [
        { componentId: c1.id, quantity: 2, reference: 'R1,R2' },
        { componentId: c1.id, quantity: 1, reference: 'R3' },
        { componentId: c2.id, quantity: 4, reference: 'C1' },
        { rawMpn: 'NOPE-123', quantity: 1, reference: 'U9' },
        { componentId: gone.id, quantity: 1, reference: 'D1' },
      ],
    } as never);
    await ctx.components.remove(gone.id);

    const r = await kits.fromBom(bom.id, { code: uid('KIT'), name: 'Da BOM' });
    expect(r.skipped.map((s) => s.reference).sort()).toEqual(['D1', 'U9']);
    const d = await kits.findOne(r.kit.id);
    const q = Object.fromEntries(d.lines.map((l) => [l.componentId, l.quantity]));
    expect(q).toEqual({ [c1.id]: 3, [c2.id]: 4 });
  });

  it('replace lines swaps the whole set; validation rejects bad input', async () => {
    const [c1, c2, c3] = [await newComponent(ctx), await newComponent(ctx), await newComponent(ctx)];
    const code = uid('KIT');
    const kit = await kits.create({ code, name: 'T', lines: [{ componentId: c1.id, quantity: 1 }, { componentId: c2.id, quantity: 1 }] });

    const d = await kits.replaceLines(kit.id, [{ componentId: c3.id, quantity: 5 }]);
    expect(d.lines.map((l) => [l.componentId, l.quantity])).toEqual([[c3.id, 5]]);

    await expect(kits.replaceLines(kit.id, [])).rejects.toThrow(/almeno un componente/);
    await expect(kits.create({ code, name: 'dup', lines: [{ componentId: c1.id, quantity: 1 }] })).rejects.toThrow(/Esiste già un kit/);
    await ctx.components.remove(c2.id);
    await expect(kits.replaceLines(kit.id, [{ componentId: c2.id, quantity: 1 }])).rejects.toThrow(/eliminati/);

    await kits.update(kit.id, { name: 'Nuovo nome' });
    expect((await kits.findOne(kit.id)).name).toBe('Nuovo nome');
    await kits.remove(kit.id);
    await expect(kits.findOne(kit.id)).rejects.toThrow(/Kit non trovato/);
  });

  it('a deleted component blocks building and says why', async () => {
    const [c1, c2] = [await newComponent(ctx), await newComponent(ctx)];
    const a = await newLocation(ctx);
    await inbound(c1.id, a.id, 10);
    await inbound(c2.id, a.id, 10);
    const kit = await kits.create({ code: uid('KIT'), name: 'T', lines: [{ componentId: c1.id, quantity: 1 }, { componentId: c2.id, quantity: 1 }] });
    await ctx.components.remove(c2.id);

    const d = await kits.findOne(kit.id);
    expect(d.blockedReason).toMatch(new RegExp(c2.internalCode));
    expect(d.buildable).toEqual([]);
    expect((await kits.findAll()).find((k) => k.id === kit.id)?.blocked).toBe(true);
    await expect(kits.build(kit.id, { locationId: a.id, quantity: 1 })).rejects.toThrow(/componenti eliminati/);
    expect(await qtyAt(c1.id, a.id)).toBe(10);
  });
});
