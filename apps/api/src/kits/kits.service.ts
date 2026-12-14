import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { assertActiveComponent, decrementAvailableOrThrow } from '../inventory/stock-ops';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { BuildKitDto, CreateKitDto, KitLineDto, UpdateKitDto } from './kits.dto';

/**
 * Kits: a set of components that is ASSEMBLED from stock (building consumes the
 * components), unlike a BOM, which only lists what a project needs and checks
 * availability.
 */

const LINE_COMPONENT = { select: { id: true, internalCode: true, name: true, deletedAt: true } } as const;

type Level = { componentId: string; locationId: string; quantity: unknown; reserved: unknown; location: { code: string } };
type Line = { componentId: string; quantity: unknown };

/**
 * How many kits can be built at each location: for every location holding ALL
 * the kit's components, min over lines of floor(available / qty-per-kit).
 * Available = quantity − reserved (reserved parts can't be consumed).
 */
function buildableByLocation(lines: Line[], levels: Level[]) {
  // Lines may repeat a component (older kits): sum the need per component.
  const need = new Map<string, number>();
  for (const l of lines) need.set(l.componentId, (need.get(l.componentId) ?? 0) + Number(l.quantity));
  const byLoc = new Map<string, { code: string; avail: Map<string, number> }>();
  for (const s of levels) {
    if (!need.has(s.componentId)) continue;
    const entry = byLoc.get(s.locationId) ?? { code: s.location.code, avail: new Map<string, number>() };
    entry.avail.set(s.componentId, Number(s.quantity) - Number(s.reserved));
    byLoc.set(s.locationId, entry);
  }
  const out: { locationId: string; locationCode: string; buildable: number }[] = [];
  if (need.size === 0) return out;
  for (const [locationId, { code, avail }] of byLoc) {
    let max = Infinity;
    for (const [componentId, perKit] of need) {
      const a = avail.get(componentId) ?? 0;
      max = Math.min(max, perKit > 0 ? Math.floor(a / perKit) : 0);
    }
    if (max > 0 && Number.isFinite(max)) out.push({ locationId, locationCode: code, buildable: max });
  }
  return out.sort((a, b) => b.buildable - a.buildable || a.locationCode.localeCompare(b.locationCode));
}

