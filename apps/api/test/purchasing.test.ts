import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, makeCtx, newComponent, newLocation, settle, stock, uid, type Ctx } from './helpers';

describeDb('purchase orders', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  async function orderedPo(qty = 10, price = 0.5) {
    const c = await newComponent(ctx);
    const [a, b] = [await newLocation(ctx), await newLocation(ctx)];
    const sup = await ctx.suppliers.create({ name: uid('Sup') } as never);
    const po = await ctx.orders.create({ code: uid('PO'), supplierId: sup.id, lines: [{ componentId: c.id, quantity: qty, unitPrice: price }] } as never);
    await ctx.orders.submit(po.id, { receivingLocationId: a.id } as never);
    return { c, a, b, po, lineId: po.lines[0].id };
  }

  it('submit books onOrder once and refuses a second submit', async () => {
    const { c, a, po } = await orderedPo();
    await expect(ctx.orders.submit(po.id, { receivingLocationId: a.id } as never)).rejects.toThrow();
    expect((await stock(ctx, c.id)).onOrder).toBe(10);
  });

  it('the same line twice beyond the ordered quantity is refused and nothing is booked', async () => {
    const { c, b, po, lineId } = await orderedPo();
    await expect(
      ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 6 }, { lineId, quantity: 6 }] } as never),
    ).rejects.toThrow();
    const s = await stock(ctx, c.id);
    expect(s.quantity).toBe(0);
    expect(s.onOrder).toBe(10);
    expect(await ctx.prisma.stockMovement.count({ where: { componentId: c.id } })).toBe(0);
  });

  it('a concurrent double receive books the goods only once', async () => {
    const { c, b, po, lineId } = await orderedPo();
    const r = await settle([0, 1].map(() => ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 6 }] } as never)));
    expect(r.ok).toBe(1);
    const s = await stock(ctx, c.id);
    expect(s.quantity).toBe(6);
  });

  it('onOrder is released at the submit location even when received elsewhere', async () => {
    const { c, a, b, po, lineId } = await orderedPo();
    await ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 6 }] } as never);
    const s = await stock(ctx, c.id);
    expect(s.onOrder).toBe(4);
    const atA = s.byLocation.find((l) => l.locationId === a.id);
    const atB = s.byLocation.find((l) => l.locationId === b.id);
    expect(atB?.quantity).toBe(6);
    expect(atA?.quantity ?? 0).toBe(0);
    const order = await ctx.orders.findOne(po.id);
    expect(order?.status).toBe('PARTIAL');
  });

  it('cancel releases the outstanding onOrder and blocks further receipts', async () => {
    const { c, b, po, lineId } = await orderedPo();
    await ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 3 }] } as never);
    const cancelled = await ctx.orders.cancel(po.id);
    expect(cancelled?.status).toBe('CANCELLED');
    const s = await stock(ctx, c.id);
    expect(s.onOrder).toBe(0);
    expect(s.quantity).toBe(3); // what was received stays
    await expect(ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 1 }] } as never)).rejects.toThrow();
  });

  it('receiving updates last and moving-average price', async () => {
    const { c, b, po, lineId } = await orderedPo(10, 2);
    await ctx.orders.receive(po.id, { locationId: b.id, lines: [{ lineId, quantity: 10 }] } as never);
    const comp = await ctx.prisma.component.findUniqueOrThrow({ where: { id: c.id } });
    expect(Number(comp.lastPrice)).toBe(2);
    expect(Number(comp.avgPrice)).toBe(2);
    expect((await ctx.orders.findOne(po.id))?.status).toBe('RECEIVED');
  });

  it('an order cannot reference a deleted component', async () => {
    const c = await newComponent(ctx);
    await ctx.components.remove(c.id);
    const sup = await ctx.suppliers.create({ name: uid('Sup') } as never);
    await expect(
      ctx.orders.create({ code: uid('PO'), supplierId: sup.id, lines: [{ componentId: c.id, quantity: 1 }] } as never),
    ).rejects.toThrow();
  });
});
