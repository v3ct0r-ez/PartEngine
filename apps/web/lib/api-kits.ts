import { request } from './api';

/**
 * Kits client. A KIT is a set of components ASSEMBLED from stock (building one
 * consumes the components); a BOM only lists what a project needs.
 */

export interface KitListItem {
  id: string;
  code: string;
  name: string;
  notes?: string | null;
  createdAt: string;
  lineCount: number;
  /** True when a line points at a deleted component (the kit can't be built). */
  blocked: boolean;
  /** Kits buildable at the best single location (components come from one location). */
  maxBuildable: number;
  bestLocationCode: string | null;
}

export interface KitLine {
  id: string;
  componentId: string;
  /** Quantity per kit. */
  quantity: number;
  /** Available (quantity − reserved) across all locations. */
  available: number;
  component: { id: string; internalCode: string; name: string; deletedAt: string | null };
}

export interface KitBuildable {
  locationId: string;
  locationCode: string;
  buildable: number;
}

export interface KitDetail {
  id: string;
  code: string;
  name: string;
  notes?: string | null;
  createdAt: string;
  lines: KitLine[];
  blockedReason: string | null;
  /** Locations where the kit can be built, best first. */
  buildable: KitBuildable[];
}

export interface KitLineInput {
  componentId: string;
  quantity: number;
}

export function listKits() {
  return request<KitListItem[]>('/kits');
}
export function getKit(id: string) {
  return request<KitDetail>(`/kits/${id}`);
}
export function createKit(body: { code: string; name: string; notes?: string; lines: KitLineInput[] }) {
  return request<{ id: string }>('/kits', { method: 'POST', body: JSON.stringify(body) });
}
export function updateKit(id: string, body: { name?: string; notes?: string }) {
  return request<{ id: string }>(`/kits/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function replaceKitLines(id: string, lines: KitLineInput[]) {
  return request<KitDetail>(`/kits/${id}/lines`, { method: 'PUT', body: JSON.stringify({ lines }) });
}
export function deleteKit(id: string) {
  return request<{ id: string; deleted: boolean }>(`/kits/${id}`, { method: 'DELETE' });
}
export function createKitFromBom(bomId: string, body: { code: string; name: string }) {
  return request<{
    kit: { id: string; code: string };
    skipped: { reference: string | null; rawMpn: string | null; reason: string }[];
  }>(`/kits/from-bom/${bomId}`, { method: 'POST', body: JSON.stringify(body) });
}
export function buildKit(id: string, body: { locationId: string; quantity: number }) {
  return request<{ kitId: string; built: number; lines: number }>(`/kits/${id}/build`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
