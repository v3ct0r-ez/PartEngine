import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { assertActiveComponent, decrementAvailableOrThrow } from '../inventory/stock-ops';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import type { BuildKitDto, CreateKitDto } from './kits.dto';

@Injectable()
export class KitsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  create(dto: CreateKitDto) {
    return this.prisma.kit.create({
      data: {
        code: dto.code,
        name: dto.name,
        notes: dto.notes,
        lines: { create: dto.lines.map((l) => ({ componentId: l.componentId, quantity: l.quantity })) },
      },
      include: { lines: true },
    });
  }

  findAll() {
    return this.prisma.kit.findMany({
      orderBy: { code: 'asc' },
      include: { _count: { select: { lines: true } } },
    });
  }

  findOne(id: string) {
    return this.prisma.kit.findUnique({
      where: { id },
      include: { lines: { include: { component: { select: { internalCode: true, name: true } } } } },
    });
  }

  /**
   * Build `quantity` kits from a location, consuming components ATOMICALLY:
   * every line is decremented with a guarded update inside one transaction, so
   * if any component is short the whole build rolls back (no partial consumption).
   * Each consumption writes an OUTBOUND movement referencing the kit.
   */
  async build(kitId: string, dto: BuildKitDto, userId?: string) {
    if (dto.quantity <= 0) throw new BadRequestException('Build quantity must be > 0');
    const kit = await this.prisma.kit.findUnique({ where: { id: kitId }, include: { lines: true } });
    if (!kit) throw new NotFoundException('Kit not found');
    if (kit.lines.length === 0) throw new BadRequestException('Kit has no components');

    const result = await this.prisma.$transaction(async (tx) => {
      for (const line of kit.lines) {
        const need = Number(line.quantity) * dto.quantity;
        await assertActiveComponent(tx, line.componentId);
        // Guarded on *available* stock (reserved parts can't be consumed);
        // throwing rolls back every decrement done so far in this transaction.
        await decrementAvailableOrThrow(tx, line.componentId, dto.locationId, need);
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
