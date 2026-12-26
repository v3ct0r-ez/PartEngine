'use client';

import { ComponentSearch } from '@/components/component-search';
import { Modal } from '@/components/modal';
import { confirmDialog, toast } from '@/components/ui-dialogs';
import { getMe, listWarehouses, type ComponentRow, type WarehouseWithLocations } from '@/lib/api';
import {
  addStockCountLine,
  applyStockCount,
  cancelStockCount,
  createStockCount,
  getStockCount,
  listStockCounts,
  setStockCountLines,
  type StockCountDetail,
  type StockCountLine,
  type StockCountStatus,
} from '@/lib/api-counts';
import { fmtDateTime, ui } from '@/lib/ui';
import { playSound } from '@/lib/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';

const STATUS_LABEL: Record<StockCountStatus, string> = {
  OPEN: 'Aperto',
  APPLIED: 'Applicato',
  CANCELLED: 'Annullato',
};
const STATUS_CLASS: Record<StockCountStatus, string> = {
  OPEN: 'bg-blue-500/15 text-blue-800 dark:text-blue-200',
  APPLIED: 'bg-green-500/15 text-green-800 dark:text-green-200',
  CANCELLED: 'bg-muted text-muted-foreground',
};

const fmtQty = (n: number) => n.toLocaleString('it-IT', { maximumFractionDigits: 4 });
const fmtDelta = (n: number) => (n > 0 ? `+${fmtQty(n)}` : fmtQty(n));
/** "1 differenza" / "3 differenze". */
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** Danger button with AA contrast on the page background (red-600 is just below 4.5:1 there). */
const btnDanger = ui.btnDanger.replace('text-red-600', 'text-red-700 dark:text-red-400');

/** Views that show stock quantities/alerts: refresh them after an apply. */
const STOCK_KEYS = ['stock', 'components', 'recent-movements', 'notifications', 'dashboard'];

/** Locations covered by a session: the whole warehouse, or root + descendants. */
function scopeLocations(wh: WarehouseWithLocations | undefined, rootId: string | null) {
  const all = wh?.locations ?? [];
  if (!rootId) return all;
  const ids = new Set([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of all) {
      if (l.parentId && ids.has(l.parentId) && !ids.has(l.id)) {
        ids.add(l.id);
        grew = true;
      }
    }
  }
  return all.filter((l) => ids.has(l.id));
}

