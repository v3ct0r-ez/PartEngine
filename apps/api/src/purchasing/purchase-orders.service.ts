import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { InventoryService } from '../inventory/inventory.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type {
  CreatePurchaseOrderDto,
  ReceiveOrderDto,
  SubmitOrderDto,
} from './purchasing.dto';

@Injectable()
export class PurchaseOrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly inventory: InventoryService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreatePurchaseOrderDto) {
    if (dto.lines.length === 0) throw new BadRequestException("L'ordine non ha righe");
    const ids = [...new Set(dto.lines.map((l) => l.componentId))];
    const active = await this.prisma.component.count({ where: { id: { in: ids }, deletedAt: null } });
    if (active !== ids.length) throw new BadRequestException("Uno o più componenti non esistono o sono eliminati");

    return this.prisma.purchaseOrder.create({
      data: {
        code: dto.code,
        supplierId: dto.supplierId,
        expectedAt: dto.expectedAt ? new Date(dto.expectedAt) : undefined,
        status: 'DRAFT',
        lines: {
          create: dto.lines.map((l) => ({
            componentId: l.componentId,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
          })),
        },
      },
      include: { lines: true },
    });
  }

  findAll() {
    return this.prisma.purchaseOrder.findMany({
      orderBy: { createdAt: 'desc' },
      take: 500,
      include: { supplier: { select: { name: true } }, _count: { select: { lines: true } } },
    });
  }

  async findOne(id: string) {
    const po = await this.prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        supplier: true,
        lines: { include: { component: { select: { id: true, internalCode: true, name: true } } } },
      },
    });
    return po ?? null;
  }

  /** Mark a draft as ordered and record the expected incoming stock (onOrder). */
  async submit(id: string, dto: SubmitOrderDto) {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) throw new NotFoundException('Ordine non trovato');
    if (po.status !== 'DRAFT') throw new BadRequestException('Solo gli ordini in bozza possono essere inviati');

    await this.prisma.$transaction(async (tx) => {
      // Status guard inside the transaction: a double submit books onOrder once.
      const moved = await tx.purchaseOrder.updateMany({
        where: { id, status: 'DRAFT' },
        data: { status: 'ORDERED', orderedAt: new Date(), receivingLocationId: dto.receivingLocationId },
      });
      if (moved.count === 0) throw new BadRequestException("L'ordine è già stato inviato");
      for (const line of po.lines) {
        await tx.stockLevel.upsert({
          where: {
            componentId_locationId: { componentId: line.componentId, locationId: dto.receivingLocationId },
          },
          create: { componentId: line.componentId, locationId: dto.receivingLocationId, onOrder: line.quantity },
          update: { onOrder: { increment: line.quantity } },
        });
      }
    });

    return this.findOne(id);
  }

  /**
   * Receive (fully or partially) into a location — atomically. Every received
   * line is booked in ONE transaction: line counter (guarded so it can never
   * exceed the ordered quantity, even with a double click or the same line twice
   * in one request), INBOUND movement, onOrder release, pricing and order status.
   * If anything fails nothing is booked, so a retry is always safe.
   */
  async receive(id: string, dto: ReceiveOrderDto, userId?: string) {
    if (dto.lines.length === 0) throw new BadRequestException('Nessuna riga da ricevere');
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) throw new NotFoundException('Ordine non trovato');
    if (po.status === 'DRAFT') throw new BadRequestException("Invia l'ordine prima di ricevere la merce");
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') {
      throw new BadRequestException(po.status === 'RECEIVED' ? 'Ordine già ricevuto' : 'Ordine annullato');
    }
    // onOrder was booked at the submit location; release it there even if the
    // goods are put away somewhere else.
    const onOrderLocation = po.receivingLocationId ?? dto.locationId;
    const affected = new Set<string>();

    await this.prisma.$transaction(async (tx) => {
      for (const recv of dto.lines) {
        const line = po.lines.find((l) => l.id === recv.lineId);
        if (!line) throw new BadRequestException(`Riga sconosciuta ${recv.lineId}`);

        // Guarded increment: only applies while received + qty <= ordered.
        const ok = await tx.$executeRaw`
          UPDATE "PurchaseOrderLine" SET received = received + ${recv.quantity}
          WHERE id = ${line.id} AND "orderId" = ${id} AND received + ${recv.quantity} <= quantity`;
        if (ok === 0) {
          const fresh = await tx.purchaseOrderLine.findUnique({ where: { id: line.id } });
          const outstanding = fresh ? Number(fresh.quantity) - Number(fresh.received) : 0;
          throw new BadRequestException(
            `Quantità non valida per la riga (da ricevere: ${outstanding}, indicata: ${recv.quantity})`,
          );
        }

        await this.inventory.applyMovement(
          tx,
          {
            type: 'INBOUND',
            componentId: line.componentId,
            quantity: recv.quantity,
            toLocationId: dto.locationId,
            unitPrice: line.unitPrice ? Number(line.unitPrice) : undefined,
            reference: po.code,
          },
          userId,
        );

        await tx.$executeRaw`
          UPDATE "StockLevel" SET "onOrder" = GREATEST("onOrder" - ${recv.quantity}, 0)
          WHERE "componentId" = ${line.componentId} AND "locationId" = ${onOrderLocation}`;

        if (line.unitPrice) await this.updatePricing(tx, line.componentId, Number(line.unitPrice), recv.quantity);
        affected.add(line.componentId);
      }
      await this.recomputeStatus(tx, id);
    });

    for (const componentId of affected) {
      await this.notifications.evaluateComponent(componentId).catch(() => undefined);
    }
    await this.notifications.evaluateLateOrders().catch(() => undefined);
    return this.findOne(id);
  }

  /**
   * Cancel an order. For a submitted order, the still-outstanding quantities are
   * released from onOrder (what was already received stays in stock).
   */
  async cancel(id: string) {
    const po = await this.prisma.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) throw new NotFoundException('Ordine non trovato');
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') {
      throw new BadRequestException(po.status === 'RECEIVED' ? 'Ordine già ricevuto' : 'Ordine già annullato');
    }

    await this.prisma.$transaction(async (tx) => {
      const moved = await tx.purchaseOrder.updateMany({
        where: { id, status: { in: ['DRAFT', 'ORDERED', 'PARTIAL'] } },
        data: { status: 'CANCELLED' },
      });
      if (moved.count === 0) throw new BadRequestException("L'ordine non può essere annullato");
      if (po.status !== 'DRAFT' && po.receivingLocationId) {
        for (const line of po.lines) {
          const outstanding = Math.max(Number(line.quantity) - Number(line.received), 0);
          if (outstanding === 0) continue;
          await tx.$executeRaw`
            UPDATE "StockLevel" SET "onOrder" = GREATEST("onOrder" - ${outstanding}, 0)
            WHERE "componentId" = ${line.componentId} AND "locationId" = ${po.receivingLocationId}`;
        }
      }
    });

    await this.notifications.evaluateLateOrders().catch(() => undefined);
    return this.findOne(id);
  }

  /** lastPrice = received price; avgPrice = quantity-weighted moving average. */
  private async updatePricing(tx: Prisma.TransactionClient, componentId: string, price: number, qty: number) {
    const component = await tx.component.findUnique({
      where: { id: componentId },
      include: { stockLevels: true },
    });
    if (!component) return;
    // stockLevels already include this receipt (same transaction).
    const onHand = component.stockLevels.reduce((s, l) => s + Number(l.quantity), 0);
    const prevQty = Math.max(onHand - qty, 0);
    const prevAvg = component.avgPrice ? Number(component.avgPrice) : price;
    const newAvg = prevQty + qty > 0 ? (prevAvg * prevQty + price * qty) / (prevQty + qty) : price;
    await tx.component.update({
      where: { id: componentId },
      data: { lastPrice: price, avgPrice: newAvg },
    });
  }

  private async recomputeStatus(tx: Prisma.TransactionClient, id: string) {
    const po = await tx.purchaseOrder.findUnique({ where: { id }, include: { lines: true } });
    if (!po) return;
    const fully = po.lines.every((l) => Number(l.received) >= Number(l.quantity));
    const any = po.lines.some((l) => Number(l.received) > 0);
    const status = fully ? 'RECEIVED' : any ? 'PARTIAL' : po.status;
    await tx.purchaseOrder.update({
      where: { id },
      data: { status, receivedAt: fully ? new Date() : po.receivedAt },
    });
  }
}
