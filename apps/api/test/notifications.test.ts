import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, makeCtx, newComponent, newLocation, type Ctx } from './helpers';

describeDb('notifications lifecycle', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  const kindsOf = async (id: string) =>
    (await ctx.notifications.list()).filter((n) => n.entityId === id).map((n) => n.kind).sort();

  it('a new unplaced part without a minimum only gets NO_LOCATION + MISSING_DATASHEET', async () => {
    const c = await newComponent(ctx);
    expect(await kindsOf(c.id)).toEqual(['MISSING_DATASHEET', 'NO_LOCATION']);
  });

  it('acknowledged alerts are not recreated by the sweep', async () => {
    const c = await newComponent(ctx);
    await ctx.notifications.markAllRead();
    await ctx.notifications.evaluateAll();
    await ctx.notifications.evaluateAll();
    const rows = await ctx.prisma.notification.findMany({ where: { entityId: c.id } });
    expect(rows).toHaveLength(2);
    expect(rows.every((n) => n.isRead && !n.resolvedAt)).toBe(true);
  });

  it('alerts resolve as soon as the condition clears (event-driven)', async () => {
    const c = await newComponent(ctx, { minQty: 5 });
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 2, toLocationId: a.id } as never);
    expect(await kindsOf(c.id)).toContain('CRITICAL_STOCK');
    expect(await kindsOf(c.id)).not.toContain('NO_LOCATION');
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 10, toLocationId: a.id } as never);
    expect(await kindsOf(c.id)).not.toContain('CRITICAL_STOCK');
    const resolved = await ctx.prisma.notification.findFirst({ where: { entityId: c.id, kind: 'CRITICAL_STOCK' } });
    expect(resolved?.resolvedAt).not.toBeNull();
  });

  it('minQty 0 never raises a stock alert', async () => {
    const c = await newComponent(ctx, { minQty: 0 });
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 1, toLocationId: a.id } as never);
    await ctx.inventory.createMovement({ type: 'OUTBOUND', componentId: c.id, quantity: 1, fromLocationId: a.id, reason: 'x' } as never);
    const k = await kindsOf(c.id);
    expect(k.some((x) => x.endsWith('_STOCK'))).toBe(false);
  });

  it('deleting a component closes its alerts', async () => {
    const c = await newComponent(ctx);
    await ctx.components.remove(c.id);
    expect(await kindsOf(c.id)).toEqual([]);
  });
});