function StatusBadge({ status }: { status: StockCountStatus }) {
  return <span className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_CLASS[status]}`}>{STATUS_LABEL[status]}</span>;
}

export default function InventoryCountsPage() {
  const me = useQuery({ queryKey: ['me'], queryFn: getMe });
  const role = me.data?.role;
  const canCount = role === 'SUPER_ADMIN' || role === 'WAREHOUSE_MANAGER' || role === 'TECHNICIAN';
  const canApply = role === 'SUPER_ADMIN' || role === 'WAREHOUSE_MANAGER';

  const counts = useQuery({ queryKey: ['stock-counts'], queryFn: listStockCounts });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  // Open the most recent session in progress on first load.
  useEffect(() => {
    if (selectedId || !counts.data?.length) return;
    setSelectedId((counts.data.find((c) => c.status === 'OPEN') ?? counts.data[0]).id);
  }, [counts.data, selectedId]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Inventario fisico</h1>
          <p className="text-sm text-muted-foreground">
            Conta i componenti a scaffale e allinea la giacenza: le differenze vengono registrate come correzioni.
          </p>
        </div>
        {canCount && (
          <button type="button" className={ui.btnPrimary} onClick={() => setCreating(true)}>
            + Nuovo inventario
          </button>
        )}
      </div>

      <div className="flex flex-col gap-6 lg:flex-row">
        <nav aria-label="Sessioni di inventario" className="max-h-72 w-full shrink-0 space-y-1 overflow-y-auto lg:max-h-none lg:w-72 lg:overflow-visible lg:border-r lg:border-border lg:pr-3">
          {counts.isLoading && <p className="px-2 py-1 text-sm text-muted-foreground">Caricamento…</p>}
          {counts.isError && (
            <p className="px-2 py-1 text-sm text-red-700 dark:text-red-400">Errore nel caricamento: {(counts.error as Error).message}</p>
          )}
          {counts.data?.length === 0 && (
            <p className="px-2 py-1 text-sm text-muted-foreground">Nessun inventario. Avviane uno con “Nuovo inventario”.</p>
          )}
          {counts.data?.map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedId(c.id)}
              aria-current={selectedId === c.id ? 'true' : undefined}
              className={`w-full rounded px-2 py-1.5 text-left text-sm hover:bg-muted ${selectedId === c.id ? 'bg-muted' : ''}`}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs font-medium">{c.code}</span>
                <StatusBadge status={c.status} />
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {c.warehouse.name}
                {c.rootLocation ? ` · ${c.rootLocation.code}` : ' · tutto il magazzino'}
              </span>
              <span className="block text-xs text-muted-foreground">
                {c.status === 'APPLIED'
                  ? plural(c.differenceCount, 'rettifica', 'rettifiche')
                  : `Contati ${c.countedCount} di ${c.lineCount}`}
              </span>
            </button>
          ))}
        </nav>

        <div className="min-w-0 flex-1">
          {selectedId ? (
            <CountDetail key={selectedId} id={selectedId} canCount={canCount} canApply={canApply} />
          ) : (
            !counts.isLoading && <p className="text-sm text-muted-foreground">Seleziona o avvia un inventario.</p>
          )}
        </div>
      </div>

      {creating && (
        <NewCountModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSelectedId(id);
          }}
        />
      )}
    </div>
  );
}

// ── New session ───────────────────────────────────────────

function NewCountModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const qc = useQueryClient();
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: listWarehouses });
  const [warehouseId, setWarehouseId] = useState('');
  const [rootId, setRootId] = useState('');
  const [note, setNote] = useState('');
  const wh = warehouses.data?.find((w) => w.id === warehouseId) ?? warehouses.data?.[0];
  const mains = (wh?.locations ?? [])
    .filter((l) => !l.parentId)
    .sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));

  const create = useMutation({
    meta: { inlineError: true },
    mutationFn: () =>
      createStockCount({ warehouseId: wh!.id, rootLocationId: rootId || undefined, note: note.trim() || undefined }),
    onSuccess: (c) => {
      qc.invalidateQueries({ queryKey: ['stock-counts'] });
      qc.setQueryData(['stock-count', c.id], c);
      toast(`Inventario ${c.code} avviato: ${c.totals.lines} righe da contare`);
      onCreated(c.id);
    },
  });

  return (
    <Modal title="Nuovo inventario" onClose={onClose} size="sm">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (wh && !create.isPending) create.mutate();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Magazzino</span>
          <select
            className={ui.input}
            value={wh?.id ?? ''}
            onChange={(e) => {
              setWarehouseId(e.target.value);
              setRootId('');
            }}
          >
            {warehouses.data?.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Area da contare</span>
          <select className={ui.input} value={rootId} onChange={(e) => setRootId(e.target.value)}>
            <option value="">Tutto il magazzino</option>
            {mains.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code} e relativi slot
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Nota (facoltativa)</span>
          <input className={ui.input} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} placeholder="es. Inventario di fine anno" />
        </label>
        <p className="text-xs text-muted-foreground">
          Le giacenze attuali vengono fotografate come “attese”. Puoi continuare a movimentare durante il conteggio:
          all’applicazione la giacenza viene portata esattamente al valore contato.
        </p>
        {warehouses.isError && <p className="text-xs text-red-700 dark:text-red-400">{(warehouses.error as Error).message}</p>}
        {create.isError && (
          <p role="alert" className="text-xs text-red-700 dark:text-red-400">
            {(create.error as Error).message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary} onClick={onClose}>
            Chiudi
          </button>
          <button type="submit" className={ui.btnPrimary} disabled={!wh || create.isPending}>
            {create.isPending ? 'Avvio…' : 'Avvia inventario'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ── Session detail ────────────────────────────────────────

function CountDetail({ id, canCount, canApply }: { id: string; canCount: boolean; canApply: boolean }) {
  const qc = useQueryClient();
  const count = useQuery({ queryKey: ['stock-count', id], queryFn: () => getStockCount(id) });
  const [onlyUncounted, setOnlyUncounted] = useState(false);
  const [onlyDiff, setOnlyDiff] = useState(false);
  const [scan, setScan] = useState('');
  const [highlight, setHighlight] = useState<string | null>(null);
  const [confirmApply, setConfirmApply] = useState(false);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['stock-count', id] });
    qc.invalidateQueries({ queryKey: ['stock-counts'] });
  };

  const save = useMutation({
    mutationFn: (v: { lineId: string; counted: number | null }) => setStockCountLines(id, [v]),
    onSuccess: refresh,
    onError: (e) => {
      toast((e as Error).message, 'error');
      refresh();
    },
  });

  const cancel = useMutation({
    mutationFn: () => cancelStockCount(id),
    onSuccess: (c) => {
      refresh();
      toast(`Inventario ${c.code} annullato: nessuna giacenza modificata`);
    },
  });

  const lines = count.data?.lines;
  const visible = useMemo(
    () =>
      (lines ?? []).filter(
        (l) => (!onlyUncounted || l.counted == null) && (!onlyDiff || (l.difference != null && l.difference !== 0)),
      ),
    [lines, onlyUncounted, onlyDiff],
  );

  if (count.isError) return <p className="text-sm text-red-700 dark:text-red-400">Errore nel caricamento: {(count.error as Error).message}</p>;
  if (!count.data) return <p className="text-sm text-muted-foreground">Caricamento…</p>;
  const c = count.data;
  const open = c.status === 'OPEN';
  const editable = open && canCount;
  const pct = c.totals.lines ? Math.round((c.totals.counted / c.totals.lines) * 100) : 0;

  const focusLine = (lineId: string) => {
    setHighlight(lineId);
    const go = () => {
      const input = document.getElementById(`count-${lineId}`) as HTMLInputElement | null;
      if (!input) return false;
      document.getElementById(`row-${lineId}`)?.scrollIntoView({ block: 'nearest' });
      input.focus();
      input.select();
      return true;
    };
    // Focus synchronously when the row is on screen, so the next keystroke (fast
    // typing or a barcode scanner) lands in the right field; otherwise wait for
    // the re-render that lifts the filter hiding it.
    if (!go()) requestAnimationFrame(() => void go());
  };

  /** Scan/type an internal code (or a location code): jump to the matching line. */
  const onScan = () => {
    const q = scan.trim().toLowerCase();
    if (!q) return;
    const byCode = c.lines.filter((l) => l.internalCode.toLowerCase() === q);
    const byLocation = byCode.length ? [] : c.lines.filter((l) => l.locationCode.toLowerCase() === q);
    const matches = byCode.length ? byCode : byLocation;
    if (!matches.length) {
      toast(
        `Nessuna riga per “${scan.trim()}”.` + (editable ? ' Se il componente è qui, usa “Aggiungi componente trovato”.' : ''),
        'error',
      );
      return;
    }
    // Prefer a line still to count (same component may sit in several slots).
    const target = matches.find((l) => l.counted == null) ?? matches[0];
    if (!visible.some((l) => l.id === target.id)) {
      setOnlyUncounted(false);
      setOnlyDiff(false);
    }
    playSound('scan');
    setScan('');
    focusLine(target.id);
  };

  /** Enter in a count field → next visible line (fast keyboard counting). */
  const focusNext = (lineId: string) => {
    const i = visible.findIndex((l) => l.id === lineId);
    const next = visible[i + 1];
    if (next) focusLine(next.id);
  };

  const changing = c.lines.filter((l) => l.counted != null && l.difference != null && l.difference !== 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
            <span className="font-mono">{c.code}</span>
            <StatusBadge status={c.status} />
          </h2>
          <p className="text-sm text-muted-foreground">
            {c.warehouse.name} · {c.rootLocation ? `${c.rootLocation.code} e relativi slot` : 'tutto il magazzino'} · avviato il{' '}
            {fmtDateTime(c.createdAt)}
            {c.createdBy ? ` da ${c.createdBy}` : ''}
            {c.appliedAt ? ` · applicato il ${fmtDateTime(c.appliedAt)}` : ''}
          </p>
          {c.note && <p className="text-sm">{c.note}</p>}
        </div>
        {open && (
          <div className="flex flex-wrap gap-2">
            {canApply && (
              <>
                <button
                  type="button"
                  className={ui.btnPrimary}
                  disabled={c.totals.counted === 0}
                  title={c.totals.counted === 0 ? 'Conta almeno una riga prima di applicare' : undefined}
                  onClick={() => setConfirmApply(true)}
                >
                  Applica differenze
                </button>
                <button
                  type="button"
                  className={btnDanger}
                  disabled={cancel.isPending}
                  onClick={async () => {
                    if (await confirmDialog(`Annullare l'inventario ${c.code}? I conteggi inseriti verranno scartati e nessuna giacenza sarà modificata.`)) {
                      cancel.mutate();
                    }
                  }}
                >
                  Annulla inventario
                </button>
              </>
            )}
          </div>
        )}
      </div>

      <div className="space-y-1">
        <div className="flex flex-wrap justify-between gap-2 text-sm">
          <span aria-live="polite">
            Contati <strong>{c.totals.counted}</strong> di <strong>{c.totals.lines}</strong>
          </span>
          <span className="text-muted-foreground">
            {c.status === 'APPLIED'
              ? `${plural(c.totals.differences, 'riga rettificata', 'righe rettificate')} · saldo ${fmtDelta(c.totals.netDelta)}`
              : `${plural(c.totals.differences, 'differenza', 'differenze')} · saldo ${fmtDelta(c.totals.netDelta)}`}
          </span>
        </div>
        <div
          role="progressbar"
          aria-label="Avanzamento del conteggio"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          className="h-2 overflow-hidden rounded bg-muted"
        >
          <div className="h-full bg-primary transition-all" style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <form
          className="flex items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            onScan();
          }}
        >
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Vai al codice (scansione o digitazione)</span>
            <input
              className={`${ui.input} w-56 font-mono`}
              value={scan}
              onChange={(e) => setScan(e.target.value)}
              placeholder="Codice interno o ubicazione"
              autoComplete="off"
            />
          </label>
          <button type="submit" className={ui.btn} disabled={!scan.trim()}>
            Vai
          </button>
        </form>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyUncounted} onChange={(e) => setOnlyUncounted(e.target.checked)} />
          Solo non contati
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={onlyDiff} onChange={(e) => setOnlyDiff(e.target.checked)} />
          Solo differenze
        </label>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Righe dell'inventario {c.code}</caption>
          <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th scope="col" className="px-3 py-2">Ubicazione</th>
              <th scope="col" className="px-3 py-2">Codice</th>
              <th scope="col" className="px-3 py-2">Nome</th>
              <th scope="col" className="px-3 py-2 text-right">Attesi</th>
              {open && <th scope="col" className="px-3 py-2 text-right">Giacenza ora</th>}
              <th scope="col" className="px-3 py-2 text-right">Contati</th>
              <th scope="col" className="px-3 py-2 text-right">{c.status === 'APPLIED' ? 'Rettifica' : 'Differenza'}</th>
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 && (
              <tr>
                <td colSpan={open ? 7 : 6} className="px-3 py-6 text-center text-muted-foreground">
                  {c.lines.length === 0
                    ? 'Nessuna giacenza in quest’area. Aggiungi i componenti trovati qui sotto.'
                    : 'Nessuna riga con i filtri attuali.'}
                </td>
              </tr>
            )}
            {visible.map((l) => (
              <LineRow
                key={l.id}
                line={l}
                open={open}
                editable={editable}
                highlighted={highlight === l.id}
                onCommit={(counted) => save.mutate({ lineId: l.id, counted })}
                onNext={() => focusNext(l.id)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <p className="text-xs text-muted-foreground">
          La differenza è calcolata sulla giacenza attuale (“Giacenza ora”), che può cambiare se ci sono movimenti durante il
          conteggio. Le righe non contate restano invariate quando applichi.
        </p>
      )}

      {editable && <AddFoundForm count={c} onAdded={refresh} onFocusLine={focusLine} />}

      {confirmApply && (
        <ApplyModal
          count={c}
          changing={changing}
          onClose={() => setConfirmApply(false)}
          onApplied={() => {
            setConfirmApply(false);
            refresh();
            for (const key of STOCK_KEYS) qc.invalidateQueries({ queryKey: [key] });
          }}
        />
      )}
    </div>
  );
}

