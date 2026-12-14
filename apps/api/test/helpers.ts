import { JwtService } from '@nestjs/jwt';
import { describe } from 'vitest';
import { AuthService } from '../src/auth/auth.service';
import { BomService } from '../src/bom/bom.service';
import { CategoriesService } from '../src/categories/categories.service';
import { ComponentsService } from '../src/components/components.service';
import { InventoryService } from '../src/inventory/inventory.service';
import { NotificationsService } from '../src/notifications/notifications.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { PurchaseOrdersService } from '../src/purchasing/purchase-orders.service';
import { SuppliersService } from '../src/purchasing/suppliers.service';
import { SeedService } from '../src/seed/seed.service';

export const TEST_DB = process.env.TEST_DATABASE_URL;

/** describe() that is skipped (with the reason in its title) without a test DB. */
export const describeDb = (name: string, fn: () => void) =>
  TEST_DB ? describe(name, fn) : describe.skip(`${name} (TEST_DATABASE_URL not set)`, fn);

export type Ctx = Awaited<ReturnType<typeof makeCtx>>;

/** Real services wired by hand (no Nest DI) over a real Prisma connection. */
export async function makeCtx() {
  process.env.DATABASE_URL = TEST_DB;
  process.env.JWT_ACCESS_SECRET ||= 'integration-test-secret-0123456789';
  const prisma = new PrismaService();
  await prisma.$connect();
  await new SeedService(prisma).onModuleInit(); // taxonomy + default warehouse (idempotent)

  const notifications = new NotificationsService(prisma); // no onModuleInit → no sweep timer
  const inventory = new InventoryService(prisma, notifications);
  const ctx = {
    prisma,
    notifications,
    inventory,
    orders: new PurchaseOrdersService(prisma, inventory, notifications),
    suppliers: new SuppliersService(prisma),
    bom: new BomService(prisma),
    components: new ComponentsService(prisma, notifications),
    categories: new CategoriesService(prisma),
    auth: new AuthService(prisma, new JwtService()),
  };
  return ctx;
}

let seq = 0;
/** Unique, letters-only token (location codes must be letters + "-NN"). */
export function letters(): string {
  let n = Date.now() % 100000 * 100 + seq++;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26);
  } while (n > 0);
  return s;
}
export const uid = (prefix: string) => `${prefix}-${letters()}`;

export async function category(ctx: Ctx, slug: string) {
  const c = await ctx.prisma.category.findUniqueOrThrow({ where: { slug }, include: { fields: true } });
  return c;
}

export async function newLocation(ctx: Ctx) {
  const wh = await ctx.prisma.warehouse.findFirstOrThrow();
  return ctx.prisma.location.create({ data: { warehouseId: wh.id, kind: 'drawer', code: `${letters()}-01` } });
}

export async function newComponent(
  ctx: Ctx,
  opts: { slug?: string; minQty?: number; parameters?: Record<string, unknown>; name?: string; mpn?: string; description?: string; code?: string } = {},
) {
  const cat = await category(ctx, opts.slug ?? 'resistors');
  return ctx.components.create({
    internalCode: opts.code ?? uid('T'),
    name: opts.name ?? 'Test part',
    categoryId: cat.id,
    minQty: opts.minQty,
    mpn: opts.mpn,
    description: opts.description,
    // Required recognition field of the default category (resistors).
    parameters: opts.parameters ?? (opts.slug ? {} : { resistance: '10k' }),
  } as never);
}

export const stock = (ctx: Ctx, componentId: string) => ctx.inventory.componentStock(componentId);

/** Settle all promises and return [fulfilled, rejected] counts. */
export async function settle<T>(ps: Promise<T>[]) {
  const r = await Promise.allSettled(ps);
  return { ok: r.filter((x) => x.status === 'fulfilled').length, ko: r.filter((x) => x.status === 'rejected').length };
}
