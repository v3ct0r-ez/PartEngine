import { ConflictException, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

/**
 * Atomic guarded decrement of physical stock at one location.
 *
 * Only *available* stock can leave: the guard is `quantity - reserved >= qty`,
 * so a reservation really holds the parts (an OUTBOUND/TRANSFER/kit build can't
 * take reserved stock). Being a single conditional UPDATE, it's also safe under
 * concurrency: two simultaneous withdrawals can never drive a location negative.
 */
export async function decrementAvailableOrThrow(
  tx: Prisma.TransactionClient,
  componentId: string,
  locationId: string,
  qty: number,
): Promise<void> {
  const affected = await tx.$executeRaw`
    UPDATE "StockLevel" SET quantity = quantity - ${qty}
    WHERE "componentId" = ${componentId}
      AND "locationId" = ${locationId}
      AND quantity - reserved >= ${qty}`;
  if (affected === 0) {
    const level = await tx.stockLevel.findUnique({
      where: { componentId_locationId: { componentId, locationId } },
      select: { quantity: true, reserved: true },
    });
    const available = level ? Number(level.quantity) - Number(level.reserved) : 0;
    const reserved = level ? Number(level.reserved) : 0;
    throw new ConflictException(
      `Giacenza disponibile insufficiente: richiesti ${qty}, disponibili ${available}` +
        (reserved > 0 ? ` (${reserved} prenotati non prelevabili)` : ''),
    );
  }
}

/** Throws unless the component exists and is not soft-deleted. */
export async function assertActiveComponent(
  tx: Prisma.TransactionClient,
  componentId: string,
): Promise<void> {
  const c = await tx.component.findFirst({
    where: { id: componentId, deletedAt: null },
    select: { id: true },
  });
  if (!c) throw new NotFoundException('Componente non trovato o eliminato');
}