function LineRow({
  line: l,
  open,
  editable,
  highlighted,
  onCommit,
  onNext,
}: {
  line: StockCountLine;
  open: boolean;
  editable: boolean;
  highlighted: boolean;
  onCommit: (counted: number | null) => void;
  onNext: () => void;
}) {
  const moved = open && l.current !== l.expected;
  return (
    <tr id={`row-${l.id}`} className={`border-t border-border ${highlighted ? 'bg-primary/10' : 'hover:bg-muted/40'}`}>
      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{l.locationCode}</td>
      <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{l.internalCode}</td>
      <td className="px-3 py-1.5">
        {l.name}
        {l.componentDeleted && <span className="ml-2 text-xs text-red-700 dark:text-red-400">(eliminato)</span>}
        {l.reserved > 0 && open && (
          <span className="ml-2 text-xs text-muted-foreground">{fmtQty(l.reserved)} prenotati</span>
        )}
      </td>
      <td className="px-3 py-1.5 text-right font-mono">{fmtQty(l.expected)}</td>
      {open && (
        <td
          className={`px-3 py-1.5 text-right font-mono ${moved ? 'text-amber-700 dark:text-amber-400' : ''}`}
          title={moved ? 'Movimentato durante l’inventario' : undefined}
        >
          {fmtQty(l.current)}
          {moved && <span className="sr-only"> (movimentato durante l’inventario)</span>}
        </td>
      )}
      <td className="px-3 py-1.5 text-right">
        {editable ? (
          <CountInput
            id={`count-${l.id}`}
            value={l.counted}
            label={`Quantità contata di ${l.internalCode} in ${l.locationCode}`}
            onCommit={onCommit}
            onNext={onNext}
          />
        ) : (
          <span className="font-mono">{l.counted == null ? '—' : fmtQty(l.counted)}</span>
        )}
      </td>
      <td className="px-3 py-1.5 text-right font-mono">
        <Difference value={l.difference} />
      </td>
    </tr>
  );
}

