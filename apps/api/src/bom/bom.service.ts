import { Injectable, NotFoundException } from '@nestjs/common';
import { bomOverallStatus, lineStatus, parseBomCsv } from '@partengine/core';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateBomDto, ImportCsvDto } from './bom.dto';

@Injectable()
export class BomService {
  constructor(private readonly prisma: PrismaService) {}

  create(dto: CreateBomDto) {
    return this.prisma.bom.create({
      data: {
        code: dto.code,
        name: dto.name,
        version: dto.version ?? '1.0',
        notes: dto.notes,
        lines: {
          create: (dto.lines ?? []).map((l) => ({
            componentId: l.componentId,
            rawMpn: l.rawMpn,
            reference: l.reference,
            quantity: l.quantity,
          })),
        },
      },
      include: { lines: true },
    });
  }

  findAll() {
    return this.prisma.bom.findMany({
      orderBy: [{ code: 'asc' }, { version: 'asc' }],
      include: { _count: { select: { lines: true } } },
    });
  }

  /**
   * BOM with per-line availability computed from current stock. When the same
   * component appears on several lines, its availability is allocated across
   * them in order (not counted once per line), so the BOM can't show AVAILABLE
   * for a total requirement the stock can't cover. Deleted components count as
   * missing.
   */
  async findOne(id: string) {
    const bom = await this.prisma.bom.findUnique({
      where: { id },
      include: {
        lines: { include: { component: { select: { internalCode: true, name: true, deletedAt: true } } } },
      },
    });
    if (!bom) throw new NotFoundException('BOM not found');

    const liveIds = bom.lines
      .filter((l) => l.componentId && l.component && !l.component.deletedAt)
      .map((l) => l.componentId as string);
    const remaining = await this.availableByComponent(liveIds);

    const lines = bom.lines.map((l) => {
      const required = Number(l.quantity);
      const live = !!l.componentId && !!l.component && !l.component.deletedAt;
      if (!live) {
        return { ...l, required, available: 0, matched: false, status: 'MISSING' as const };
      }
      const pool = remaining.get(l.componentId!) ?? 0;
      remaining.set(l.componentId!, Math.max(pool - required, 0));
      return { ...l, required, available: pool, matched: true, status: lineStatus(required, pool) };
    });

    return { ...bom, lines, status: bomOverallStatus(lines.map((l) => l.status)) };
  }

  async importCsv(id: string, dto: ImportCsvDto) {
    const bom = await this.prisma.bom.findUnique({ where: { id } });
    if (!bom) throw new NotFoundException('BOM not found');

    const parsed = parseBomCsv(dto.csv);
    // Match each parsed line to a live component by MPN or internal code — in a
    // single query for the whole file.
    const keys = [...new Set(parsed.map((p) => p.mpn).filter((x): x is string => !!x))];
    const found = keys.length
      ? await this.prisma.component.findMany({
          where: { deletedAt: null, OR: [{ mpn: { in: keys } }, { internalCode: { in: keys } }] },
          select: { id: true, mpn: true, internalCode: true },
        })
      : [];
    const byKey = new Map<string, string>();
    for (const c of found) byKey.set(c.internalCode, c.id);
    for (const c of found) if (c.mpn && !byKey.has(c.mpn)) byKey.set(c.mpn, c.id);
    const lines = parsed.map((p) => ({
      bomId: id,
      componentId: p.mpn ? byKey.get(p.mpn) : undefined,
      rawMpn: p.mpn,
      reference: p.reference,
      quantity: p.quantity,
    }));

    await this.prisma.$transaction(async (tx) => {
      if (dto.replace !== false) await tx.bomLine.deleteMany({ where: { bomId: id } });
      if (lines.length) await tx.bomLine.createMany({ data: lines });
    });

    const matched = lines.filter((l) => l.componentId).length;
    return { imported: lines.length, matched, unmatched: lines.length - matched };
  }

  /** Add a single component line by hand (component picked from the warehouse). */
  async addLine(id: string, input: { componentId: string; reference?: string; quantity: number }) {
    const bom = await this.prisma.bom.findUnique({ where: { id } });
    if (!bom) throw new NotFoundException('BOM not found');
    const component = await this.prisma.component.findFirst({
      where: { id: input.componentId, deletedAt: null },
      select: { id: true, mpn: true },
    });
    if (!component) throw new NotFoundException('Componente non trovato');
    return this.prisma.bomLine.create({
      data: {
        bomId: id,
        componentId: component.id,
        rawMpn: component.mpn,
        reference: input.reference,
        quantity: input.quantity,
      },
    });
  }

  /** Remove a single line from a BOM. */
  async removeLine(id: string, lineId: string) {
    const line = await this.prisma.bomLine.findFirst({ where: { id: lineId, bomId: id } });
    if (!line) throw new NotFoundException('Riga non trovata');
    await this.prisma.bomLine.delete({ where: { id: lineId } });
    return { deleted: true };
  }

  /** Create a new version of a BOM, copying its lines. */
  async createVersion(id: string, version: string) {
    const src = await this.prisma.bom.findUnique({ where: { id }, include: { lines: true } });
    if (!src) throw new NotFoundException('BOM not found');
    return this.prisma.bom.create({
      data: {
        code: src.code,
        name: src.name,
        version,
        notes: src.notes,
        lines: {
          create: src.lines.map((l) => ({
            componentId: l.componentId,
            rawMpn: l.rawMpn,
            reference: l.reference,
            quantity: l.quantity,
          })),
        },
      },
      include: { lines: true },
    });
  }

  /** Total available (quantity − reserved) per component across all locations. */
  private async availableByComponent(componentIds: string[]): Promise<Map<string, number>> {
    const map = new Map<string, number>();
    if (componentIds.length === 0) return map;
    const levels = await this.prisma.stockLevel.findMany({
      where: { componentId: { in: componentIds } },
      select: { componentId: true, quantity: true, reserved: true },
    });
    for (const l of levels) {
      const avail = Number(l.quantity) - Number(l.reserved);
      map.set(l.componentId, (map.get(l.componentId) ?? 0) + avail);
    }
    return map;
  }
}
