/**
 * Reorder suggestions ("riordino sotto scorta") — pure, framework-free rules.
 *
 * A part needs reordering when its projected stock — available (on hand minus
 * reserved) + already on order + already in a draft order — is at or below its
 * minimum. The suggested quantity brings the projection back up to the target
 * level: the ideal stock if set, else the maximum, else twice the minimum
 * (always above the minimum), and never below the supplier's MOQ.
 */
export interface ReorderInput {
  available: number;
  onOrder: number;
  /** Quantity already in draft purchase orders (not yet booked as onOrder). */
  inDraft?: number;
  minQty: number;
  idealQty?: number | null;
  maxQty?: number | null;
  /** Supplier minimum order quantity. */
  moq?: number | null;
}

export interface ReorderSuggestion {
  needed: boolean;
  projected: number;
  target: number;
  quantity: number;
}

export function reorderTarget(minQty: number, idealQty?: number | null, maxQty?: number | null): number {
  const base = idealQty && idealQty > 0 ? idealQty : maxQty && maxQty > 0 ? maxQty : minQty * 2;
  // The target must be above the minimum, or we'd reorder again immediately.
  return Math.max(base, minQty + 1);
}

export function suggestReorder(input: ReorderInput): ReorderSuggestion {
  const projected = input.available + input.onOrder + (input.inDraft ?? 0);
  const target = reorderTarget(input.minQty, input.idealQty, input.maxQty);
  if (!(input.minQty > 0) || projected > input.minQty) {
    return { needed: false, projected, target, quantity: 0 };
  }
  let quantity = Math.ceil(target - projected);
  if (input.moq && input.moq > quantity) quantity = input.moq;
  return { needed: quantity > 0, projected, target, quantity: Math.max(quantity, 0) };
}

/** Pick the supplier offer to use: preferred first, else cheapest priced, else any. */
export function pickSupplierOffer<T extends { isPreferred?: boolean; unitPrice?: number | null }>(
  offers: readonly T[],
): T | null {
  if (offers.length === 0) return null;
  const preferred = offers.find((o) => o.isPreferred);
  if (preferred) return preferred;
  const priced = offers.filter((o) => o.unitPrice != null).sort((a, b) => (a.unitPrice as number) - (b.unitPrice as number));
  return priced[0] ?? offers[0];
}