function Difference({ value }: { value: number | null }) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  if (value === 0) return <span className="text-muted-foreground">0</span>;
  return (
    <span className={value > 0 ? 'font-medium text-green-700 dark:text-green-400' : 'font-medium text-red-700 dark:text-red-400'}>
      {fmtDelta(value)}
    </span>
  );
}

/**
 * Counted-quantity field: commits on blur or Enter (Enter also moves to the next
 * line), Escape reverts. Empty clears the count; invalid input is rejected.
 */
function CountInput({
  id,
  value,
  label,
  onCommit,
  onNext,
}: {
  id: string;
  value: number | null;
  label: string;
  onCommit: (v: number | null) => void;
  onNext: () => void;
}) {
  const shown = value == null ? '' : String(value);
  const [text, setText] = useState(shown);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => {
    setText(shown);
    setInvalid(false);
  }, [shown]);

  /** Returns false when the text isn't a valid quantity. */
  const commit = () => {
    const t = text.trim().replace(',', '.');
    if (t === '') {
      setInvalid(false);
      if (value != null) onCommit(null);
      return true;
    }
    const n = Number(t);
    if (!Number.isFinite(n) || n < 0) {
      setInvalid(true);
      return false;
    }
    setInvalid(false);
    if (n !== value) onCommit(Math.round(n * 10_000) / 10_000);
    return true;
  };

  return (
    <input
      id={id}
      inputMode="decimal"
      autoComplete="off"
      aria-label={label}
      aria-invalid={invalid || undefined}
      title={invalid ? 'Inserisci un numero maggiore o uguale a zero (vuoto = non contato)' : undefined}
      className={`${ui.input} w-24 text-right font-mono ${invalid ? 'border-red-500' : ''}`}
      value={text}
      placeholder="—"
      onChange={(e) => setText(e.target.value)}
      onBlur={() => {
        if (!commit()) toast(`${label}: valore non valido`, 'error');
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          if (commit()) onNext();
        } else if (e.key === 'Escape') {
          setText(shown);
          setInvalid(false);
        }
      }}
    />
  );
}

