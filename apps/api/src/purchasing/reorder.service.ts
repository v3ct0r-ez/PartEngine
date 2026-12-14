import { BadRequestException, Injectable } from '@nestjs/common';
import { pickSupplierOffer, suggestReorder } from '@partengine/core';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateReorderDraftsDto } from './purchasing.dto';

export interface ReorderSuggestionRow {
  componentId: string;
  internalCode: string;
  name: string;
  available: number;
  onOrder: number;
  inDraft: number;
  minQty: number;
  target: number;
  quantity: number;
  supplier: { id: string; name: string } | null;
  unitPrice: number | null;
  currency: string | null;
  moq: number | null;
  supplierSku: string | null;
  /** Every supplier offering this part (to switch supplier in the UI). */
  offers: { supplierId: string; supplierName: string; unitPrice: number | null; moq: number | null; isPreferred: boolean }[];
}

/**
 * "Riordino sotto scorta": which monitored parts need reordering and how many,
 * with the supplier to buy from; turns a selection into DRAFT purchase orders,
 * one per supplier. Rules live in @partengine/core (suggestReorder).
 */
@Injectable()
export class ReorderService {
  constructor(private readonly prisma: PrismaService) {}

  async suggestions(): Promise<ReorderSuggestionRow[]> {
    const components = await this.prisma.component.findMany({
      where: { deletedAt: null, minQty: { gt: 0 } },
      select: {
        id: true,
        internalCode: true,
        name: true,
        minQty: true,
        idealQty: true,
        maxQty: true,
        currency: true,
        stockLevels: { select: { quantity: true, reserved: true, onOrder: true } },
        supplierParts: {
          select: {
            supplierId: true,
            supplierSku: true,
            unitPrice: true,
            currency: true,
            moq: true,
            isPreferred: true,
            supplier: { select: { name: true } },
          },
        },
      },
      orderBy: { internalCode: 'asc' },
    });
    if (components.length === 0) return [];

    // Quantities already in DRAFT orders aren't booked as onOrder yet: count
    // them, or every visit to this page would suggest the same parts again.
    const drafts = await this.prisma.purchaseOrderLine.groupBy({
      by: ['componentId'],
      where: { order: { status: 'DRAFT' }, componentId: { in: components.map((c) => c.id) } },
      _sum: { quantity: true },
    });
    const inDraftBy = new Map(drafts.map((d) => [d.componentId, Number(d._sum.quantity ?? 0)]));

    const rows: ReorderSuggestionRow[] = [];
    for (const c of components) {
      const available = c.stockLevels.reduce((s, l) => s + Number(l.quantity) - Number(l.reserved), 0);
      const onOrder = c.stockLevels.reduce((s, l) => s + Number(l.onOrder), 0);
      const offers = c.supplierParts.map((p) => ({
        supplierId: p.supplierId,
        supplierName: p.supplier.name,
        supplierSku: p.supplierSku,
        unitPrice: p.unitPrice != null ? Number(p.unitPrice) : null,
        currency: p.currency,
        moq: p.moq,
        isPreferred: p.isPreferred,
      }));
      const offer = pickSupplierOffer(offers);
      const s = suggestReorder({
        available,
        onOrder,
        inDraft: inDraftBy.get(c.id) ?? 0,
        minQty: Number(c.minQty),
        idealQty: c.idealQty != null ? Number(c.idealQty) : null,
        maxQty: c.maxQty != null ? Number(c.maxQty) : null,
        moq: offer?.moq ?? null,
      });
      if (!s.needed) continue;
      rows.push({
        componentId: c.id,
        internalCode: c.internalCode,
        name: c.name,
        available,
        onOrder,
        inDraft: inDraftBy.get(c.id) ?? 0,
        minQty: Number(c.minQty),
        target: s.target,
        quantity: s.quantity,
        supplier: offer ? { id: offer.supplierId, name: offer.supplierName } : null,
        unitPrice: offer?.unitPrice ?? null,
        currency: offer?.currency ?? c.currency ?? null,
        moq: offer?.moq ?? null,
        supplierSku: offer?.supplierSku ?? null,
        offers: offers.map(({ supplierId, supplierName, unitPrice, moq, isPreferred }) => ({
          supplierId,
          supplierName,
          unitPrice,
          moq,
          isPreferred,
        })),
      });
    }
    return rows;
  }

  /** Create one DRAFT purchase order per supplier from the selected lines. */
  async createDrafts(dto: CreateReorderDraftsDto) {
    if (dto.lines.length === 0) throw new BadRequestException('Nessuna riga selezionata');
    const componentIds = [...new Set(dto.lines.map((l) => l.componentId))];
    const live = await this.prisma.component.count({ where: { id: { in: componentIds }, deletedAt: null } });
    if (live !== componentIds.length) throw new BadRequestException('Uno o più componenti non esistono o sono eliminati');
    const supplierIds = [...new Set(dto.lines.map((l) => l.supplierId))];
    const suppliers = await this.prisma.supplier.findMany({ where: { id: { in: supplierIds } }, select: { id: true } });
    if (suppliers.length !== supplierIds.length) throw new BadRequestException('Fornitore non trovato');

    const bySupplier = new Map<string, typeof dto.lines>();
    for (const l of dto.lines) bySupplier.set(l.supplierId, [...(bySupplier.get(l.supplierId) ?? []), l]);

    // Two batches created at the same moment can pick the same next code: the
    // unique index rejects one, which then retries with a fresh sequence.
    for (let attempt = 0; ; attempt++) {
      try {
        return await this.createDraftsOnce(bySupplier);
      } catch (e) {
        if (attempt < 3 && (e as { code?: string }).code === 'P2002') continue;
        throw e;
      }
    }
  }

  private createDraftsOnce(bySupplier: Map<string, CreateReorderDraftsDto['lines']>) {
    return this.prisma.$transaction(async (tx) => {
      const day = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      const prefix = `RIO-${day}-`;
      const existing = await tx.purchaseOrder.findMany({
        where: { code: { startsWith: prefix } },
        select: { code: true },
      });
      let seq = existing.reduce((m, o) => Math.max(m, Number(o.code.slice(prefix.length)) || 0), 0);

      const created = [];
      for (const [supplierId, lines] of bySupplier) {
        seq += 1;
        created.push(
          await tx.purchaseOrder.create({
            data: {
              code: `${prefix}${String(seq).padStart(3, '0')}`,
              supplierId,
              status: 'DRAFT',
              lines: {
                create: lines.map((l) => ({ componentId: l.componentId, quantity: l.quantity, unitPrice: l.unitPrice })),
              },
            },
            include: { supplier: { select: { name: true } }, _count: { select: { lines: true } } },
          }),
        );
      }
      return created;
    });
  }
}
