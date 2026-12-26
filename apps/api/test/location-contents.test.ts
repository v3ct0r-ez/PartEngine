import { afterAll, beforeAll, expect, it } from 'vitest';
import { LocationsService } from '../src/inventory/locations.service';
import { describeDb, letters, makeCtx, newComponent, type Ctx } from './helpers';

describeDb('contents of a scanned location', () => {
  let ctx: Ctx;
  let locations: LocationsService;
  beforeAll(async () => {
    ctx = await makeCtx();
    locations = new LocationsService(ctx.prisma);
  });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  it('lists the parts of a slot, and of every slot for a main location', async () => {
    const wh = await ctx.prisma.warehouse.findFirstOrThrow();
    const code = `${letters()}-01`;
    const main = await locations.create({ warehouseId: wh.id, kind: 'drawer', code } as never);
    const slot = (n: number, barcode?: string) =>
      locations.create({ warehouseId: wh.id, kind: 'box', parentId: main.id, slot: n, barcode } as never);
    const [two, ten, empty] = [await slot(2, `BC-${code}`), await slot(10), await slot(11)];
    const [a, b, gone] = [await newComponent(ctx), await newComponent(ctx), await newComponent(ctx)];
    const load = (componentId: string, toLocationId: string, quantity: number) =>
      ctx.inventory.createMovement({ type: 'INBOUND', componentId, toLocationId, quantity } as never);
    await load(a.id, two.id, 5);
    await load(b.id, two.id, 7);
    await load(a.id, ten.id, 3);
    await load(b.id, ten.id, 4);
    await ctx.inventory.reserve({ componentId: a.id, locationId: two.id, quantity: 2 } as never);
    // Neither an emptied level nor a deleted part shows up.
    await ctx.inventory.createMovement({ type: 'OUTBOUND', componentId: b.id, fromLocationId: ten.id, quantity: 4 } as never);
    await load(gone.id, two.id, 1);
    await ctx.prisma.component.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const [found, ...more] = await locations.contents(` ${two.code.toLowerCase()} `);
    expect(more).toEqual([]);
    expect(found).toMatchObject({ code: two.code, isSlot: true, warehouse: { id: wh.id } });
    expect(found.items.map((i) => [i.internalCode, i.quantity, i.reserved]).sort()).toEqual(
      [[a.internalCode, 5, 2], [b.internalCode, 7, 0]].sort(),
    );
    expect((await locations.contents(`BC-${code}`))[0].id).toBe(two.id);

    const [whole] = await locations.contents(code);
    expect(whole.isSlot).toBe(false);
    expect(whole.items.map((i) => i.locationCode)).toEqual([two.code, two.code, ten.code]);

    expect((await locations.contents(empty.code))[0].items).toEqual([]);
    expect(await locations.contents('NOPE-99-9')).toEqual([]);
    expect(await locations.contents('  ')).toEqual([]);
  });

  it('creates several slots with consecutive numbers, all or none', async () => {
    const wh = await ctx.prisma.warehouse.findFirstOrThrow();
    const code = `${letters()}-03`;
    const main = await locations.create({ warehouseId: wh.id, kind: 'drawer', code } as never);
    const add = (count: number, slot?: number) => locations.createSlots({ warehouseId: wh.id, parentId: main.id, count, slot });
    const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${code}-${from + i}`);

    const first = await add(10);
    expect(first.map((l) => l.code)).toEqual(range(1, 10));
    expect(first.every((l) => l.kind === 'box' && l.parentId === main.id)).toBe(true);
    expect((await add(2, 14)).map((l) => l.code)).toEqual(range(14, 15));
    // 11–13 are free, 14 and 15 are not.
    await expect(add(5, 11)).rejects.toThrow(`${code}-14, ${code}-15 esistono già`);
    expect(await ctx.prisma.location.count({ where: { parentId: main.id } })).toBe(12);
    expect((await add(3)).map((l) => l.code)).toEqual(range(16, 18));

    await expect(locations.createSlots({ warehouseId: wh.id, parentId: first[0].id, count: 2 })).rejects.toThrow('ubicazione principale');
    await expect(locations.createSlots({ warehouseId: 'other', parentId: main.id, count: 2 })).rejects.toThrow('stesso magazzino');
  });

  it('returns the location of every warehouse that uses the code', async () => {
    const code = `${letters()}-02`;
    const first = await ctx.prisma.warehouse.findFirstOrThrow();
    const second = await ctx.prisma.warehouse.create({ data: { code: `W${letters()}`, name: 'Secondo' } });
    for (const w of [first, second]) await locations.create({ warehouseId: w.id, kind: 'shelf', code } as never);
    expect((await locations.contents(code)).map((l) => l.warehouse.id).sort()).toEqual([first.id, second.id].sort());
    await ctx.prisma.warehouse.delete({ where: { id: second.id } });
  });
});
