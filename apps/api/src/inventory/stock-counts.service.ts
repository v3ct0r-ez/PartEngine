import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, type StockCountStatus } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { InventoryService } from './inventory.service';
import type { AddCountLineDto, CreateStockCountDto, UpdateCountLinesDto } from './stock-counts.dto';

/** Quantities are Decimal(18,4): compare/subtract on a 4-decimal grid to avoid float noise. */
const q4 = (n: number) => Math.round(n * 10_000) / 10_000;
const num = (d: Prisma.Decimal | number | null | undefined) => (d == null ? 0 : Number(d));

const STATUS_LABEL: Record<StockCountStatus, string> = {
  OPEN: 'aperto',
  APPLIED: 'già applicato',
  CANCELLED: 'annullato',
};

/**
 * Physical inventory ("inventario fisico").
 *
 * A session snapshots every StockLevel in scope (whole warehouse, or one main
 * location and its slots) as `expected`. Operators fill `counted` per line.
 * Applying writes, in ONE transaction, an ADJUSTMENT movement per counted line
 * with delta = counted − CURRENT quantity (not the snapshot), so movements that
 * happened while counting are respected and stock ends exactly at the count.
 * Uncounted lines are left untouched.
 */
@Injectable()
export class StockCountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly notifications: NotificationsService,
  ) {}

  // ── Scope helpers ────────────────────────────────────────

  /** Location ids covered by a count: the whole warehouse, or root + all descendants. */
  private async scopeLocationIds(warehouseId: string, rootLocationId: string | null): Promise<string[]> {
    const all = await this.prisma.location.findMany({
      where: { warehouseId },
      select: { id: true, parentId: true },
    });
    if (!rootLocationId) return all.map((l) => l.id);
    const children = new Map<string, string[]>();
    for (const l of all) {
      if (!l.parentId) continue;
      const list = children.get(l.parentId) ?? [];
      list.push(l.id);
      children.set(l.parentId, list);
    }
    const out: string[] = [];
    const stack = [rootLocationId];
    while (stack.length) {
      const id = stack.pop()!;
      out.push(id);
      stack.push(...(children.get(id) ?? []));
    }
    return out;
  }

  /** Next free code of the day: INV-YYYYMMDD-NNN. */
  private async nextCode(): Promise<string> {
    const d = new Date();
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const prefix = `INV-${day}-`;
    const last = await this.prisma.stockCount.findFirst({
      where: { code: { startsWith: prefix } },
      orderBy: { code: 'desc' },
      select: { code: true },
    });
    const n = last ? Number.parseInt(last.code.slice(prefix.length), 10) || 0 : 0;
    return `${prefix}${String(n + 1).padStart(3, '0')}`;
  }

  private async getOrThrow(id: string) {
    const count = await this.prisma.stockCount.findUnique({ where: { id } });
    if (!count) throw new NotFoundException('Inventario non trovato');
    return count;
  }

  private assertOpen(count: { status: StockCountStatus; code: string }) {
    if (count.status !== 'OPEN') {
      throw new ConflictException(
        `L'inventario ${count.code} è ${STATUS_LABEL[count.status]}: non è più modificabile`,
      );
    }
  }

  /** Row-lock the session inside a transaction and re-check it is still OPEN. */
  private async lockOpen(tx: Prisma.TransactionClient, id: string, code: string) {
    const [row] = await tx.$queryRaw<{ status: StockCountStatus }[]>`
      SELECT status FROM "StockCount" WHERE id = ${id} FOR UPDATE`;
    if (!row) throw new NotFoundException('Inventario non trovato');
    this.assertOpen({ status: row.status, code });
  }

  /** Warehouse of a count (for access checks in the controller). */
  async warehouseOf(id: string): Promise<string> {
    return (await this.getOrThrow(id)).warehouseId;
  }

  // ── Create / read ────────────────────────────────────────

  async create(dto: CreateStockCountDto, userId?: string) {
    const warehouse = await this.prisma.warehouse.findUnique({ where: { id: dto.warehouseId } });
    if (!warehouse) throw new NotFoundException('Magazzino non trovato');
    const rootLocationId = dto.rootLocationId || null;
    if (rootLocationId) {
      const root = await this.prisma.location.findUnique({ where: { id: rootLocationId } });
      if (!root || root.warehouseId !== warehouse.id) {
        throw new BadRequestException("L'ubicazione scelta non appartiene a questo magazzino");
      }
    }
    const locationIds = await this.scopeLocationIds(warehouse.id, rootLocationId);
    const note = dto.note?.trim() || null;

    // The unique code can collide when two sessions start at the same instant:
    // retry with the next number instead of failing.
    for (let attempt = 0; ; attempt++) {
      const code = await this.nextCode();
      try {
        const count = await this.prisma.$transaction(async (tx) => {
          const levels = await tx.stockLevel.findMany({
            where: { locationId: { in: locationIds }, component: { deletedAt: null } },
            select: { componentId: true, locationId: true, quantity: true },
          });
          const created = await tx.stockCount.create({
            data: { code, warehouseId: warehouse.id, rootLocationId, note, createdById: userId ?? null },
          });
          if (levels.length) {
            await tx.stockCountLine.createMany({
              data: levels.map((l) => ({
                countId: created.id,
                componentId: l.componentId,
                locationId: l.locationId,
                expected: l.quantity,
              })),
            });
          }
          return created;
        });
        return this.findOne(count.id);
      } catch (err) {
        const dup =
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002' &&
          attempt < 5;
        if (!dup) throw err;
      }
    }
  }

  async findAll(filter: { status?: string; warehouseId?: string } = {}) {
    const where: Prisma.StockCountWhereInput = {};
    if (filter.status && ['OPEN', 'APPLIED', 'CANCELLED'].includes(filter.status)) {
      where.status = filter.status as StockCountStatus;
    }
    if (filter.warehouseId) where.warehouseId = filter.warehouseId;
    const counts = await this.prisma.stockCount.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 200,
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        rootLocation: { select: { id: true, code: true } },
      },
    });
    if (!counts.length) return [];

    const ids = counts.map((c) => c.id);
    // Per-session progress. A "difference" is what applying would change (OPEN:
    // counted vs current stock) or what it did change (APPLIED: delta written).
    const stats = await this.prisma.$queryRaw<
      { countId: string; total: number; counted: number; differences: number }[]
    >`
      SELECT l."countId",
             count(*)::int AS total,
             count(l.counted)::int AS counted,
             count(*) FILTER (
               WHERE l.counted IS NOT NULL AND (
                 CASE WHEN c.status = 'APPLIED' THEN coalesce(l.applied, 0) <> 0
                      ELSE l.counted <> coalesce(sl.quantity, 0) END)
             )::int AS differences
      FROM "StockCountLine" l
      JOIN "StockCount" c ON c.id = l."countId"
      LEFT JOIN "StockLevel" sl
        ON sl."componentId" = l."componentId" AND sl."locationId" = l."locationId"
      WHERE l."countId" IN (${Prisma.join(ids)})
      GROUP BY l."countId"`;
    const byId = new Map(stats.map((s) => [s.countId, s]));
    const users = await this.userNames(counts.map((c) => c.createdById));

    return counts.map((c) => {
      const s = byId.get(c.id);
      return {
        id: c.id,
        code: c.code,
        status: c.status,
        note: c.note,
        warehouse: c.warehouse,
        rootLocation: c.rootLocation,
        createdAt: c.createdAt,
        appliedAt: c.appliedAt,
        createdBy: c.createdById ? users.get(c.createdById) ?? null : null,
        lineCount: s?.total ?? 0,
        countedCount: s?.counted ?? 0,
        differenceCount: s?.differences ?? 0,
      };
    });
  }

  private async userNames(ids: (string | null)[]) {
    const unique = [...new Set(ids.filter((x): x is string => !!x))];
    if (!unique.length) return new Map<string, string>();
    const rows = await this.prisma.user.findMany({
      where: { id: { in: unique } },
      select: { id: true, fullName: true },
    });
    return new Map(rows.map((u) => [u.id, u.fullName]));
  }

  async findOne(id: string) {
    const count = await this.prisma.stockCount.findUnique({
      where: { id },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        rootLocation: { select: { id: true, code: true } },
        lines: {
          include: {
            component: { select: { internalCode: true, name: true, deletedAt: true } },
            location: { select: { code: true } },
          },
        },
      },
    });
    if (!count) throw new NotFoundException('Inventario non trovato');

    const levels = count.lines.length
      ? await this.prisma.stockLevel.findMany({
          where: {
            OR: count.lines.map((l) => ({ componentId: l.componentId, locationId: l.locationId })),
          },
          select: { componentId: true, locationId: true, quantity: true, reserved: true },
        })
      : [];
    const levelOf = new Map(levels.map((l) => [`${l.componentId}|${l.locationId}`, l]));

    const lines = count.lines
      .map((l) => {
        const level = levelOf.get(`${l.componentId}|${l.locationId}`);
        const current = num(level?.quantity);
        const counted = l.counted == null ? null : Number(l.counted);
        const applied = l.applied == null ? null : Number(l.applied);
        const difference =
          count.status === 'OPEN'
            ? counted == null
              ? null
              : q4(counted - current)
            : count.status === 'APPLIED'
              ? applied
              : null;
        return {
          id: l.id,
          componentId: l.componentId,
          internalCode: l.component.internalCode,
          name: l.component.name,
          componentDeleted: l.component.deletedAt != null,
          locationId: l.locationId,
          locationCode: l.location.code,
          expected: Number(l.expected),
          counted,
          countedAt: l.countedAt,
          current,
          reserved: num(level?.reserved),
          difference,
          applied,
        };
      })
      .sort(
        (a, b) =>
          a.locationCode.localeCompare(b.locationCode, 'it', { numeric: true }) ||
          a.internalCode.localeCompare(b.internalCode, 'it', { numeric: true }),
      );

    const counted = lines.filter((l) => l.counted != null);
    const changing = counted.filter((l) => l.difference != null && l.difference !== 0);
    const users = await this.userNames([count.createdById]);
    return {
      id: count.id,
      code: count.code,
      status: count.status,
      note: count.note,
      warehouse: count.warehouse,
      rootLocation: count.rootLocation,
      createdAt: count.createdAt,
      appliedAt: count.appliedAt,
      createdBy: count.createdById ? users.get(count.createdById) ?? null : null,
      totals: {
        lines: lines.length,
        counted: counted.length,
        differences: changing.length,
        netDelta: q4(changing.reduce((s, l) => s + (l.difference ?? 0), 0)),
      },
      lines,
    };
  }

  // ── Counting ─────────────────────────────────────────────

  async setCounts(id: string, dto: UpdateCountLinesDto) {
    const count = await this.getOrThrow(id);
    this.assertOpen(count);
    const ids = [...new Set(dto.lines.map((l) => l.lineId))];
    const owned = await this.prisma.stockCountLine.count({ where: { countId: id, id: { in: ids } } });
    if (owned !== ids.length) throw new BadRequestException("Alcune righe non appartengono a questo inventario");

    await this.prisma.$transaction(async (tx) => {
      // Re-check under lock: a concurrent apply/cancel must not see half-written counts.
      await this.lockOpen(tx, id, count.code);
      for (const l of dto.lines) {
        const counted = l.counted == null ? null : q4(l.counted);
        await tx.stockCountLine.update({
          where: { id: l.lineId },
          data: { counted, countedAt: counted == null ? null : new Date() },
        });
      }
    });
    return this.findOne(id);
  }

  async addLine(id: string, dto: AddCountLineDto) {
    const count = await this.getOrThrow(id);
    this.assertOpen(count);
    const location = await this.prisma.location.findUnique({ where: { id: dto.locationId } });
    if (!location || location.warehouseId !== count.warehouseId) {
      throw new BadRequestException("L'ubicazione non appartiene al magazzino di questo inventario");
    }
    if (count.rootLocationId) {
      const scope = await this.scopeLocationIds(count.warehouseId, count.rootLocationId);
      if (!scope.includes(location.id)) {
        throw new BadRequestException("L'ubicazione è fuori dall'area di questo inventario");
      }
    }
    const component = await this.prisma.component.findFirst({
      where: { id: dto.componentId, deletedAt: null },
      select: { id: true },
    });
    if (!component) throw new NotFoundException('Componente non trovato o eliminato');

    const counted = q4(dto.counted);
    await this.prisma.$transaction(async (tx) => {
      await this.lockOpen(tx, id, count.code);
      const key = { countId: id, componentId: dto.componentId, locationId: dto.locationId };
      const existing = await tx.stockCountLine.findUnique({
        where: { countId_componentId_locationId: key },
      });
      if (existing) {
        // Already in the session (e.g. scanned twice): just record the count.
        await tx.stockCountLine.update({
          where: { id: existing.id },
          data: { counted, countedAt: new Date() },
        });
        return;
      }
      // Expected = what the system holds there now (normally nothing).
      const level = await tx.stockLevel.findUnique({
        where: { componentId_locationId: { componentId: dto.componentId, locationId: dto.locationId } },
        select: { quantity: true },
      });
      await tx.stockCountLine.create({
        data: { ...key, expected: level?.quantity ?? 0, counted, countedAt: new Date() },
      });
    });
    return this.findOne(id);
  }

  // ── Apply / cancel ───────────────────────────────────────

  async apply(id: string, userId?: string) {
    const count = await this.getOrThrow(id);
    this.assertOpen(count);
    const reason = `Inventario ${count.code}`;

    const result = await this.prisma.$transaction(
      async (tx) => {
        // Lock the session row: two concurrent applies can't both pass the OPEN check.
        await this.lockOpen(tx, id, count.code);

        const lines = await tx.stockCountLine.findMany({
          where: { countId: id },
          include: {
            component: { select: { internalCode: true, deletedAt: true } },
            location: { select: { code: true } },
          },
        });
        let adjusted = 0;
        let unchanged = 0;
        let uncounted = 0;
        let netDelta = 0;
        const touched = new Set<string>();

        for (const line of lines) {
          if (line.counted == null) {
            uncounted++;
            continue;
          }
          const where = `${line.component.internalCode} in ${line.location.code}`;
          if (line.component.deletedAt) {
            throw new ConflictException(
              `Il componente ${line.component.internalCode} è stato eliminato durante l'inventario: ` +
                'svuota il suo conteggio oppure ripristina il componente, poi riprova',
            );
          }
          // Lock the stock row so the delta is computed on the quantity we write over.
          const [level] = await tx.$queryRaw<{ quantity: Prisma.Decimal; reserved: Prisma.Decimal }[]>`
            SELECT quantity, reserved FROM "StockLevel"
            WHERE "componentId" = ${line.componentId} AND "locationId" = ${line.locationId}
            FOR UPDATE`;
          const current = num(level?.quantity);
          const reserved = num(level?.reserved);
          const counted = Number(line.counted);
          if (counted < reserved) {
            throw new ConflictException(
              `${where}: contati ${counted} ma ${reserved} risultano prenotati. ` +
                'Rilascia prima la prenotazione (o correggi il conteggio), poi applica di nuovo l\'inventario',
            );
          }
          const delta = q4(counted - current);
          if (delta !== 0) {
            await this.inventory.applyMovement(
              tx,
              {
                type: 'ADJUSTMENT',
                componentId: line.componentId,
                toLocationId: line.locationId,
                quantity: delta,
                reason,
                reference: count.code,
              },
              userId,
            );
            adjusted++;
            netDelta += delta;
            touched.add(line.componentId);
          } else {
            unchanged++;
          }
          await tx.stockCountLine.update({ where: { id: line.id }, data: { applied: delta } });
        }

        await tx.stockCount.update({
          where: { id },
          data: { status: 'APPLIED', appliedAt: new Date() },
        });
        return { adjusted, unchanged, uncounted, netDelta: q4(netDelta), touched: [...touched] };
      },
      { timeout: 120_000, maxWait: 10_000 },
    );

    // Alerts react to the new stock (best-effort: never undoes the applied count).
    for (const componentId of result.touched) {
      await this.notifications.evaluateComponent(componentId).catch(() => undefined);
    }

    const parts = [
      `${result.adjusted} righe rettificate`,
      `${result.unchanged} senza differenze`,
    ];
    if (result.uncounted) parts.push(`${result.uncounted} non contate lasciate invariate`);
    return {
      code: count.code,
      status: 'APPLIED' as const,
      adjusted: result.adjusted,
      unchanged: result.unchanged,
      uncounted: result.uncounted,
      netDelta: result.netDelta,
      message: `Inventario ${count.code} applicato: ${parts.join(', ')}.`,
    };
  }

  async cancel(id: string) {
    const count = await this.getOrThrow(id);
    this.assertOpen(count);
    // Conditional update: only an OPEN session can be cancelled (race-safe vs apply).
    const { count: changed } = await this.prisma.stockCount.updateMany({
      where: { id, status: 'OPEN' },
      data: { status: 'CANCELLED' },
    });
    if (changed === 0) this.assertOpen(await this.getOrThrow(id));
    return this.findOne(id);
  }
}
