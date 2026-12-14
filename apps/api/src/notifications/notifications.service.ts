import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import {
  evaluateComponentAlerts,
  isOrderLate,
  stockAlertMessage,
  summarizeStock,
  type NotificationKind,
} from '@partengine/core';
import { PrismaService } from '../prisma/prisma.service';

// Component-scoped alert kinds (ORDER_LATE is PurchaseOrder-scoped, handled
// separately). Any of these no longer active for a component is auto-resolved.
const COMPONENT_KINDS: NotificationKind[] = [
  'LOW_STOCK',
  'CRITICAL_STOCK',
  'OUT_OF_STOCK',
  'MISSING_DATASHEET',
  'NO_LOCATION',
];

const BATCH = 200;

type ComponentForAlerts = {
  id: string;
  name: string;
  minQty: unknown;
  datasheetUrl: string | null;
  stockLevels: { quantity: unknown; reserved: unknown; onOrder: unknown }[];
  _count: { attachments: number };
};

const ALERT_SELECT = {
  id: true,
  name: true,
  minQty: true,
  datasheetUrl: true,
  stockLevels: { select: { quantity: true, reserved: true, onOrder: true } },
  _count: { select: { attachments: { where: { kind: 'DATASHEET' as const } } } },
};

/**
 * Alert engine. Evaluation rules live in @partengine/core; this service decides
 * *what to scan* and persists/clears Notification rows.
 *
 * Lifecycle: `resolvedAt` marks that the condition no longer holds; `isRead`
 * only records that someone acknowledged it. De-duplication is on *unresolved*
 * alerts, so acknowledging an alert never makes it reappear while the condition
 * persists, and it is closed automatically once the condition clears.
 *
 * Triggers:
 *  - event-driven: evaluateComponent(id) right after stock movements, reserve/
 *    release, kit builds and PO receiving;
 *  - periodic sweep over ALL components (batched) + late purchase orders.
 */
