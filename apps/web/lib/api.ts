/** Thin typed client for the PartEngine API.
 *
 * Default is RELATIVE (same-origin): the browser calls `/api/...` on the Next
 * server, which proxies to the API via next.config rewrites. This avoids the
 * build-time-frozen NEXT_PUBLIC_API_URL pointing at the wrong port (the desktop
 * API is on 47600, not 4000) and sidesteps CORS. Override only if you really
 * want cross-origin calls. */
const BASE = process.env.NEXT_PUBLIC_API_URL ?? '';

export interface ComponentRow {
  id: string;
  internalCode: string;
  name: string;
  mpn?: string | null;
  footprint?: string | null;
  parameters: Record<string, unknown>;
  manufacturerId?: string | null;
  category?: { slug: string; name: string };
  manufacturer?: { name: string } | null;
  /** On-hand quantity across all locations (sum of stock levels). */
  onHand?: number;
}

export interface SearchResult {
  items: ComponentRow[];
  nextCursor: string | null;
  parsed: unknown;
  /** Total matches (first page only). */
  total?: number;
}

export interface RangeFilter {
  field: string;
  from?: string;
  to?: string;
}

function authHeaders(): HeadersInit {
  const token = typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

// ── Authentication ────────────────────────────────────────────
export function getToken(): string | null {
  return typeof window !== 'undefined' ? localStorage.getItem('accessToken') : null;
}

export async function getAuthStatus(): Promise<{ needsSetup: boolean }> {
  // Retry transient transport failures: right after the desktop spawns the API
  // and the web↔API proxy, the very first call can be reset/refused. Without a
  // retry that throw lands the gate on "login" even on a fresh install.
  let lastErr: unknown;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const res = await fetch(`${BASE}/api/auth/status`, { cache: 'no-store' });
      if (res.ok) return res.json();
      // Retry 5xx/429 (server warming up / throttled); fail fast on other 4xx.
      if (res.status < 500 && res.status !== 429) throw new Error('Impossibile contattare il server');
    } catch (err) {
      lastErr = err;
    }
    await sleep(250 * (attempt + 1));
  }
  throw (lastErr instanceof Error ? lastErr : new Error('Impossibile contattare il server'));
}

function storeTokens(data: { accessToken: string; refreshToken?: string }) {
  localStorage.setItem('accessToken', data.accessToken);
  if (data.refreshToken) localStorage.setItem('refreshToken', data.refreshToken);
}

function getRefreshToken(): string | null {
  return typeof window !== 'undefined' ? localStorage.getItem('refreshToken') : null;
}

// Single-flight refresh: concurrent 401s share one /auth/refresh call so the
// rotating refresh token isn't consumed (and invalidated) multiple times.
let refreshPromise: Promise<boolean> | null = null;
async function attemptRefresh(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    const refreshToken = getRefreshToken();
    if (!refreshToken) return false;
    try {
      const res = await fetch(`${BASE}/api/auth/refresh`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken }),
      });
      if (!res.ok) return false;
      storeTokens(await res.json());
      return true;
    } catch {
      return false;
    }
  })();
  try {
    return await refreshPromise;
  } finally {
    refreshPromise = null;
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs an authenticated fetch with two layers of resilience:
 *  1. Transient transport errors — when `fetch` itself throws (connection reset
 *     / refused by the local web↔API proxy, e.g. just after the API spawns or
 *     after an idle keep-alive drop), the request never reached the server, so
 *     it's safe to retry even for POSTs. This is why a command sometimes "didn't
 *     go through on the first try". We retry a few times with short backoff.
 *  2. Auth — on a 401 we refresh the access token once and retry.
 * `doFetch` must read the auth header lazily so retries use the latest token.
 */
async function withAuthRetry(doFetch: () => Promise<Response>): Promise<Response> {
  let res: Response | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      res = await doFetch();
      break;
    } catch {
      if (attempt < 2) await sleep(150 * (attempt + 1));
    }
  }
  if (!res) throw new Error('Impossibile contattare il server. Riprova.');
  if (res.status === 401) {
    if (await attemptRefresh()) {
      try {
        res = await doFetch();
      } catch {
        /* keep the original 401 if the retry transport-fails */
      }
    } else if (getToken() || getRefreshToken()) {
      // A real session went invalid → drop it and bounce to the gate.
      handleUnauthorized();
    }
    // Otherwise this was an UNAUTHENTICATED probe (no stored token at all) — e.g.
    // the theme/preferences fetch that runs on the login/setup screen. We must
    // NOT reload here: with no session to recover, handleUnauthorized()'s
    // location.reload() would loop the whole app forever (this was the cause of
    // the setup screen "flashing" then dropping to login on first run). Just
    // return the 401 and let the caller's .catch() handle it.
  }
  return res;
}

