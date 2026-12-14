import { describe, expect, it } from 'vitest';
import { pickSupplierOffer, reorderTarget, suggestReorder } from './reorder.js';

describe('reorderTarget', () => {
  it('uses ideal, else max, else twice the minimum — always above the minimum', () => {
    expect(reorderTarget(10, 50, 80)).toBe(50);
    expect(reorderTarget(10, null, 80)).toBe(80);
    expect(reorderTarget(10)).toBe(20);
    expect(reorderTarget(10, 10)).toBe(11);
  });
});

describe('suggestReorder', () => {
  it('no reorder above the minimum or for unmonitored parts', () => {
    expect(suggestReorder({ available: 11, onOrder: 0, minQty: 10 }).needed).toBe(false);
    expect(suggestReorder({ available: 0, onOrder: 0, minQty: 0 }).needed).toBe(false);
  });
  it('tops up to the target counting on-order and draft quantities', () => {
    const s = suggestReorder({ available: 4, onOrder: 3, inDraft: 1, minQty: 10, idealQty: 50 });
    expect(s).toMatchObject({ needed: true, projected: 8, target: 50, quantity: 42 });
  });
  it('already covered by on-order stock → no reorder', () => {
    expect(suggestReorder({ available: 2, onOrder: 40, minQty: 10, idealQty: 50 }).needed).toBe(false);
  });
  it('respects the supplier MOQ', () => {
    expect(suggestReorder({ available: 9, onOrder: 0, minQty: 10, moq: 100 }).quantity).toBe(100);
  });
  it('rounds fractional needs up', () => {
    expect(suggestReorder({ available: 0.5, onOrder: 0, minQty: 1, idealQty: 2 }).quantity).toBe(2);
  });
});

describe('pickSupplierOffer', () => {
  it('prefers the preferred offer, else the cheapest priced, else the first', () => {
    expect(pickSupplierOffer([{ id: 'a', unitPrice: 1 }, { id: 'b', unitPrice: 2, isPreferred: true }])?.id).toBe('b');
    expect(pickSupplierOffer([{ id: 'a', unitPrice: 3 }, { id: 'b', unitPrice: 2 }, { id: 'c', unitPrice: null }])?.id).toBe('b');
    expect(pickSupplierOffer([{ id: 'a', unitPrice: null }])?.id).toBe('a');
    expect(pickSupplierOffer([])).toBeNull();
  });
});