@Injectable()
export class NotificationsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationsService.name);
  private timer?: NodeJS.Timeout;
  private readonly intervalMin = Number(process.env.ALERT_SCAN_INTERVAL_MIN ?? 15);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (this.intervalMin > 0) {
      this.timer = setInterval(
        () => void this.evaluateAll().catch((e) => this.logger.warn(e.message)),
        this.intervalMin * 60_000,
      );
      this.timer.unref?.();
    }
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  /** Re-evaluate a single component (resolves everything if it was deleted). */
  async evaluateComponent(componentId: string) {
    const component = await this.prisma.component.findFirst({
      where: { id: componentId, deletedAt: null },
      select: ALERT_SELECT,
    });
    if (!component) {
      await this.resolveEntity(componentId);
      return;
    }
    await this.reconcile([component]);
  }

  /** Close every open alert for an entity (e.g. the component was deleted). */
  async resolveEntity(entityId: string) {
    await this.prisma.notification.updateMany({
      where: { entityId, resolvedAt: null },
      data: { resolvedAt: new Date(), isRead: true },
    });
  }

  /** Compute active alerts for a batch of components and sync them in bulk. */
  private async reconcile(components: ComponentForAlerts[]) {
    if (components.length === 0) return;
    const ids = components.map((c) => c.id);
    const open = await this.prisma.notification.findMany({
      where: { entityId: { in: ids }, kind: { in: COMPONENT_KINDS }, resolvedAt: null },
      select: { id: true, entityId: true, kind: true },
    });
    const openKey = new Set(open.map((n) => `${n.entityId}:${n.kind}`));

    const toCreate: { kind: NotificationKind; entity: string; entityId: string; message: string }[] = [];
    const activeKey = new Set<string>();
    for (const c of components) {
      const { available } = summarizeStock(
        c.stockLevels.map((l) => ({
          quantity: Number(l.quantity),
          reserved: Number(l.reserved),
          onOrder: Number(l.onOrder),
        })),
      );
      const minQty = Number(c.minQty);
      const active = evaluateComponentAlerts({
        available,
        minQty,
        hasDatasheet: c._count.attachments > 0 || !!c.datasheetUrl,
        // Placed = has a StockLevel row somewhere; otherwise a ghost part.
        hasLocation: c.stockLevels.length > 0,
      });
      for (const kind of active) {
        const key = `${c.id}:${kind}`;
        activeKey.add(key);
        if (!openKey.has(key)) {
          toCreate.push({
            kind,
            entity: 'Component',
            entityId: c.id,
            message: stockAlertMessage(kind, c.name, available, minQty),
          });
        }
      }
    }

    const stale = open.filter((n) => !activeKey.has(`${n.entityId}:${n.kind}`)).map((n) => n.id);
    if (toCreate.length) await this.prisma.notification.createMany({ data: toCreate });
    if (stale.length) {
      await this.prisma.notification.updateMany({
        where: { id: { in: stale } },
        data: { resolvedAt: new Date(), isRead: true },
      });
    }
  }

  /** Flag open purchase orders past their expected date; close the others. */
  async evaluateLateOrders() {
    const now = new Date();
    const open = await this.prisma.purchaseOrder.findMany({
      where: { status: { in: ['ORDERED', 'PARTIAL'] }, expectedAt: { not: null } },
      include: { supplier: true },
    });
    const late = open.filter((po) => isOrderLate(po.status, po.expectedAt, now));
    const lateIds = new Set(late.map((po) => po.id));

    const existing = await this.prisma.notification.findMany({
      where: { kind: 'ORDER_LATE', resolvedAt: null },
      select: { id: true, entityId: true },
    });
    const existingIds = new Set(existing.map((n) => n.entityId));

    const toCreate = late
      .filter((po) => !existingIds.has(po.id))
      .map((po) => ({
        kind: 'ORDER_LATE' as const,
        entity: 'PurchaseOrder',
        entityId: po.id,
        message: `Ordine ${po.code} (${po.supplier.name}) in ritardo.`,
      }));
    if (toCreate.length) await this.prisma.notification.createMany({ data: toCreate });

    // Received, cancelled or rescheduled orders → alert no longer applies.
    const stale = existing.filter((n) => !lateIds.has(n.entityId)).map((n) => n.id);
    if (stale.length) {
      await this.prisma.notification.updateMany({
        where: { id: { in: stale } },
        data: { resolvedAt: new Date(), isRead: true },
      });
    }
  }

  /** Periodic sweep over every live component, in batches, plus late orders. */
  async evaluateAll() {
    let cursor: string | undefined;
    for (;;) {
      const batch = await this.prisma.component.findMany({
        where: { deletedAt: null },
        orderBy: { id: 'asc' },
        take: BATCH,
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        select: ALERT_SELECT,
      });
      if (batch.length === 0) break;
      await this.reconcile(batch);
      cursor = batch[batch.length - 1].id;
      if (batch.length < BATCH) break;
    }

    // Close leftovers of components deleted since they were raised.
    const orphaned = await this.prisma.notification.findMany({
      where: { entity: 'Component', resolvedAt: null },
      select: { entityId: true },
      distinct: ['entityId'],
    });
    if (orphaned.length) {
      const live = await this.prisma.component.findMany({
        where: { id: { in: orphaned.map((o) => o.entityId) }, deletedAt: null },
        select: { id: true },
      });
      const liveIds = new Set(live.map((c) => c.id));
      const dead = orphaned.map((o) => o.entityId).filter((id) => !liveIds.has(id));
      if (dead.length) {
        await this.prisma.notification.updateMany({
          where: { entityId: { in: dead }, resolvedAt: null },
          data: { resolvedAt: new Date(), isRead: true },
        });
      }
    }

    await this.evaluateLateOrders();
  }

  /** Active (unresolved) alerts by default; resolved ones only on request. */
  list(params: { unreadOnly?: boolean; kind?: NotificationKind; includeResolved?: boolean } = {}) {
    return this.prisma.notification.findMany({
      where: {
        ...(params.includeResolved ? {} : { resolvedAt: null }),
        ...(params.unreadOnly ? { isRead: false } : {}),
        ...(params.kind ? { kind: params.kind } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }

  markRead(id: string) {
    return this.prisma.notification.update({ where: { id }, data: { isRead: true } });
  }

  async markAllRead() {
    await this.prisma.notification.updateMany({
      where: { isRead: false, resolvedAt: null },
      data: { isRead: true },
    });
    return { success: true };
  }
}
