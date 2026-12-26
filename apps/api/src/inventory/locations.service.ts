import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import type { CreateLocationDto, CreateSlotsDto, UpdateLocationDto } from './inventory.dto';

export interface LocationNode {
  id: string;
  code: string;
  kind: string;
  barcode: string | null;
  children: LocationNode[];
}

/** A location and the parts stored in it (and in its slots, for a main one). */
export interface LocationContents {
  id: string;
  code: string;
  kind: string;
  isSlot: boolean;
  warehouse: { id: string; code: string; name: string };
  items: {
    componentId: string;
    internalCode: string;
    name: string;
    mpn: string | null;
    category: string;
    locationCode: string;
    quantity: number;
    reserved: number;
  }[];
}

@Injectable()
export class LocationsService {
  constructor(private readonly prisma: PrismaService) {}

  // Coding convention:
  //   • Main location  →  "A-01"      (one+ letters, dash, two digits)
  //   • Slot inside it →  "A-01-1"    (parent code + "-" + slot number)
  static readonly MAIN_CODE = /^[A-Z]+-\d{2}$/;

  async create(dto: CreateLocationDto) {
    if (dto.parentId) {
      // The code of a slot is derived as `${parentCode}-${slot}`, so the last
      // number is the slot index.
      const parent = await this.slotParent(dto.parentId, dto.warehouseId);
      const slot = dto.slot ?? (await this.nextSlot(parent.id));
      return this.prisma.location.create({
        data: {
          warehouseId: dto.warehouseId,
          parentId: parent.id,
          kind: dto.kind,
          code: `${parent.code}-${slot}`,
          barcode: dto.barcode,
        },
      });
    }

    // Main location: enforce the "A-01" format.
    const code = this.normalizeMainCode(dto.code);
    return this.prisma.location.create({
      data: { warehouseId: dto.warehouseId, kind: dto.kind, code, barcode: dto.barcode },
    });
  }

  /** Several slots with consecutive numbers: all of them are created, or none. */
  async createSlots(dto: CreateSlotsDto) {
    const parent = await this.slotParent(dto.parentId, dto.warehouseId);
    const first = dto.slot ?? (await this.nextSlot(parent.id));
    const codes = Array.from({ length: dto.count }, (_, i) => `${parent.code}-${first + i}`);
    const taken = await this.prisma.location.findMany({
      where: { warehouseId: parent.warehouseId, code: { in: codes } },
      select: { code: true },
    });
    if (taken.length > 0) {
      const used = new Set(taken.map((l) => l.code));
      const list = codes.filter((c) => used.has(c)).join(', ');
      throw new ConflictException(`Nessuno slot creato: ${list} ${taken.length === 1 ? 'esiste' : 'esistono'} già`);
    }
    const created = await this.prisma.location.createManyAndReturn({
      data: codes.map((code) => ({ warehouseId: parent.warehouseId, parentId: parent.id, kind: 'box', code })),
    });
    return created.sort((a, b) => codes.indexOf(a.code) - codes.indexOf(b.code));
  }

  /** Slots hang off a *main* location of the same warehouse. */
  private async slotParent(parentId: string, warehouseId: string) {
    const parent = await this.prisma.location.findUnique({ where: { id: parentId } });
    if (!parent || parent.warehouseId !== warehouseId) {
      throw new BadRequestException("L'ubicazione padre deve appartenere allo stesso magazzino");
    }
    if (parent.parentId) {
      throw new BadRequestException('Gli slot si creano solo dentro un’ubicazione principale (es. A-01)');
    }
    return parent;
  }

  private normalizeMainCode(raw?: string): string {
    const code = (raw ?? '').trim().toUpperCase();
    if (!LocationsService.MAIN_CODE.test(code)) {
      throw new BadRequestException(
        'Ubicazione principale: usa il formato Lettera-NN (una lettera e due cifre), es. A-01',
      );
    }
    return code;
  }

  /** Next free slot number inside a main location (max trailing number + 1). */
  private async nextSlot(parentId: string): Promise<number> {
    const children = await this.prisma.location.findMany({
      where: { parentId },
      select: { code: true },
    });
    let max = 0;
    for (const c of children) {
      const m = c.code.match(/-(\d+)$/);
      if (m) max = Math.max(max, Number(m[1]));
    }
    return max + 1;
  }

