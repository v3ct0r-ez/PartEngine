import { afterAll, beforeAll, expect, it } from 'vitest';
import { StockCountsService } from '../src/inventory/stock-counts.service';
import { describeDb, letters, makeCtx, newComponent, settle, type Ctx } from './helpers';

describeDb('physical inventory (stock counts)', () => {
  let ctx: Ctx;
  let counts: StockCountsService;
  beforeAll(async () => {
    ctx = await makeCtx();
    counts = new StockCountsService(ctx.prisma, ctx.inventory, ctx.notifications);
  });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  /** Isolated warehouse with one main location (+ one slot) and one other main location. */
  async function setup() {
    const code = letters();
    const wh = await ctx.prisma.warehouse.create({ data: { code: `W${code}`, name: `Test ${code}` } });
    const main = await ctx.prisma.location.create({ data: { warehouseId: wh.id, kind: 'cabinet', code: `${code}-01` } });
    const slot = await ctx.prisma.location.create({
      data: { warehouseId: wh.id, kind: 'drawer', code: `${code}-01-1`, parentId: main.id },
    });
    const other = await ctx.prisma.location.create({ data: { warehouseId: wh.id, kind: 'cabinet', code: `${code}-02` } });
    return { wh, main, slot, other };
  }
  const inbound = (componentId: string, locationId: string, quantity: number) =>
    ctx.inventory.createMovement({ type: 'INBOUND', componentId, quantity, toLocationId: locationId } as never);
  const qtyAt = async (componentId: string, locationId: string) => {
    const l = await ctx.prisma.stockLevel.findUnique({
      where: { componentId_locationId: { componentId, locationId } },
    });
    return l ? Number(l.quantity) : 0;
  };
  const lineOf = (c: Awaited<ReturnType<StockCountsService['findOne']>>, componentId: string, locationId: string) =>
    c.lines.find((l) => l.componentId === componentId && l.locationId === locationId)!;

  it('snapshots one line per stock level in scope (live components only)', async () => {
    const { wh, main, slot, other } = await setup();
    const [a, b, gone] = [await newComponent(ctx), await newComponent(ctx), await newComponent(ctx)];
    await inbound(a.id, main.id, 10);
    await inbound(b.id, slot.id, 4);
    await inbound(a.id, other.id, 7);
    await inbound(gone.id, main.id, 3);
    await ctx.prisma.component.update({ where: { id: gone.id }, data: { deletedAt: new Date() } });

    const whole = await counts.create({ warehouseId: wh.id });
    expect(whole.code).toMatch(/^INV-\d{8}-\d{3}$/);
    expect(whole.status).toBe('OPEN');
    expect(whole.lines).toHaveLength(3); // soft-deleted component excluded
    expect(lineOf(whole, a.id, main.id).expected).toBe(10);
    expect(lineOf(whole, a.id, main.id).counted).toBeNull();

    // Root = main location + its slots only.
    const scoped = await counts.create({ warehouseId: wh.id, rootLocationId: main.id });
    expect(scoped.lines.map((l) => l.locationId).sort()).toEqual([main.id, slot.id].sort());
    expect(scoped.code).not.toBe(whole.code);

    // Root from another warehouse is rejected.
    const foreign = await setup();
    await expect(counts.create({ warehouseId: wh.id, rootLocationId: foreign.main.id })).rejects.toThrow(/non appartiene/);
  });

  it('set and clear counts; list reports progress and differences', async () => {
    const { wh, main } = await setup();
    const [a, b] = [await newComponent(ctx), await newComponent(ctx)];
    await inbound(a.id, main.id, 10);
    await inbound(b.id, main.id, 5);
    let c = await counts.create({ warehouseId: wh.id });
    const la = lineOf(c, a.id, main.id);
    const lb = lineOf(c, b.id, main.id);

    c = await counts.setCounts(c.id, { lines: [{ lineId: la.id, counted: 8 }, { lineId: lb.id, counted: 5 }] });
    expect(lineOf(c, a.id, main.id).counted).toBe(8);
    expect(lineOf(c, a.id, main.id).difference).toBe(-2);
    expect(lineOf(c, b.id, main.id).difference).toBe(0);
    expect(c.totals).toMatchObject({ lines: 2, counted: 2, differences: 1, netDelta: -2 });

    c = await counts.setCounts(c.id, { lines: [{ lineId: lb.id, counted: null }] });
    expect(lineOf(c, b.id, main.id).counted).toBeNull();
    expect(c.totals.counted).toBe(1);

    const listed = (await counts.findAll({ warehouseId: wh.id })).find((x) => x.id === c.id)!;
    expect(listed).toMatchObject({ lineCount: 2, countedCount: 1, differenceCount: 1 });

    // Lines of another session are refused.
    const other = await counts.create({ warehouseId: wh.id });
    await expect(counts.setCounts(other.id, { lines: [{ lineId: la.id, counted: 1 }] })).rejects.toThrow(/non appartengono/);
  });

  it('apply sets stock to the counted value using the CURRENT quantity; uncounted lines untouched', async () => {
    const { wh, main, slot } = await setup();
    const [a, b, u] = [await newComponent(ctx), await newComponent(ctx), await newComponent(ctx)];
    await inbound(a.id, main.id, 10);
    await inbound(b.id, slot.id, 4);
    await inbound(u.id, main.id, 6);
    const c = await counts.create({ warehouseId: wh.id });

    // A movement recorded while counting changes the current quantity: the
    // delta must be computed on it (not on the snapshot) so stock ends at the count.
    await counts.setCounts(c.id, {
      lines: [
        { lineId: lineOf(c, a.id, main.id).id, counted: 9 },
        { lineId: lineOf(c, b.id, slot.id).id, counted: 6 },
      ],
    });
    await inbound(a.id, main.id, 3); // movement during the count: current = 13, snapshot = 10

    const res = await counts.apply(c.id, undefined);
    expect(res).toMatchObject({ status: 'APPLIED', adjusted: 2, unchanged: 0, uncounted: 1 });
    expect(res.netDelta).toBe(-4 + 2); // A: 9 − 13 = −4, B: 6 − 4 = +2
    expect(res.message).toMatch(/non contate lasciate invariate/);

    expect(await qtyAt(a.id, main.id)).toBe(9);
    expect(await qtyAt(b.id, slot.id)).toBe(6);
    expect(await qtyAt(u.id, main.id)).toBe(6); // uncounted → untouched

    const mv = await ctx.prisma.stockMovement.findMany({ where: { reference: c.code }, orderBy: { quantity: 'asc' } });
    expect(mv.map((m) => [m.type, Number(m.quantity), m.reason])).toEqual([
      ['ADJUSTMENT', -4, `Inventario ${c.code}`],
      ['ADJUSTMENT', 2, `Inventario ${c.code}`],
    ]);
    const after = await counts.findOne(c.id);
    expect(after.status).toBe('APPLIED');
    expect(after.appliedAt).not.toBeNull();
    expect(lineOf(after, a.id, main.id).applied).toBe(-4);
    expect(lineOf(after, u.id, main.id).applied).toBeNull();
  });

  it('counted below the reserved quantity fails atomically with a clear message', async () => {
    const { wh, main } = await setup();
    const [a, r] = [await newComponent(ctx), await newComponent(ctx)];
    await inbound(a.id, main.id, 10);
    await inbound(r.id, main.id, 10);
    await ctx.inventory.reserve({ componentId: r.id, locationId: main.id, quantity: 6 } as never);
    const c = await counts.create({ warehouseId: wh.id });
    await counts.setCounts(c.id, {
      lines: [
        { lineId: lineOf(c, a.id, main.id).id, counted: 3 }, // would be adjusted…
        { lineId: lineOf(c, r.id, main.id).id, counted: 4 }, // …but this one is below reserved (6)
      ],
    });

    await expect(counts.apply(c.id)).rejects.toThrow(/prenotati.*Rilascia prima la prenotazione/);
    // Nothing applied: whole transaction rolled back.
    expect(await qtyAt(a.id, main.id)).toBe(10);
    expect(await qtyAt(r.id, main.id)).toBe(10);
    expect(await ctx.prisma.stockMovement.count({ where: { reference: c.code } })).toBe(0);
    expect((await counts.findOne(c.id)).status).toBe('OPEN');

    // Release the reservation → apply succeeds.
    await ctx.inventory.release({ componentId: r.id, locationId: main.id, quantity: 6 } as never);
    await counts.apply(c.id);
    expect(await qtyAt(r.id, main.id)).toBe(4);
    expect(await qtyAt(a.id, main.id)).toBe(3);
  });

  it('found item: a new line (expected 0) creates stock on apply', async () => {
    const { wh, main, slot, other } = await setup();
    const a = await newComponent(ctx);
    const found = await newComponent(ctx);
    await inbound(a.id, main.id, 2);
    const c = await counts.create({ warehouseId: wh.id, rootLocationId: main.id });

    let d = await counts.addLine(c.id, { componentId: found.id, locationId: slot.id, counted: 5 });
    expect(lineOf(d, found.id, slot.id)).toMatchObject({ expected: 0, counted: 5, current: 0, difference: 5 });
    // Same component/location again just updates the count (no duplicate line).
    d = await counts.addLine(c.id, { componentId: found.id, locationId: slot.id, counted: 7 });
    expect(d.lines.filter((l) => l.componentId === found.id)).toHaveLength(1);
    expect(lineOf(d, found.id, slot.id).counted).toBe(7);

    // Outside the session scope (other main location) is refused.
    await expect(counts.addLine(c.id, { componentId: found.id, locationId: other.id, counted: 1 })).rejects.toThrow(/fuori/);

    await counts.apply(c.id);
    expect(await qtyAt(found.id, slot.id)).toBe(7);
    expect(await qtyAt(a.id, main.id)).toBe(2); // uncounted
  });

  it('a session cannot be edited, re-applied or cancelled after apply', async () => {
    const { wh, main } = await setup();
    const a = await newComponent(ctx);
    await inbound(a.id, main.id, 5);
    const c = await counts.create({ warehouseId: wh.id });
    const line = lineOf(c, a.id, main.id);
    await counts.setCounts(c.id, { lines: [{ lineId: line.id, counted: 4 }] });
    await counts.apply(c.id);

    await expect(counts.setCounts(c.id, { lines: [{ lineId: line.id, counted: 1 }] })).rejects.toThrow(/già applicato/);
    await expect(counts.addLine(c.id, { componentId: a.id, locationId: main.id, counted: 1 })).rejects.toThrow(/già applicato/);
    await expect(counts.apply(c.id)).rejects.toThrow(/già applicato/);
    await expect(counts.cancel(c.id)).rejects.toThrow(/già applicato/);
    expect(await qtyAt(a.id, main.id)).toBe(4);
  });

  it('concurrent applies of the same session adjust stock only once', async () => {
    const { wh, main } = await setup();
    const a = await newComponent(ctx);
    await inbound(a.id, main.id, 10);
    const c = await counts.create({ warehouseId: wh.id });
    await counts.setCounts(c.id, { lines: [{ lineId: lineOf(c, a.id, main.id).id, counted: 7 }] });
    const r = await settle([counts.apply(c.id), counts.apply(c.id), counts.apply(c.id)]);
    expect(r.ok).toBe(1);
    expect(await qtyAt(a.id, main.id)).toBe(7);
    expect(await ctx.prisma.stockMovement.count({ where: { reference: c.code } })).toBe(1);
  });

  it('cancel closes the session without touching stock', async () => {
    const { wh, main } = await setup();
    const a = await newComponent(ctx);
    await inbound(a.id, main.id, 5);
    const c = await counts.create({ warehouseId: wh.id });
    await counts.setCounts(c.id, { lines: [{ lineId: lineOf(c, a.id, main.id).id, counted: 1 }] });
    const cancelled = await counts.cancel(c.id);
    expect(cancelled.status).toBe('CANCELLED');
    expect(await qtyAt(a.id, main.id)).toBe(5);
    await expect(counts.apply(c.id)).rejects.toThrow(/annullato/);
    await expect(counts.setCounts(c.id, { lines: [{ lineId: lineOf(c, a.id, main.id).id, counted: 2 }] })).rejects.toThrow(/annullato/);
  });
});