// ── Found item ────────────────────────────────────────────

function AddFoundForm({
  count,
  onAdded,
  onFocusLine,
}: {
  count: StockCountDetail;
  onAdded: () => void;
  onFocusLine: (lineId: string) => void;
}) {
  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: listWarehouses });
  const wh = warehouses.data?.find((w) => w.id === count.warehouse.id);
  const scope = scopeLocations(wh, count.rootLocation?.id ?? null);
  // Stock lives in slots; fall back to every location in scope if there are none.
  const slots = scope.filter((l) => l.parentId);
  const options = (slots.length ? slots : scope).sort((a, b) => a.code.localeCompare(b.code, 'it', { numeric: true }));

  const [component, setComponent] = useState<ComponentRow | null>(null);
  const [locationId, setLocationId] = useState('');
  const [qty, setQty] = useState('');
  const n = Number(qty.replace(',', '.'));
  const valid = !!component && !!locationId && qty.trim() !== '' && Number.isFinite(n) && n >= 0;

  const add = useMutation({
    meta: { inlineError: true },
    mutationFn: () => addStockCountLine(count.id, { componentId: component!.id, locationId, counted: n }),
    onSuccess: (d) => {
      const line = d.lines.find((l) => l.componentId === component!.id && l.locationId === locationId);
      toast(`${component!.internalCode} registrato in ${line?.locationCode ?? 'ubicazione'}: ${fmtQty(n)}`);
      setComponent(null);
      setQty('');
      onAdded();
      if (line) onFocusLine(line.id);
    },
  });

  return (
    <section aria-labelledby="found-title" className="space-y-3 rounded-lg border border-border p-4">
      <h3 id="found-title" className="text-sm font-semibold">
        Aggiungi componente trovato
      </h3>
      <p className="text-xs text-muted-foreground">
        Per un componente presente a scaffale ma non in elenco (giacenza attesa 0). Se è già in elenco per quell’ubicazione,
        il conteggio viene aggiornato.
      </p>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid && !add.isPending) add.mutate();
        }}
      >
        <div className="min-w-64 flex-1">
          <span className="text-xs text-muted-foreground">Componente</span>
          {component ? (
            <div className="flex items-center gap-2 rounded border border-border px-2 py-1.5 text-sm">
              <span className="font-mono text-xs">{component.internalCode}</span>
              <span className="truncate">{component.name}</span>
              <button type="button" className="ml-auto text-xs text-muted-foreground hover:underline" onClick={() => setComponent(null)}>
                cambia
              </button>
            </div>
          ) : (
            <ComponentSearch onPick={setComponent} placeholder="Cerca il componente trovato…" />
          )}
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Ubicazione</span>
          <select className={ui.input} value={locationId} onChange={(e) => setLocationId(e.target.value)}>
            <option value="">—</option>
            {options.map((l) => (
              <option key={l.id} value={l.id}>
                {l.code}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Quantità contata</span>
          <input className={`${ui.input} w-28 text-right font-mono`} inputMode="decimal" value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <button type="submit" className={ui.btnPrimary} disabled={!valid || add.isPending}>
          Aggiungi
        </button>
      </form>
      {add.isError && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-400">
          {(add.error as Error).message}
        </p>
      )}
    </section>
  );
}