  async update(id: string, dto: UpdateLocationDto) {
    const loc = await this.prisma.location.findUnique({ where: { id } });
    if (!loc) throw new NotFoundException('Ubicazione non trovata');

    // Slots can't be renamed freely — their code is derived from the parent.
    if (loc.parentId) {
      return this.prisma.location.update({
        where: { id },
        data: { kind: dto.kind, barcode: dto.barcode },
      });
    }

    // Main location: validate the new code and cascade-rename its slots
    // (A-01-* → NEW-*) so the convention stays consistent.
    if (dto.code !== undefined && dto.code.trim().toUpperCase() !== loc.code) {
      const newCode = this.normalizeMainCode(dto.code);
      return this.prisma.$transaction(async (tx) => {
        const slots = await tx.location.findMany({ where: { parentId: id }, select: { id: true, code: true } });
        for (const s of slots) {
          const suffix = s.code.slice(loc.code.length); // keeps the "-1" part
          await tx.location.update({ where: { id: s.id }, data: { code: `${newCode}${suffix}` } });
        }
        return tx.location.update({ where: { id }, data: { code: newCode, kind: dto.kind, barcode: dto.barcode } });
      });
    }

    return this.prisma.location.update({
      where: { id },
      data: { kind: dto.kind, barcode: dto.barcode },
    });
  }

  /** Delete a location only when it has no children and no stock on it. */
  async remove(id: string) {
    const loc = await this.prisma.location.findUnique({
      where: { id },
      include: {
        _count: { select: { children: true } },
        stockLevels: { select: { quantity: true, reserved: true } },
      },
    });
    if (!loc) throw new NotFoundException('Ubicazione non trovata');
    if (loc._count.children > 0) {
      throw new ConflictException('Rimuovi prima le sotto-ubicazioni');
    }
    const hasStock = loc.stockLevels.some((s) => Number(s.quantity) !== 0 || Number(s.reserved) !== 0);
    if (hasStock) {
      throw new ConflictException('Ubicazione non vuota: sposta o azzera la giacenza prima di eliminarla');
    }
    await this.prisma.location.delete({ where: { id } });
    return { deleted: true };
  }

  /**
   * Look a scanned code up. The same code may exist in several warehouses, so
   * there can be more than one match; an exact barcode is unique.
   */
  async contents(raw: string): Promise<LocationContents[]> {
    const code = raw.trim();
    if (!code) return [];
    const stock = {
      where: { component: { deletedAt: null }, OR: [{ quantity: { not: 0 } }, { reserved: { not: 0 } }] },
      include: { component: { include: { category: { select: { name: true } } } }, location: { select: { code: true } } },
    };
    const found = await this.prisma.location.findMany({
      where: { OR: [{ code: { equals: code, mode: 'insensitive' } }, { barcode: code }] },
      include: {
        warehouse: { select: { id: true, code: true, name: true } },
        stockLevels: stock,
        children: { include: { stockLevels: stock } },
      },
      orderBy: { warehouse: { code: 'asc' } },
    });
    const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    return found.map((l) => ({
      id: l.id,
      code: l.code,
      kind: l.kind,
      isSlot: l.parentId !== null,
      warehouse: l.warehouse,
      items: [...l.stockLevels, ...l.children.flatMap((c) => c.stockLevels)]
        .map((s) => ({
          componentId: s.componentId,
          internalCode: s.component.internalCode,
          name: s.component.name,
          mpn: s.component.mpn,
          category: s.component.category.name,
          locationCode: s.location.code,
          quantity: Number(s.quantity),
          reserved: Number(s.reserved),
        }))
        .sort((a, b) => natural(a.locationCode, b.locationCode) || natural(a.internalCode, b.internalCode)),
    }));
  }

  /** Build the nested location tree (warehouse → zone → … → box) in one query. */
  async tree(warehouseId: string): Promise<LocationNode[]> {
    const flat = await this.prisma.location.findMany({ where: { warehouseId } });

    const byId = new Map<string, LocationNode>();
    for (const l of flat) {
      byId.set(l.id, { id: l.id, code: l.code, kind: l.kind, barcode: l.barcode, children: [] });
    }

    const roots: LocationNode[] = [];
    for (const l of flat) {
      const node = byId.get(l.id)!;
      if (l.parentId && byId.has(l.parentId)) byId.get(l.parentId)!.children.push(node);
      else roots.push(node);
    }

    // Natural (numeric-aware) order so A-01-2 sorts before A-01-10 — a plain
    // lexical sort orders by the first digit ("10" < "2"). Applies at every level.
    const cmp = (a: LocationNode, b: LocationNode) =>
      a.code.localeCompare(b.code, undefined, { numeric: true, sensitivity: 'base' });
    const sortRec = (nodes: LocationNode[]) => {
      nodes.sort(cmp);
      for (const n of nodes) sortRec(n.children);
    };
    sortRec(roots);
    return roots;
  }
}