export async function login(email: string, password: string) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) throw new Error('Credenziali non valide');
  const data = await res.json();
  storeTokens(data);
  return data;
}

/** First-run: create the initial administrator and log in. */
export async function setupAdmin(email: string, fullName: string, password: string) {
  const res = await fetch(`${BASE}/api/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, fullName, password }),
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body.message ?? 'Creazione account non riuscita');
  }
  const data = await res.json();
  storeTokens(data);
  return data;
}

export function logout() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  location.reload();
}

// ── Users & access (SUPER_ADMIN) ──────────────────────────────
export type UserRole = 'SUPER_ADMIN' | 'WAREHOUSE_MANAGER' | 'TECHNICIAN' | 'PURCHASING' | 'VIEWER';
export interface CurrentUser {
  id: string;
  email: string;
  role: UserRole;
}
export interface AdminUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  isActive: boolean;
  lastLoginAt: string | null;
  access: { warehouseId: string; warehouse: string; canWrite: boolean }[];
}
export function getMe() {
  return request<CurrentUser>('/auth/me');
}
export function listUsers() {
  return request<AdminUser[]>('/auth/users');
}
export function createUser(body: { email: string; fullName: string; password: string; role: UserRole }) {
  return request<AdminUser>('/auth/users', { method: 'POST', body: JSON.stringify(body) });
}
export function grantWarehouseAccess(body: { userId: string; warehouseId: string; canWrite: boolean }) {
  return request<unknown>('/auth/warehouse-access', { method: 'POST', body: JSON.stringify(body) });
}
export function changeMyPassword(currentPassword: string, newPassword: string) {
  return request<{ success: boolean }>('/auth/change-password', {
    method: 'POST',
    body: JSON.stringify({ currentPassword, newPassword }),
  });
}
export function adminResetPassword(userId: string, newPassword: string) {
  return request<{ success: boolean }>(`/auth/users/${userId}/password`, {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
  });
}
export function setUserActive(userId: string, isActive: boolean) {
  return request<{ success: boolean }>(`/auth/users/${userId}/active`, {
    method: 'POST',
    body: JSON.stringify({ isActive }),
  });
}
export function setUserRole(userId: string, role: UserRole) {
  return request<{ success: boolean }>(`/auth/users/${userId}/role`, {
    method: 'POST',
    body: JSON.stringify({ role }),
  });
}

/** Drop the token and bounce to the login gate when the session is invalid. */
function handleUnauthorized() {
  if (typeof window === 'undefined') return;
  localStorage.removeItem('accessToken');
  localStorage.removeItem('refreshToken');
  location.reload();
}

export type MovementType = 'INBOUND' | 'OUTBOUND' | 'TRANSFER' | 'ADJUSTMENT';

export interface StockSummary {
  componentId: string;
  quantity: number;
  reserved: number;
  onOrder: number;
  available: number;
  minQty: number;
  health: 'OUT_OF_STOCK' | 'CRITICAL' | 'LOW' | 'OK';
  byLocation: {
    locationId: string;
    locationCode: string;
    quantity: number;
    reserved: number;
    available: number;
  }[];
}

export interface Movement {
  id: string;
  type: MovementType;
  quantity: string;
  fromLocationId?: string | null;
  toLocationId?: string | null;
  reason?: string | null;
  reference?: string | null;
  createdAt: string;
  /** Location codes resolved by the API (ledger rows store only ids). */
  fromLocationCode?: string | null;
  toLocationCode?: string | null;
}

/** Build a human-readable message from an API error body. Surfaces per-field
 *  validation details (e.g. "Valore: valore fuori intervallo") and class-
 *  validator arrays instead of a bare "Validation failed". */
function formatApiError(body: unknown, status: number): string {
  const b = body as { message?: unknown; errors?: Array<{ field?: string; message?: string }> };
  if (Array.isArray(b?.errors) && b.errors.length) {
    return b.errors.map((e) => (e.field ? `${e.field}: ${e.message}` : e.message)).join('; ');
  }
  if (Array.isArray(b?.message)) return (b.message as string[]).join('; ');
  if (typeof b?.message === 'string') return b.message;
  return `Richiesta non riuscita (${status})`;
}

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await withAuthRetry(() =>
    fetch(`${BASE}/api${path}`, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...authHeaders(), ...init?.headers },
      cache: 'no-store',
    }),
  );
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(formatApiError(body, res.status));
  }
  // 204/empty body: a successful mutation with no payload — don't choke on JSON.parse.
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export interface Notification {
  id: string;
  kind: 'LOW_STOCK' | 'CRITICAL_STOCK' | 'OUT_OF_STOCK' | 'ORDER_LATE' | 'MISSING_DATASHEET' | 'NO_LOCATION';
  entity: string;
  entityId: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export function listNotifications(unreadOnly = false) {
  return request<Notification[]>(`/notifications${unreadOnly ? '?unread=true' : ''}`);
}

export function markNotificationRead(id: string) {
  return request<Notification>(`/notifications/${id}/read`, { method: 'POST' });
}

export function markAllNotificationsRead() {
  return request<{ success: boolean }>(`/notifications/read-all`, { method: 'POST' });
}

export interface Supplier {
  id: string;
  name: string;
  contactEmail?: string | null;
  contactPhone?: string | null;
  website?: string | null;
  avgLeadTimeDays?: number | null;
  reliability?: string | null;
  notes?: string | null;
  _count?: { supplierParts: number; orders: number };
}

export interface SupplierInput {
  name?: string;
  contactEmail?: string;
  contactPhone?: string;
  website?: string;
  avgLeadTimeDays?: number;
  reliability?: number;
  notes?: string;
}

export function listSuppliers() {
  return request<Supplier[]>('/suppliers');
}

export function createSupplier(body: SupplierInput & { name: string }) {
  return request<Supplier>('/suppliers', { method: 'POST', body: JSON.stringify(body) });
}
export function updateSupplier(id: string, body: SupplierInput) {
  return request<Supplier>(`/suppliers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function deleteSupplier(id: string) {
  return request<{ deleted: boolean }>(`/suppliers/${id}`, { method: 'DELETE' });
}

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseNotes: string | null;
  publishedAt: string | null;
  checkedAt: string | null;
  applying: boolean;
  error: string | null;
}

export function getUpdateStatus() {
  return request<UpdateInfo>('/updates/status');
}

/** Asks GitHub right now instead of returning the cached status. */
export function checkForUpdates() {
  return request<UpdateInfo>('/updates/check');
}

export function applyUpdate() {
  return request<{ started: boolean; targetVersion: string | null }>('/updates/apply', {
    method: 'POST',
  });
}

export function getComponentStock(id: string) {
  return request<StockSummary>(`/inventory/components/${id}/stock`);
}

export function getComponentMovements(id: string) {
  return request<Movement[]>(`/inventory/components/${id}/movements`);
}

export const LOCATION_KINDS = ['zone', 'shelf', 'cabinet', 'drawer', 'container', 'box'] as const;
export type LocationKind = (typeof LOCATION_KINDS)[number];

export interface WarehouseWithLocations {
  id: string;
  code: string;
  name: string;
  address?: string | null;
  locations: { id: string; code: string; kind: string; parentId?: string | null }[];
  _count?: { locations: number };
}
export function listWarehouses() {
  return request<WarehouseWithLocations[]>('/inventory/warehouses');
}

export function createWarehouse(body: { code: string; name: string; address?: string }) {
  return request<WarehouseWithLocations>('/inventory/warehouses', { method: 'POST', body: JSON.stringify(body) });
}
export function updateWarehouse(id: string, body: { code?: string; name?: string; address?: string }) {
  return request<WarehouseWithLocations>(`/inventory/warehouses/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function deleteWarehouse(id: string) {
  return request<{ deleted: boolean }>(`/inventory/warehouses/${id}`, { method: 'DELETE' });
}

export interface LocationNode {
  id: string;
  code: string;
  kind: string;
  barcode: string | null;
  children: LocationNode[];
}
export function getLocationTree(warehouseId: string) {
  return request<LocationNode[]>(`/inventory/warehouses/${warehouseId}/locations`);
}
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
/** The locations with this code or barcode (one per warehouse) and their parts. */
export function getLocationContents(code: string) {
  return request<LocationContents[]>(`/inventory/locations/contents?code=${encodeURIComponent(code)}`);
}
export function createLocation(body: {
  warehouseId: string;
  kind: LocationKind;
  code?: string; // required for a main location ("A-01"); derived for a slot
  parentId?: string; // set to create a slot inside a main location
  slot?: number; // explicit slot number; auto-assigned if omitted
  barcode?: string;
}) {
  return request<LocationNode>('/inventory/locations', { method: 'POST', body: JSON.stringify(body) });
}
/** Several slots with consecutive numbers in a main location: all or none. */
export function createSlots(body: { warehouseId: string; parentId: string; count: number; slot?: number }) {
  return request<Pick<LocationNode, 'id' | 'code'>[]>('/inventory/locations/slots', { method: 'POST', body: JSON.stringify(body) });
}
export function updateLocation(id: string, body: { code?: string; kind?: LocationKind; barcode?: string }) {
  return request<LocationNode>(`/inventory/locations/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function deleteLocation(id: string) {
  return request<{ deleted: boolean }>(`/inventory/locations/${id}`, { method: 'DELETE' });
}

export interface MovementRow extends Movement {
  componentId: string;
  unitPrice?: string | null;
  component?: { internalCode: string; name: string };
}
export function listRecentMovements(limit = 200) {
  return request<MovementRow[]>(`/inventory/movements?limit=${limit}`);
}

export function reserveStock(body: { componentId: string; locationId: string; quantity: number }) {
  return request<{ reserved: boolean }>(`/inventory/reserve`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
export function releaseStock(body: { componentId: string; locationId: string; quantity: number }) {
  return request<{ released: boolean }>(`/inventory/release`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

export function createMovement(body: {
  type: MovementType;
  componentId: string;
  quantity: number;
  fromLocationId?: string;
  toLocationId?: string;
  reason?: string;
  reference?: string;
}) {
  return request<Movement>(`/inventory/movements`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

// ── Categories & fields (admin) ──────────────────────────────
export type FieldType = 'STRING' | 'TEXT' | 'NUMBER' | 'QUANTITY' | 'BOOLEAN' | 'ENUM' | 'DATE';

export interface CategoryField {
  id: string;
  key: string;
  label: string;
  type: FieldType;
  unit?: string | null;
  options?: string[] | null;
  required: boolean;
  isFilterable?: boolean;
  isSortable?: boolean;
  sortOrder?: number;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  icon?: string | null;
  parentId?: string | null;
  isGroup?: boolean;
  codePrefix?: string | null;
  sortOrder?: number;
  fields: CategoryField[];
  _count?: { components: number };
}

export function listCategories() {
  return request<Category[]>('/categories');
}
export function createCategory(body: { slug: string; name: string; icon?: string; parentId?: string; isGroup?: boolean; codePrefix?: string }) {
  return request<Category>('/categories', { method: 'POST', body: JSON.stringify(body) });
}
export function updateCategory(id: string, body: { name?: string; icon?: string; codePrefix?: string; parentId?: string }) {
  return request<Category>(`/categories/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function deleteCategory(id: string) {
  return request<{ deleted: boolean }>(`/categories/${id}`, { method: 'DELETE' });
}
export function addCategoryField(categoryId: string, body: Partial<CategoryField> & { key: string; label: string; type: FieldType }) {
  return request<CategoryField>(`/categories/${categoryId}/fields`, {
    method: 'POST',
    body: JSON.stringify(body),
  });
}
export function updateCategoryField(fieldId: string, body: Partial<CategoryField>) {
  return request<CategoryField>(`/categories/fields/${fieldId}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}
export function deleteCategoryField(fieldId: string) {
  return request<{ deleted: boolean }>(`/categories/fields/${fieldId}`, { method: 'DELETE' });
}
/** Persist the display order of a category's parameters (drag-and-drop). */
export function reorderCategoryFields(categoryId: string, fieldIds: string[]) {
  return request<{ ok: boolean }>(`/categories/${categoryId}/fields/reorder`, {
    method: 'PATCH',
    body: JSON.stringify({ fieldIds }),
  });
}

// ── Manufacturers ─────────────────────────────────────────────
export interface Manufacturer {
  id: string;
  name: string;
  website?: string | null;
  _count?: { components: number };
}
export function listManufacturers() {
  return request<Manufacturer[]>('/manufacturers');
}
export function createManufacturer(body: { name: string; website?: string }) {
  return request<Manufacturer>('/manufacturers', { method: 'POST', body: JSON.stringify(body) });
}
export function updateManufacturer(id: string, body: { name?: string; website?: string }) {
  return request<Manufacturer>(`/manufacturers/${id}`, { method: 'PATCH', body: JSON.stringify(body) });
}
export function deleteManufacturer(id: string) {
  return request<{ deleted: boolean }>(`/manufacturers/${id}`, { method: 'DELETE' });
}

// ── Component CRUD ────────────────────────────────────────────
export interface ComponentInput {
  internalCode: string;
  name: string;
  categoryId: string;
  description?: string;
  mpn?: string;
  footprint?: string;
  manufacturerId?: string;
  tags?: string[];
  /** Alternative identifiers (e.g. other manufacturers' MPNs); searchable. */
  aliases?: string[];
  parameters?: Record<string, unknown>;
  minQty?: number;
  maxQty?: number;
  idealQty?: number;
  avgPrice?: number;
  lastPrice?: number;
  currency?: string;
}

export interface ComponentDetail extends ComponentRow {
  parameters: Record<string, unknown>;
  categoryId?: string;
  tags?: string[];
  aliases?: string[];
  minQty?: string | number | null;
  maxQty?: string | number | null;
  idealQty?: string | number | null;
  avgPrice?: string | number | null;
  lastPrice?: string | number | null;
  currency?: string | null;
}

export function getComponent(id: string) {
  return request<ComponentDetail>(`/components/${id}`);
}

// ── Supplier prices (per component) ───────────────────────────
export interface SupplierPart {
  id: string;
  supplierId: string;
  supplier?: { name: string };
  supplierSku?: string | null;
  unitPrice?: string | number | null;
  currency?: string | null;
  moq?: number | null;
  leadTimeDays?: number | null;
  isPreferred?: boolean;
}
export function listSupplierParts(componentId: string) {
  return request<SupplierPart[]>(`/components/${componentId}/supplier-parts`);
}
export function upsertSupplierPart(body: {
  supplierId: string;
  componentId: string;
  supplierSku?: string;
  unitPrice?: number;
  moq?: number;
  leadTimeDays?: number;
}) {
  return request<SupplierPart>('/supplier-parts', { method: 'POST', body: JSON.stringify(body) });
}

/** Mark (or unmark) the preferred supplier used first by the reorder suggestions. */
export function setPreferredSupplierPart(id: string, isPreferred: boolean) {
  return request<SupplierPart[]>(`/supplier-parts/${id}/preferred`, {
    method: 'PATCH',
    body: JSON.stringify({ isPreferred }),
  });
}

// ── Purchase orders ───────────────────────────────────────────
export interface PoSummary {
  id: string;
  code: string;
  status: string;
  supplier?: { name: string };
  expectedAt?: string | null;
  _count?: { lines: number };
}
export interface PoLine {
  id: string;
  componentId: string;
  quantity: string;
  received: string;
  unitPrice?: string | null;
  component?: { internalCode: string; name: string } | null;
}
export interface PoDetail extends PoSummary {
  lines: PoLine[];
}
export function listPurchaseOrders() {
  return request<PoSummary[]>('/purchase-orders');
}
export function getPurchaseOrder(id: string) {
  return request<PoDetail>(`/purchase-orders/${id}`);
}
export function createPurchaseOrder(body: {
  code: string;
  supplierId: string;
  expectedAt?: string;
  lines: { componentId: string; quantity: number; unitPrice?: number }[];
}) {
  return request<PoDetail>('/purchase-orders', { method: 'POST', body: JSON.stringify(body) });
}
export function submitPurchaseOrder(id: string, receivingLocationId: string) {
  return request<PoDetail>(`/purchase-orders/${id}/submit`, {
    method: 'POST',
    body: JSON.stringify({ receivingLocationId }),
  });
}
export function cancelPurchaseOrder(id: string) {
  return request<PoDetail>(`/purchase-orders/${id}/cancel`, { method: 'POST' });
}
export function receivePurchaseOrder(id: string, locationId: string, lines: { lineId: string; quantity: number }[]) {
  return request<PoDetail>(`/purchase-orders/${id}/receive`, {
    method: 'POST',
    body: JSON.stringify({ locationId, lines }),
  });
}

// ── Reorder below minimum ─────────────────────────────────────
export interface ReorderOffer {
  supplierId: string;
  supplierName: string;
  unitPrice: number | null;
  moq: number | null;
  isPreferred: boolean;
}
export interface ReorderSuggestion {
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
  offers: ReorderOffer[];
}
export function listReorderSuggestions() {
  return request<ReorderSuggestion[]>('/reorder/suggestions');
}
export function createReorderDrafts(lines: { componentId: string; supplierId: string; quantity: number; unitPrice?: number }[]) {
  return request<{ id: string; code: string; supplier: { name: string } }[]>('/reorder/drafts', {
    method: 'POST',
    body: JSON.stringify({ lines }),
  });
}
export function createComponent(body: ComponentInput) {
  return request<{ id: string }>('/components', { method: 'POST', body: JSON.stringify(body) });
}
export function updateComponent(id: string, body: Partial<ComponentInput>) {
  return request<{ id: string }>(`/components/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  });
}
export function deleteComponent(id: string) {
  return request<{ deleted: boolean }>(`/components/${id}`, { method: 'DELETE' });
}

// ── Attachments / datasheets ──────────────────────────────────
export interface Attachment {
  id: string;
  kind: 'DATASHEET' | 'IMAGE' | 'LABEL' | 'OTHER';
  fileName: string;
  contentType: string;
  sizeBytes: number;
  createdAt: string;
}
export function listAttachments(componentId: string) {
  return request<Attachment[]>(`/components/${componentId}/attachments`);
}
/** Same limit as the API (attachments.controller.ts). */
const MAX_ATTACHMENT_MB = 50;
export async function uploadAttachment(componentId: string, file: File) {
  if (file.size > MAX_ATTACHMENT_MB * 1024 * 1024) {
    throw new Error(`il file supera il limite di ${MAX_ATTACHMENT_MB} MB`);
  }
  const fd = new FormData();
  fd.append('file', file);
  const res = await withAuthRetry(() =>
    fetch(`${BASE}/api/components/${componentId}/attachments`, {
      method: 'POST',
      headers: authHeaders(), // no Content-Type: the browser sets the multipart boundary
      body: fd,
    }),
  );
  if (!res.ok) throw new Error('Upload non riuscito');
  return res.json();
}
export function deleteAttachment(id: string) {
  return request<{ deleted: boolean }>(`/attachments/${id}`, { method: 'DELETE' });
}
/** Fetch (with auth) and open an attachment in a new tab. */
export async function openAttachment(id: string, fileName = 'allegato') {
  const res = await withAuthRetry(() =>
    fetch(`${BASE}/api/attachments/${id}/download`, { headers: authHeaders() }),
  );
  if (!res.ok) throw new Error('Download non riuscito');
  const url = URL.createObjectURL(await res.blob());
  if (typeof window !== 'undefined' && window.partengine?.attachments) {
    // Desktop: a blob: URL can't be handed to the OS. Trigger a download instead;
    // the main process saves it to a temp folder and opens it with the default
    // viewer (safe types only — see will-download in the desktop main process).
    await window.partengine.attachments.openNext();
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  window.open(url, '_blank');
}

// ── Reports & dashboard ───────────────────────────────────────
export interface Dashboard {
  totalComponents: number;
  totalCategories: number;
  totalSuppliers: number;
  stockValue: number;
  currency: string;
  lowStock: number;
  outOfStock: number;
  movements30d: number;
  byCategory: { category: string; count: number }[];
}
export function getDashboard() {
  return request<Dashboard>('/reports/dashboard');
}
/** Fetch a CSV report with auth and trigger a browser download. */
export async function downloadReport(name: 'inventory' | 'value' | 'movements', filename: string) {
  const res = await withAuthRetry(() =>
    fetch(`${BASE}/api/reports/${name}.csv`, { headers: authHeaders() }),
  );
  if (!res.ok) throw new Error('Download non riuscito');
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

// ── BOM ───────────────────────────────────────────────────────
export type AvailabilityStatus = 'AVAILABLE' | 'PARTIAL' | 'MISSING';
export interface BomSummary {
  id: string;
  code: string;
  name: string;
  version: string;
  _count?: { lines: number };
}
export interface BomLineDetail {
  id: string;
  reference?: string | null;
  rawMpn?: string | null;
  required: number;
  available: number;
  matched: boolean;
  status: AvailabilityStatus;
  component?: { internalCode: string; name: string } | null;
}
export interface BomDetail extends BomSummary {
  notes?: string | null;
  status: AvailabilityStatus;
  lines: BomLineDetail[];
}

export function listBoms() {
  return request<BomSummary[]>('/boms');
}
export function getBom(id: string) {
  return request<BomDetail>(`/boms/${id}`);
}
export function createBom(body: { code: string; name: string; version?: string; lines?: unknown[] }) {
  return request<BomDetail>('/boms', { method: 'POST', body: JSON.stringify({ lines: [], ...body }) });
}
export function importBomCsv(id: string, csv: string, replace = true) {
  return request<{ imported: number; matched: number; unmatched: number }>(`/boms/${id}/import-csv`, {
    method: 'POST',
    body: JSON.stringify({ csv, replace }),
  });
}
export function createBomVersion(id: string, version: string) {
  return request<BomDetail>(`/boms/${id}/version`, { method: 'POST', body: JSON.stringify({ version }) });
}
export function addBomLine(id: string, body: { componentId: string; reference?: string; quantity: number }) {
  return request<unknown>(`/boms/${id}/lines`, { method: 'POST', body: JSON.stringify(body) });
}
export function deleteBomLine(id: string, lineId: string) {
  return request<{ deleted: boolean }>(`/boms/${id}/lines/${lineId}`, { method: 'DELETE' });
}

// Kits client: see lib/api-kits.ts.

export async function searchComponents(params: {
  q?: string;
  categorySlug?: string;
  ranges?: RangeFilter[];
  sortField?: string;
  sortDir?: 'asc' | 'desc';
  cursor?: string;
  limit?: number;
}): Promise<SearchResult> {
  const search = new URLSearchParams();
  if (params.q) search.set('q', params.q);
  if (params.categorySlug) search.set('categorySlug', params.categorySlug);
  if (params.sortField) search.set('sortField', params.sortField);
  if (params.sortDir) search.set('sortDir', params.sortDir);
  if (params.cursor) search.set('cursor', params.cursor);
  if (params.limit) search.set('limit', String(params.limit));
  (params.ranges ?? []).forEach((r, i) => {
    search.set(`ranges[${i}][field]`, r.field);
    if (r.from) search.set(`ranges[${i}][from]`, r.from);
    if (r.to) search.set(`ranges[${i}][to]`, r.to);
  });

  // Through request(): same auth retry + Italian error formatting as the rest.
  return request<SearchResult>(`/components/search?${search}`);
}

// ── Persistent memory: preferences, saved views, recent items ──
export type ThemePref = 'system' | 'light' | 'dark';
export interface Preferences {
  theme: ThemePref;
  language: string;
  uiState: Record<string, unknown>;
}
export function getPreferences() {
  return request<Preferences>('/me/preferences');
}
export function updatePreferences(body: Partial<Pick<Preferences, 'theme' | 'language'>> & { uiState?: Record<string, unknown> }) {
  return request<Preferences>('/me/preferences', { method: 'PUT', body: JSON.stringify(body) });
}

export interface SavedView {
  id: string;
  name: string;
  scope: string;
  isDefault: boolean;
  config: Record<string, unknown>;
}
export function listSavedViews(scope: string) {
  return request<SavedView[]>(`/me/views?scope=${encodeURIComponent(scope)}`);
}
export function createSavedView(body: { name: string; scope: string; config: Record<string, unknown>; isDefault?: boolean }) {
  return request<SavedView>('/me/views', { method: 'POST', body: JSON.stringify(body) });
}
export function deleteSavedView(id: string) {
  return request<{ deleted: boolean }>(`/me/views/${id}`, { method: 'DELETE' });
}

export interface RecentItem {
  id: string;
  kind: string;
  refId: string | null;
  label: string;
  createdAt: string;
}
export function listRecent(kind?: string, limit?: number) {
  const q = new URLSearchParams();
  if (kind) q.set('kind', kind);
  if (limit) q.set('limit', String(limit));
  const s = q.toString();
  return request<RecentItem[]>(`/me/recent${s ? `?${s}` : ''}`);
}
export function recordRecent(body: { kind: string; refId?: string; label: string }) {
  return request<{ ok: boolean }>('/me/recent', { method: 'POST', body: JSON.stringify(body) });
}