// ── Apply confirmation ────────────────────────────────────

function ApplyModal({
  count,
  changing,
  onClose,
  onApplied,
}: {
  count: StockCountDetail;
  changing: StockCountLine[];
  onClose: () => void;
  onApplied: () => void;
}) {
  const uncounted = count.totals.lines - count.totals.counted;
  const net = changing.reduce((s, l) => s + (l.difference ?? 0), 0);
  const apply = useMutation({
    meta: { inlineError: true },
    mutationFn: () => applyStockCount(count.id),
    onSuccess: (r) => {
      toast(r.message);
      onApplied();
    },
  });

  return (
    <Modal title={`Applicare l'inventario ${count.code}?`} onClose={onClose} size="lg">
      <div className="space-y-3 text-sm">
        {changing.length === 0 ? (
          <p>Nessuna differenza: le giacenze contate coincidono con quelle attuali. L’inventario verrà chiuso senza rettifiche.</p>
        ) : (
          <>
            <p>
              {changing.length === 1 ? 'Verrà registrata ' : 'Verranno registrate '}<strong>{changing.length}</strong>{changing.length === 1 ? ' correzione' : ' correzioni'} (motivo “Inventario {count.code}”), saldo netto{' '}
              <strong>{fmtDelta(Math.round(net * 10_000) / 10_000)}</strong> pezzi.
            </p>
            <div className="max-h-72 overflow-auto rounded border border-border">
              <table className="w-full text-sm">
                <caption className="sr-only">Righe che cambiano</caption>
                <thead className="sticky top-0 bg-muted text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-1.5">Ubicazione</th>
                    <th scope="col" className="px-3 py-1.5">Componente</th>
                    <th scope="col" className="px-3 py-1.5 text-right">Da</th>
                    <th scope="col" className="px-3 py-1.5 text-right">A</th>
                    <th scope="col" className="px-3 py-1.5 text-right">Differenza</th>
                  </tr>
                </thead>
                <tbody>
                  {changing.map((l) => (
                    <tr key={l.id} className="border-t border-border">
                      <td className="px-3 py-1.5 font-mono text-xs">{l.locationCode}</td>
                      <td className="px-3 py-1.5">
                        <span className="font-mono text-xs">{l.internalCode}</span> {l.name}
                      </td>
                      <td className="px-3 py-1.5 text-right font-mono">{fmtQty(l.current)}</td>
                      <td className="px-3 py-1.5 text-right font-mono">{fmtQty(l.counted ?? 0)}</td>
                      <td className="px-3 py-1.5 text-right font-mono">
                        <Difference value={l.difference} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {uncounted > 0 && (
          <p className="text-muted-foreground">
            {uncounted} {uncounted === 1 ? 'riga non contata resterà invariata' : 'righe non contate resteranno invariate'}.
          </p>
        )}
        <p className="text-xs text-muted-foreground">
          L’operazione è atomica: se una riga non può essere applicata (es. quantità contata inferiore a quella prenotata) non
          viene modificato nulla. Dopo l’applicazione l’inventario non è più modificabile.
        </p>
        {apply.isError && (
          <p role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2 text-red-700 dark:text-red-300">
            {(apply.error as Error).message}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary} onClick={onClose}>
            Indietro
          </button>
          <button type="button" className={ui.btnPrimary} disabled={apply.isPending} onClick={() => apply.mutate()}>
            {apply.isPending ? 'Applicazione…' : 'Applica differenze'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
