import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  assertMovementInput,
  InventoryError,
  stockHealth,
  summarizeStock,
  type MovementType,
} from '@partengine/core';
import { Prisma } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateMovementDto, ReservationDto } from './inventory.dto';
import { assertActiveComponent, decrementAvailableOrThrow } from './stock-ops';

@Injectable()
export class InventoryService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * Record a stock movement and update affected StockLevels atomically, then
   * re-evaluate the component's alerts so they react immediately.
   */
  async createMovement(dto: CreateMovementDto, userId?: string) {
    const movement = await this.prisma.$transaction((tx) => this.applyMovement(tx, dto, userId));
    await this.reevaluate(dto.componentId);
    return movement;
  }

  /**
   * Apply a movement inside a caller-provided transaction (lets other flows —
   * e.g. purchase-order receiving — compose it with their own writes so the
   * whole operation commits or rolls back as one).
   *
   * Withdrawals use a guarded decrement on *available* stock (quantity minus
   * reserved), so reserved parts can't be taken and concurrent withdrawals can
   * never oversell. The StockMovement row is the immutable ledger.
   */
  async applyMovement(tx: Prisma.TransactionClient, dto: CreateMovementDto, userId?: string) {
    try {
      assertMovementInput({
        type: dto.type,
        quantity: dto.quantity,
        fromLocationId: dto.fromLocationId,
        toLocationId: dto.toLocationId,
        reason: dto.reason,
      });
    } catch (err) {
      if (err instanceof InventoryError) throw new BadRequestException(err.message);
      throw err;
    }
    await assertActiveComponent(tx, dto.componentId);

    const qty = dto.quantity;
    switch (dto.type as MovementType) {
      case 'INBOUND':
        await this.increment(tx, dto.componentId, dto.toLocationId!, qty);
        break;
      case 'OUTBOUND':
        await decrementAvailableOrThrow(tx, dto.componentId, dto.fromLocationId!, qty);
        break;
      case 'TRANSFER':
        await decrementAvailableOrThrow(tx, dto.componentId, dto.fromLocationId!, qty);
        await this.increment(tx, dto.componentId, dto.toLocationId!, qty);
        break;
      case 'ADJUSTMENT': {
        const locationId = (dto.fromLocationId ?? dto.toLocationId)!;
        if (qty >= 0) await this.increment(tx, dto.componentId, locationId, qty);
        else await decrementAvailableOrThrow(tx, dto.componentId, locationId, -qty);
        break;
      }
    }

    return tx.stockMovement.create({
      data: {
        type: dto.type,
        componentId: dto.componentId,
        fromLocationId: dto.fromLocationId,
        toLocationId: dto.toLocationId,
        quantity: qty,
        unitPrice: dto.unitPrice,
        reference: dto.reference,
        reason: dto.reason,
        userId,
      },
    });
  }

  /** Best-effort alert refresh (never fails the stock operation itself). */
  private async reevaluate(componentId: string) {
    await this.notifications.evaluateComponent(componentId).catch(() => undefined);
  }

  private async increment(
    tx: Prisma.TransactionClient,
    componentId: string,
    locationId: string,
    qty: number,
  ) {
    await tx.stockLevel.upsert({
      where: { componentId_locationId: { componentId, locationId } },
      create: { componentId, locationId, quantity: qty },
      update: { quantity: { increment: qty } },
    });
  }

  /** Soft hold: reserved may never exceed physically present quantity. */
  async reserve(dto: ReservationDto) {
    await assertActiveComponent(this.prisma, dto.componentId);
    const affected = await this.prisma.$executeRaw`
      UPDATE "StockLevel" SET reserved = reserved + ${dto.quantity}
      WHERE "componentId" = ${dto.componentId}
        AND "locationId" = ${dto.locationId}
        AND quantity - reserved >= ${dto.quantity}`;
    if (affected === 0) throw new ConflictException('Disponibilità insufficiente da prenotare');
    await this.reevaluate(dto.componentId);
    return { reserved: true };
  }

  async release(dto: ReservationDto) {
    const affected = await this.prisma.$executeRaw`
      UPDATE "StockLevel" SET reserved = reserved - ${dto.quantity}
      WHERE "componentId" = ${dto.componentId}
        AND "locationId" = ${dto.locationId}
        AND reserved >= ${dto.quantity}`;
    if (affected === 0) throw new ConflictException('Non puoi rilasciare più di quanto prenotato');
    await this.reevaluate(dto.componentId);
    return { released: true };
  }

  /** Component-level rollup across all locations, with health classification. */
  async componentStock(componentId: string) {
    const component = await this.prisma.component.findFirst({
      where: { id: componentId, deletedAt: null },
      include: { stockLevels: { include: { location: true } } },
    });
    if (!component) throw new NotFoundException('Component not found');

    const levels = component.stockLevels.map((l) => ({
      quantity: Number(l.quantity),
      reserved: Number(l.reserved),
      onOrder: Number(l.onOrder),
    }));
    const summary = summarizeStock(levels);
    return {
      componentId,
      ...summary,
      minQty: Number(component.minQty),
      health: stockHealth(summary.available, Number(component.minQty)),
      byLocation: component.stockLevels.map((l) => ({
        locationId: l.locationId,
        locationCode: l.location.code,
        quantity: Number(l.quantity),
        reserved: Number(l.reserved),
        available: Number(l.quantity) - Number(l.reserved),
      })),
    };
  }

  async movementHistory(componentId: string, limit = 100) {
    const rows = await this.prisma.stockMovement.findMany({
      where: { componentId },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
    });
    return this.withLocationCodes(rows);
  }

  /** Add from/to location codes to ledger rows (one extra query, no N+1). */
  private async withLocationCodes<T extends { fromLocationId: string | null; toLocationId: string | null }>(rows: T[]) {
    const ids = [...new Set(rows.flatMap((r) => [r.fromLocationId, r.toLocationId]).filter((x): x is string => !!x))];
    const locs = ids.length
      ? await this.prisma.location.findMany({ where: { id: { in: ids } }, select: { id: true, code: true } })
      : [];
    const code = new Map(locs.map((l) => [l.id, l.code]));
    return rows.map((r) => ({
      ...r,
      fromLocationCode: r.fromLocationId ? code.get(r.fromLocationId) ?? null : null,
      toLocationCode: r.toLocationId ? code.get(r.toLocationId) ?? null : null,
    }));
  }

  /** Warehouses with their (flat) locations — for the operations UI selectors. */
  listWarehouses() {
    return this.prisma.warehouse.findMany({
      orderBy: { name: 'asc' },
      include: {
        locations: { orderBy: { code: 'asc' } },
        _count: { select: { locations: true } },
      },
    });
  }

  createWarehouse(dto: { code: string; name: string; address?: string }) {
    return this.prisma.warehouse.create({ data: dto });
  }

  updateWarehouse(id: string, dto: { code?: string; name?: string; address?: string }) {
    return this.prisma.warehouse.update({ where: { id }, data: dto });
  }

  /** Delete a warehouse only when it has no locations (prevents orphaning stock). */
  async deleteWarehouse(id: string) {
    const locations = await this.prisma.location.count({ where: { warehouseId: id } });
    if (locations > 0) {
      throw new ConflictException('Rimuovi prima tutte le ubicazioni di questo magazzino');
    }
    await this.prisma.warehouse.delete({ where: { id } });
    return { deleted: true };
  }

  /** Global recent movement history across all components. */
  async recentMovements(limit = 100) {
    const rows = await this.prisma.stockMovement.findMany({
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
      include: { component: { select: { internalCode: true, name: true } } },
    });
    return this.withLocationCodes(rows);
  }
}