@Injectable()
export class KitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** Merge repeated components and check every component exists and is live. */
  private async normalizeLines(lines: KitLineDto[]) {
    if (!lines?.length) throw new BadRequestException('Il kit deve contenere almeno un componente');
    const merged = new Map<string, number>();
    for (const l of lines) merged.set(l.componentId, (merged.get(l.componentId) ?? 0) + Number(l.quantity));
    const ids = [...merged.keys()];
    const live = await this.prisma.component.count({ where: { id: { in: ids }, deletedAt: null } });
    if (live !== ids.length) throw new BadRequestException('Uno o più componenti non esistono o sono stati eliminati');
    return [...merged].map(([componentId, quantity]) => ({ componentId, quantity }));
  }

  private async assertCodeFree(code: string) {
    const dup = await this.prisma.kit.findUnique({ where: { code } });
    if (dup) throw new ConflictException(`Esiste già un kit con codice «${code}»`);
  }

  async create(dto: CreateKitDto) {
    const code = dto.code.trim();
    if (!code || !dto.name?.trim()) throw new BadRequestException('Codice e nome sono obbligatori');
    const lines = await this.normalizeLines(dto.lines);
    await this.assertCodeFree(code);
    return this.prisma.kit.create({
      data: { code, name: dto.name.trim(), notes: dto.notes, lines: { create: lines } },
      include: { lines: true },
    });
  }

  /** List with "assemblabili": the best location and how many kits fit there. */
  async findAll() {
    const kits = await this.prisma.kit.findMany({
      orderBy: { code: 'asc' },
      include: { lines: { include: { component: LINE_COMPONENT } } },
    });
    const ids = [...new Set(kits.flatMap((k) => k.lines.map((l) => l.componentId)))];
    const levels = ids.length
      ? await this.prisma.stockLevel.findMany({
          where: { componentId: { in: ids } },
          include: { location: { select: { code: true } } },
        })
      : [];
    return kits.map(({ lines, ...k }) => {
      const blocked = lines.some((l) => l.component.deletedAt);
      const best = blocked ? undefined : buildableByLocation(lines, levels)[0];
      return {
        ...k,
        lineCount: lines.length,
        blocked,
        maxBuildable: best?.buildable ?? 0,
        bestLocationCode: best?.locationCode ?? null,
      };
    });
  }

  /** Kit with per-line availability and how many can be built at each location. */
  async findOne(id: string) {
    const kit = await this.prisma.kit.findUnique({
      where: { id },
      include: { lines: { include: { component: LINE_COMPONENT } } },
    });
    if (!kit) throw new NotFoundException('Kit non trovato');
    const ids = [...new Set(kit.lines.map((l) => l.componentId))];
    const levels = ids.length
      ? await this.prisma.stockLevel.findMany({
          where: { componentId: { in: ids } },
          include: { location: { select: { code: true } } },
        })
      : [];
    const total = new Map<string, number>();
    for (const s of levels) {
      total.set(s.componentId, (total.get(s.componentId) ?? 0) + Number(s.quantity) - Number(s.reserved));
    }
    const deleted = kit.lines.filter((l) => l.component.deletedAt).map((l) => l.component.internalCode);
    return {
      ...kit,
      lines: kit.lines.map((l) => ({
        ...l,
        quantity: Number(l.quantity),
        available: total.get(l.componentId) ?? 0,
      })),
      blockedReason: deleted.length
        ? `Il kit contiene componenti eliminati (${deleted.join(', ')}): modifica le righe prima di assemblarlo.`
        : null,
      buildable: deleted.length ? [] : buildableByLocation(kit.lines, levels),
    };
  }

  async update(id: string, dto: UpdateKitDto) {
    await this.assertExists(id);
    if (dto.name !== undefined && !dto.name.trim()) throw new BadRequestException('Il nome del kit è obbligatorio');
    return this.prisma.kit.update({
      where: { id },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.notes !== undefined ? { notes: dto.notes } : {}),
      },
    });
  }

  /** Replace all lines atomically. */
  async replaceLines(id: string, lines: KitLineDto[]) {
    await this.assertExists(id);
    const normalized = await this.normalizeLines(lines);
    await this.prisma.$transaction([
      this.prisma.kitLine.deleteMany({ where: { kitId: id } }),
      this.prisma.kitLine.createMany({ data: normalized.map((l) => ({ ...l, kitId: id })) }),
    ]);
    return this.findOne(id);
  }

  /** Movements keep their own reference text, so a kit can always be deleted. */
  async remove(id: string) {
    await this.assertExists(id);
    await this.prisma.kit.delete({ where: { id } }); // lines cascade
    return { id, deleted: true };
  }

  /**
   * Kit from a BOM's matched lines (repeated components summed). Unmatched or
   * deleted components are skipped and reported back.
   */
  async fromBom(bomId: string, dto: { code: string; name: string }) {
    const bom = await this.prisma.bom.findUnique({
      where: { id: bomId },
      include: { lines: { include: { component: { select: { deletedAt: true, internalCode: true } } } } },
    });
    if (!bom) throw new NotFoundException('BOM non trovata');
    const skipped: { reference: string | null; rawMpn: string | null; reason: string }[] = [];
    const usable: KitLineDto[] = [];
    for (const l of bom.lines) {
      if (!l.componentId || !l.component) {
        skipped.push({ reference: l.reference, rawMpn: l.rawMpn, reason: 'non associato a un componente' });
      } else if (l.component.deletedAt) {
        skipped.push({ reference: l.reference, rawMpn: l.rawMpn ?? l.component.internalCode, reason: 'componente eliminato' });
      } else {
        usable.push({ componentId: l.componentId, quantity: Number(l.quantity) });
      }
    }
    if (usable.length === 0) throw new BadRequestException('La BOM non ha righe associate a componenti attivi');
    const kit = await this.create({ code: dto.code, name: dto.name, notes: `Da BOM ${bom.code} v${bom.version}`, lines: usable });
    return { kit, skipped };
  }

  private async assertExists(id: string) {
    const k = await this.prisma.kit.findUnique({ where: { id }, select: { id: true } });
    if (!k) throw new NotFoundException('Kit non trovato');
  }

  /**
   * Build `quantity` kits from a location, consuming components ATOMICALLY:
   * every line is decremented with a guarded update inside one transaction, so
   * if any component is short the whole build rolls back (no partial consumption).
   * Each consumption writes an OUTBOUND movement referencing the kit.
   */
  async build(kitId: string, dto: BuildKitDto, userId?: string) {
    if (dto.quantity <= 0 || !Number.isInteger(dto.quantity)) {
      throw new BadRequestException('Il numero di kit da assemblare deve essere un intero positivo');
    }
    const kit = await this.prisma.kit.findUnique({
      where: { id: kitId },
      include: { lines: { include: { component: LINE_COMPONENT } } },
    });
    if (!kit) throw new NotFoundException('Kit non trovato');
    if (kit.lines.length === 0) throw new BadRequestException('Il kit non contiene componenti');
    const deleted = kit.lines.filter((l) => l.component.deletedAt).map((l) => l.component.internalCode);
    if (deleted.length) {
      throw new BadRequestException(
        `Il kit contiene componenti eliminati (${deleted.join(', ')}): modifica le righe prima di assemblarlo.`,
      );
    }

    const result = await this.prisma.$transaction(async (tx) => {
      for (const line of kit.lines) {
        const need = Number(line.quantity) * dto.quantity;
        await assertActiveComponent(tx, line.componentId);
        // Guarded on *available* stock (reserved parts can't be consumed);
        // throwing rolls back every decrement done so far in this transaction.
        try {
          await decrementAvailableOrThrow(tx, line.componentId, dto.locationId, need);
        } catch (err) {
          throw new ConflictException(
            `${line.component.internalCode}: ${(err as Error).message} — nessun componente è stato prelevato`,
          );
        }
        await tx.stockMovement.create({
          data: {
            type: 'OUTBOUND',
            componentId: line.componentId,
            fromLocationId: dto.locationId,
            quantity: need,
            reference: `KIT ${kit.code}`,
            reason: `Assemblaggio kit ${kit.code} ×${dto.quantity}`,
            userId,
          },
        });
      }
      return { kitId, built: dto.quantity, lines: kit.lines.length };
    });
    for (const line of kit.lines) {
      await this.notifications.evaluateComponent(line.componentId).catch(() => undefined);
    }
    return result;
  }
}
