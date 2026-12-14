import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, makeCtx, newComponent, newLocation, settle, stock, type Ctx } from './helpers';

describeDb('inventory movements', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  it('reserved stock cannot be withdrawn (OUTBOUND / TRANSFER)', async () => {
    const c = await newComponent(ctx);
    const [a, b] = [await newLocation(ctx), await newLocation(ctx)];
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 10, toLocationId: a.id } as never);
    await ctx.inventory.reserve({ componentId: c.id, locationId: a.id, quantity: 8 } as never);

    await expect(
      ctx.inventory.createMovement({ type: 'OUTBOUND', componentId: c.id, quantity: 10, fromLocationId: a.id, reason: 't' } as never),
    ).rejects.toThrow(/prenotati/);
    await expect(
      ctx.inventory.createMovement({ type: 'TRANSFER', componentId: c.id, quantity: 3, fromLocationId: a.id, toLocationId: b.id } as never),
    ).rejects.toThrow();
    await ctx.inventory.createMovement({ type: 'OUTBOUND', componentId: c.id, quantity: 2, fromLocationId: a.id, reason: 't' } as never);

    const s = await stock(ctx, c.id);
    expect(s.quantity).toBe(8);
    expect(s.reserved).toBe(8);
    expect(s.available).toBe(0);
  });

  it('negative ADJUSTMENT cannot go below the reserved quantity', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 5, toLocationId: a.id } as never);
    await ctx.inventory.reserve({ componentId: c.id, locationId: a.id, quantity: 4 } as never);
    await expect(
      ctx.inventory.createMovement({ type: 'ADJUSTMENT', componentId: c.id, quantity: -2, fromLocationId: a.id, reason: 'conta' } as never),
    ).rejects.toThrow();
  });

  it('concurrent withdrawals can never oversell', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 8, toLocationId: a.id } as never);
    const r = await settle(
      Array.from({ length: 6 }, () =>
        ctx.inventory.createMovement({ type: 'OUTBOUND', componentId: c.id, quantity: 3, fromLocationId: a.id, reason: 'race' } as never),
      ),
    );
    expect(r.ok).toBe(2);
    expect((await stock(ctx, c.id)).quantity).toBe(2);
    // the ledger matches the stock: exactly 2 OUTBOUND rows were written
    expect(await ctx.prisma.stockMovement.count({ where: { componentId: c.id, type: 'OUTBOUND' } })).toBe(2);
  });

  it('movements on a soft-deleted component are refused', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.components.remove(c.id);
    await expect(
      ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 1, toLocationId: a.id } as never),
    ).rejects.toThrow(/eliminato/);
    await expect(ctx.inventory.componentStock(c.id)).rejects.toThrow();
  });

  it('release cannot exceed what is reserved', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 5, toLocationId: a.id } as never);
    await ctx.inventory.reserve({ componentId: c.id, locationId: a.id, quantity: 2 } as never);
    await expect(ctx.inventory.release({ componentId: c.id, locationId: a.id, quantity: 3 } as never)).rejects.toThrow();
    await ctx.inventory.release({ componentId: c.id, locationId: a.id, quantity: 2 } as never);
    expect((await stock(ctx, c.id)).reserved).toBe(0);
  });
});
