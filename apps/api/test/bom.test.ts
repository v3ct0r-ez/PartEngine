import { afterAll, beforeAll, expect, it } from 'vitest';
import { describeDb, makeCtx, newComponent, newLocation, uid, type Ctx } from './helpers';

describeDb('BOM availability', () => {
  let ctx: Ctx;
  beforeAll(async () => { ctx = await makeCtx(); });
  afterAll(async () => { await ctx?.prisma.$disconnect(); });

  it('allocates stock across lines of the same component instead of counting it twice', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 8, toLocationId: a.id } as never);
    const bom = await ctx.bom.create({ code: uid('BOM'), name: 'T', lines: [{ componentId: c.id, quantity: 5 }, { componentId: c.id, quantity: 5 }] } as never);
    const v = await ctx.bom.findOne(bom.id);
    expect(v.lines[0].status).toBe('AVAILABLE');
    expect(v.lines[1].status).not.toBe('AVAILABLE');
    expect(v.status).not.toBe('AVAILABLE');
  });

  it('a deleted component counts as missing', async () => {
    const c = await newComponent(ctx);
    const a = await newLocation(ctx);
    await ctx.inventory.createMovement({ type: 'INBOUND', componentId: c.id, quantity: 100, toLocationId: a.id } as never);
    const bom = await ctx.bom.create({ code: uid('BOM'), name: 'T', lines: [{ componentId: c.id, quantity: 1 }] } as never);
    await ctx.components.remove(c.id);
    const v = await ctx.bom.findOne(bom.id);
    expect(v.lines[0].status).toBe('MISSING');
  });
});
