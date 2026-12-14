/** Shared class strings so buttons/inputs look and behave the same everywhere. */
export const ui = {
  input: 'rounded border border-border bg-background px-2 py-1.5 text-sm',
  btn: 'rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50',
  btnPrimary:
    'rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-50',
  btnSecondary: 'rounded-md border border-border px-4 py-2 text-sm hover:bg-muted disabled:opacity-50',
  btnDanger: 'rounded-md border border-red-500/40 px-4 py-2 text-sm text-red-600 hover:bg-red-500/10 disabled:opacity-50',
  btnLinkDanger: 'text-xs text-red-600 hover:underline disabled:opacity-50',
};

/** Italian labels for enum codes shown in the UI. */
export const ROLE_LABEL: Record<string, string> = {
  SUPER_ADMIN: 'Amministratore',
  WAREHOUSE_MANAGER: 'Responsabile magazzino',
  TECHNICIAN: 'Tecnico',
  PURCHASING: 'Acquisti',
  VIEWER: 'Sola lettura',
};

export const FIELD_TYPE_LABEL: Record<string, string> = {
  STRING: 'Testo breve',
  DATE: 'Data',
  QUANTITY: 'Quantità con unità',
  NUMBER: 'Numero',
  TEXT: 'Testo',
  ENUM: 'Elenco',
  BOOLEAN: 'Sì/No',
};

export const LOCATION_KIND_LABEL: Record<string, string> = {
  zone: 'Zona',
  shelf: 'Scaffale',
  cabinet: 'Armadio',
  drawer: 'Cassetto',
  container: 'Contenitore',
  box: 'Slot',
};

export const MOVEMENT_LABEL: Record<string, string> = {
  INBOUND: 'Carico',
  OUTBOUND: 'Scarico',
  TRANSFER: 'Trasferimento',
  ADJUSTMENT: 'Correzione',
};

/** Date/time always in Italian format, regardless of the OS locale. */
export function fmtDateTime(d: string | Date) {
  return new Date(d).toLocaleString('it-IT');
}
export function fmtDate(d: string | Date) {
  return new Date(d).toLocaleDateString('it-IT');
}

/** "A-01-1 → B-02-3" for transfers, otherwise the single location involved. */
export function locationRoute(m: { fromLocationCode?: string | null; toLocationCode?: string | null }) {
  if (m.fromLocationCode && m.toLocationCode) return `${m.fromLocationCode} → ${m.toLocationCode}`;
  return m.fromLocationCode ?? m.toLocationCode ?? '—';
}
