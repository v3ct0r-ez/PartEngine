/** API client for physical inventory sessions ("inventario fisico"). */
import { request } from './api';

export type StockCountStatus = 'OPEN' | 'APPLIED' | 'CANCELLED';

export interface StockCountSummary {
  id: string;
  code: string;
  status: StockCountStatus;
  note: string | null;
  warehouse: { id: string; code: string; name: string };
  rootLocation: { id: string; code: string } | null;
  createdAt: string;
  appliedAt: string | null;
  createdBy: string | null;
  lineCount: number;
  countedCount: number;
  /** OPEN: counted lines that differ from current stock. APPLIED: lines actually adjusted. */
  differenceCount: number;
}

export interface StockCountLine {
  id: string;
  componentId: string;
  internalCode: string;
  name: string;
  componentDeleted: boolean;
  locationId: string;
  locationCode: string;
  /** Quantity at session start. */
  expected: number;
  /** null = not counted yet. */
  counted: number | null;
  countedAt: string | null;
  /** Live on-hand quantity now. */
  current: number;
  reserved: number;
  /** OPEN: counted − current (what applying will write). APPLIED: delta written. */
  difference: number | null;
  applied: number | null;
}

export interface StockCountDetail extends Omit<StockCountSummary, 'lineCount' | 'countedCount' | 'differenceCount'> {
  totals: { lines: number; counted: number; differences: number; netDelta: number };
  lines: StockCountLine[];
}

export interface StockCountApplyResult {
  code: string;
  status: 'APPLIED';
  adjusted: number;
  unchanged: number;
  uncounted: number;
  netDelta: number;
  message: string;
}

export function listStockCounts() {
  return request<StockCountSummary[]>('/inventory/counts');
}

export function getStockCount(id: string) {
  return request<StockCountDetail>(`/inventory/counts/${id}`);
}

export function createStockCount(body: { warehouseId: string; rootLocationId?: string; note?: string }) {
  return request<StockCountDetail>('/inventory/counts', { method: 'POST', body: JSON.stringify(body) });
}

/** counted = null clears the line back to "not counted". */
export function setStockCountLines(id: string, lines: { lineId: string; counted: number | null }[]) {
  return request<StockCountDetail>(`/inventory/counts/${id}/lines`, {
    method: 'PATCH',
    body: JSON.stringify({ lines }),
  });
}

export function addStockCountLine(id: string, body: { componentId: string; locationId: string; counted: number }) {
  return request<StockCountDetail>(`/inventory/counts/${id}/lines`, { method: 'POST', body: JSON.stringify(body) });
}

export function applyStockCount(id: string) {
  return request<StockCountApplyResult>(`/inventory/counts/${id}/apply`, { method: 'POST' });
}

export function cancelStockCount(id: string) {
  return request<StockCountDetail>(`/inventory/counts/${id}/cancel`, { method: 'POST' });
}
