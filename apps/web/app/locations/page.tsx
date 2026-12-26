'use client';

import { Field } from '@/components/field';
import {
  createLocation,
  createSlots,
  createWarehouse,
  deleteLocation,
  deleteWarehouse,
  getLocationTree,
  getMe,
  listWarehouses,
  updateLocation,
  updateWarehouse,
  type LocationKind,
  type LocationNode,
  type WarehouseWithLocations,
} from '@/lib/api';
import { confirmDialog, toast } from '@/components/ui-dialogs';
import { LocationContentsPanel, locationContentsQuery } from '@/components/location-contents';
import { LabelPreviewModal } from '@/components/label-preview';
import { Modal as SharedModal } from '@/components/modal';
import { QrIcon } from '@/components/label-button';
import { playSound } from '@/lib/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useRef, useState } from 'react';

const KIND_LABEL: Record<LocationKind, string> = {
  zone: 'Zona',
  shelf: 'Scaffale',
  cabinet: 'Armadio',
  drawer: 'Cassetto',
  container: 'Contenitore',
  box: 'Slot',
};
// Kinds offered for a main location (a slot is always a "box").
const MAIN_KINDS: LocationKind[] = ['drawer', 'cabinet', 'shelf', 'container', 'zone'];
const MAX_SLOTS = 100; // at once, as in the API
const inp = 'rounded border border-border bg-background px-2 py-1.5 text-sm';

type LocModal =
  | { mode: 'create-main' }
  | { mode: 'create-slot'; parent: LocationNode }
  | { mode: 'edit'; node: LocationNode; isSlot: boolean };
type WhModal = { mode: 'create' } | { mode: 'edit'; wh: WarehouseWithLocations };

// useSearchParams needs a Suspense boundary in the App Router.
export default function LocationsRoute() {
  return (
    <Suspense fallback={null}>
      <LocationsPage />
    </Suspense>
  );
}

const OPEN_KEY = 'openLocations';

/** Which main locations show their slots: closed at first, then as left on this PC. */
function useOpenLocations() {
  const [open, setOpen] = useState<Set<string>>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]');
      return new Set(Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []);
    } catch {
      return new Set(); // no storage (server render) or unreadable value
    }
  });
  const set = (ids: string[], isOpen: boolean) => {
    const next = new Set(open);
    for (const id of ids) {
      if (isOpen) next.add(id);
      else next.delete(id);
    }
    setOpen(next);
    try {
      localStorage.setItem(OPEN_KEY, JSON.stringify([...next]));
    } catch {
      /* not remembered, still works */
    }
  };
  return { open, set };
}

function LocationsPage() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: getMe });
  const canWrite = me.data?.role === 'SUPER_ADMIN' || me.data?.role === 'WAREHOUSE_MANAGER';

  const warehouses = useQuery({ queryKey: ['warehouses'], queryFn: listWarehouses });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = warehouses.data?.find((w) => w.id === selectedId) ?? null;

  useEffect(() => {
    if (!selectedId && warehouses.data?.length) setSelectedId(warehouses.data[0].id);
  }, [warehouses.data, selectedId]);

  const tree = useQuery({
    queryKey: ['location-tree', selectedId],
    queryFn: () => getLocationTree(selectedId!),
    enabled: !!selectedId,
  });

  const slots = useOpenLocations();
  const withSlots = (tree.data ?? []).filter((n) => n.children.length > 0).map((n) => n.id);
  const allOpen = withSlots.every((id) => slots.open.has(id));

  const refreshWarehouses = () => qc.invalidateQueries({ queryKey: ['warehouses'] });
  const refreshTree = () => qc.invalidateQueries({ queryKey: ['location-tree', selectedId] });

  // The location whose contents are shown lives in the URL, so that coming back
  // from a component finds it again (and Componenti can link to it).
  const router = useRouter();
  const openCode = useSearchParams().get('code');
  const showContents = (code: string | null) =>
    router.replace(code ? `/locations?code=${encodeURIComponent(code)}` : '/locations', { scroll: false });

  // USB/keyboard-wedge scanner (or typing): the code, then Enter.
  async function onScan(input: HTMLInputElement) {
    const code = input.value.trim();
    if (!code) return;
    input.value = '';
    try {
      const found = await qc.fetchQuery(locationContentsQuery(code));
      if (found.length === 0) {
        playSound('error');
        toast(`Nessuna ubicazione con codice “${code}”.`, 'error');
        return;
      }
      playSound('scan');
      showContents(code);
    } catch (e) {
      playSound('error');
      toast((e as Error).message, 'error');
    }
  }

  const [whModal, setWhModal] = useState<WhModal | null>(null);
  const [locModal, setLocModal] = useState<LocModal | null>(null);

  const delWh = useMutation({
    mutationFn: (id: string) => deleteWarehouse(id),
    onSuccess: () => { playSound('remove'); setSelectedId(null); refreshWarehouses(); },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const delLoc = useMutation({
    mutationFn: (id: string) => deleteLocation(id),
    onSuccess: () => { playSound('remove'); refreshTree(); refreshWarehouses(); },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  // Single-site is the common case: auto-provision one warehouse so the user
  // never has to think about it, and keep multi-warehouse as an advanced option.
  const createDefault = useMutation({
    meta: { silent: true }, // by itself, at the first start
    mutationFn: () => createWarehouse({ code: 'WH1', name: 'Magazzino principale' }),
    onSuccess: (w) => { refreshWarehouses(); setSelectedId(w.id); },
  });
  const autoTried = useRef(false);
  useEffect(() => {
    if (!autoTried.current && canWrite && warehouses.isSuccess && warehouses.data.length === 0) {
      autoTried.current = true;
      createDefault.mutate();
    }
  }, [warehouses.isSuccess, warehouses.data, canWrite]); // eslint-disable-line react-hooks/exhaustive-deps

  // Hide the warehouses column when there's a single warehouse (the common case),
  // unless the user opens the advanced "Gestisci magazzini" panel.
  const count = warehouses.data?.length ?? 0;
  const [advanced, setAdvanced] = useState(false);
  const showWhColumn = count > 1 || advanced;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Ubicazioni</h1>
        <div className="flex items-center gap-3">
          {!canWrite && <span className="text-xs text-muted-foreground">Sola lettura (serve ruolo Responsabile Magazzino)</span>}
          <input
            onKeyDown={(e) => { if (e.key === 'Enter') void onScan(e.currentTarget); }}
            placeholder="⌖ Scansiona o scrivi un codice (A-01-3)"
            aria-label="Scansiona ubicazione"
            title="Scanner USB: inquadra il QR di uno slot per vedere i componenti che contiene"
            className="w-72 rounded-md border border-border bg-background px-3 py-2 text-sm"
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Ubicazione principale nel formato <span className="font-mono">A-01</span> (lettera + due cifre); al suo interno gli slot
        <span className="font-mono"> A-01-1</span>, <span className="font-mono">A-01-2</span>… dove l’ultima cifra è lo slot.
        Scansiona il QR di uno slot, o premi Contenuto, per vedere i componenti che ci sono dentro.
      </p>

      {openCode && <LocationContentsPanel code={openCode} onClose={() => showContents(null)} />}

      <div className={showWhColumn ? 'grid grid-cols-1 gap-6 md:grid-cols-[280px_1fr]' : ''}>
        {/* Warehouses column — shown only with multiple warehouses or in advanced mode */}
        {showWhColumn && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase text-muted-foreground">Magazzini</h2>
            <div className="flex gap-1">
              {canWrite && (
                <button onClick={() => setWhModal({ mode: 'create' })} className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">+ Nuovo</button>
              )}
              {count <= 1 && (
                <button onClick={() => setAdvanced(false)} data-sound="close" className="rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">Nascondi</button>
              )}
            </div>
          </div>
          <div className="space-y-1">
            {warehouses.data?.map((w) => (
              <div
                key={w.id}
                className={`flex items-center justify-between rounded-md border px-3 py-2 ${selectedId === w.id ? 'border-primary bg-muted' : 'border-border'}`}
              >
                <button onClick={() => setSelectedId(w.id)} className="flex-1 text-left">
                  <div className="text-sm font-medium">{w.name}</div>
                  <div className="text-xs text-muted-foreground">{w.code} · {w._count?.locations ?? w.locations.length} ubicazioni</div>
                </button>
                {canWrite && (
                  <div className="flex gap-1">
                    <button onClick={() => setWhModal({ mode: 'edit', wh: w })} className="rounded border border-border px-2 py-0.5 text-xs hover:bg-muted">Modifica</button>
                    <button onClick={async () => { if (await confirmDialog(`Eliminare il magazzino "${w.name}"?`)) delWh.mutate(w.id); }} className="rounded border border-border px-2 py-0.5 text-xs text-red-600 hover:bg-muted">Elimina</button>
                  </div>
                )}
              </div>
            ))}
            {warehouses.data?.length === 0 && <p className="text-xs text-muted-foreground">Nessun magazzino.</p>}
          </div>
        </section>
        )}

        {/* Location tree */}
        <section className="max-w-4xl space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase text-muted-foreground">
              Struttura {selected ? `· ${selected.name}` : ''}
            </h2>
            <div className="flex items-center gap-2">
              {withSlots.length > 1 && (
                <button onClick={() => slots.set(withSlots, !allOpen)} className="text-xs text-muted-foreground hover:text-foreground hover:underline">
                  {allOpen ? 'Chiudi tutti' : 'Apri tutti'}
                </button>
              )}
              {!showWhColumn && (
                <button onClick={() => setAdvanced(true)} className="text-xs text-muted-foreground hover:text-foreground hover:underline">Gestisci magazzini</button>
              )}
              {canWrite && selected && (
                <button onClick={() => setLocModal({ mode: 'create-main' })} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted">+ Ubicazione principale</button>
              )}
            </div>
          </div>

          {!selected ? (
            <p className="text-sm text-muted-foreground">Seleziona un magazzino.</p>
          ) : tree.isLoading ? (
            <p className="text-sm text-muted-foreground">Caricamento…</p>
          ) : tree.data?.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nessuna ubicazione. Aggiungine una principale (es. A-01).</p>
          ) : (
            <ul className="space-y-1">
              {tree.data?.map((n) => (
                <LocationRow
                  key={n.id}
                  node={n}
                  depth={0}
                  open={slots.open.has(n.id)}
                  onToggle={() => slots.set([n.id], !slots.open.has(n.id))}
                  canWrite={canWrite}
                  onContents={showContents}
                  onAddSlot={(parent) => setLocModal({ mode: 'create-slot', parent })}
                  onEdit={(node, isSlot) => setLocModal({ mode: 'edit', node, isSlot })}
                  onDelete={async (id, code) => { if (await confirmDialog(`Eliminare l'ubicazione "${code}"?`)) delLoc.mutate(id); }}
                />
              ))}
            </ul>
          )}
        </section>
      </div>

      {whModal && (
        <WarehouseModal
          modal={whModal}
          onClose={() => setWhModal(null)}
          onSaved={(w) => { refreshWarehouses(); if (w) setSelectedId(w.id); setWhModal(null); }}
        />
      )}
      {locModal && selectedId && (
        <LocationModal
          modal={locModal}
          warehouseId={selectedId}
          onClose={() => setLocModal(null)}
          onSaved={() => {
            // Show the slots just added, even in a closed location.
            if (locModal.mode === 'create-slot') slots.set([locModal.parent.id], true);
            refreshTree(); refreshWarehouses(); setLocModal(null);
          }}
        />
      )}
    </div>
  );
}

function LocationRow({
  node,
  depth,
  open = false,
  onToggle,
  canWrite,
  onContents,
  onAddSlot,
  onEdit,
  onDelete,
}: {
  node: LocationNode;
  depth: number;
  /** Main locations: whether the slots are shown, and how to change it. */
  open?: boolean;
  onToggle?: () => void;
  canWrite: boolean;
  onContents: (code: string) => void;
  onAddSlot: (parent: LocationNode) => void;
  onEdit: (node: LocationNode, isSlot: boolean) => void;
  onDelete: (id: string, code: string) => void;
}) {
  const isSlot = depth > 0;
  const hasSlots = !isSlot && node.children.length > 0;
  const [labelOpen, setLabelOpen] = useState(false);
  return (
    <li>
      <div
        className="flex items-center justify-between rounded-md border border-border px-3 py-1.5"
        style={{ marginLeft: depth * 16 }}
      >
        <div className="flex items-center gap-2 text-sm">
          {hasSlots ? (
            <button
              onClick={onToggle}
              aria-expanded={open}
              aria-label={`Slot di ${node.code}`}
              title={open ? 'Chiudi gli slot' : 'Apri gli slot'}
              className="-ml-1 flex items-center gap-1.5 rounded px-1 py-0.5 hover:bg-muted"
            >
              <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`text-muted-foreground transition-transform ${open ? 'rotate-90' : ''}`}>
                <path d="M6 3.5 10.5 8 6 12.5" />
              </svg>
              <span className="font-mono">{node.code}</span>
            </button>
          ) : (
            // Without slots, keep the code aligned with the locations that have them.
            <span className={`font-mono ${isSlot ? '' : 'pl-5 pr-1'}`}>{node.code}</span>
          )}
          <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">{isSlot ? 'Slot' : KIND_LABEL[node.kind as LocationKind] ?? node.kind}</span>
          {hasSlots && <span className="text-[11px] text-muted-foreground">{node.children.length} slot</span>}
          {node.barcode && <span className="text-[11px] text-muted-foreground">Barcode: {node.barcode}</span>}
        </div>
        <div className="flex gap-1 text-xs">
          {/* Slots get a QR label; root locations get a text-only "A-01" label. */}
          {canWrite && !isSlot && (
            <button onClick={() => onAddSlot(node)} className="rounded border border-border px-2 py-0.5 hover:bg-muted">+ Slot</button>
          )}
          <button onClick={() => onContents(node.code)} className="rounded border border-border px-2 py-0.5 hover:bg-muted">Contenuto</button>
          <button
            onClick={() => setLabelOpen(true)}
            className="inline-flex items-center gap-1.5 rounded border border-border px-2 py-0.5 hover:bg-muted"
            title={isSlot ? 'Anteprima etichetta QR (50×30)' : 'Anteprima etichetta testo (50×30)'}
          >
            Etichetta
            <QrIcon />
          </button>
          {labelOpen && (
            <LabelPreviewModal
              spec={{ code: node.code, qr: isSlot, name: isSlot ? undefined : (KIND_LABEL[node.kind as LocationKind] ?? node.kind) }}
              onClose={() => setLabelOpen(false)}
            />
          )}
          {canWrite && (
            <>
              <button onClick={() => onEdit(node, isSlot)} className="rounded border border-border px-2 py-0.5 hover:bg-muted">Modifica</button>
              <button onClick={() => onDelete(node.id, node.code)} className="rounded border border-border px-2 py-0.5 text-red-600 hover:bg-muted">Elimina</button>
            </>
          )}
        </div>
      </div>
      {hasSlots && open && (
        <ul className="mt-1 space-y-1">
          {node.children.map((c) => (
            <LocationRow key={c.id} node={c} depth={depth + 1} canWrite={canWrite} onContents={onContents} onAddSlot={onAddSlot} onEdit={onEdit} onDelete={onDelete} />
          ))}
        </ul>
      )}
    </li>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <SharedModal title={title} onClose={onClose} size="sm">
      {children}
    </SharedModal>
  );
}

function WarehouseModal({
  modal,
  onClose,
  onSaved,
}: {
  modal: WhModal;
  onClose: () => void;
  onSaved: (w?: WarehouseWithLocations) => void;
}) {
  const existing = modal.mode === 'edit' ? modal.wh : null;
  const [code, setCode] = useState(existing?.code ?? '');
  const [name, setName] = useState(existing?.name ?? '');
  const [address, setAddress] = useState(existing?.address ?? '');

  const save = useMutation({
    mutationFn: () =>
      existing
        ? updateWarehouse(existing.id, { code, name, address: address || undefined })
        : createWarehouse({ code, name, address: address || undefined }),
    onSuccess: (w) => onSaved(w),
    onError: (e) => toast((e as Error).message, 'error'),
  });

  return (
    <Modal title={existing ? 'Modifica magazzino' : 'Nuovo magazzino'} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (code && name) save.mutate(); }} className="space-y-3">
        <Field label="Codice" hint="Una sigla breve e unica per questo magazzino, es. WH1 o LAB.">
          <input className={`${inp} w-full`} placeholder="es. WH1" value={code} onChange={(e) => setCode(e.target.value)} />
        </Field>
        <Field label="Nome" hint="Il nome con cui lo scegli negli elenchi, es. Laboratorio.">
          <input className={`${inp} w-full`} placeholder="es. Laboratorio" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Indirizzo (opzionale)">
          <input className={`${inp} w-full`} value={address ?? ''} onChange={(e) => setAddress(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} data-sound="close" className="rounded-md border border-border px-4 py-2 text-sm">Annulla</button>
          <button type="submit" disabled={!code || !name || save.isPending} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {save.isPending ? '…' : 'Salva'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/** The number after the highest slot, as the API assigns it. */
const nextSlot = (parent: LocationNode) =>
  Math.max(0, ...parent.children.map((c) => Number(c.code.match(/-(\d+)$/)?.[1] ?? 0))) + 1;

function LocationModal({
  modal,
  warehouseId,
  onClose,
  onSaved,
}: {
  modal: LocModal;
  warehouseId: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isSlot = modal.mode === 'create-slot' || (modal.mode === 'edit' && modal.isSlot);
  const existing = modal.mode === 'edit' ? modal.node : null;

  const [code, setCode] = useState(existing && !isSlot ? existing.code : '');
  const [kind, setKind] = useState<LocationKind>(existing ? (existing.kind as LocationKind) : isSlot ? 'box' : 'drawer');
  const [slot, setSlot] = useState('');
  const [count, setCount] = useState('1');
  const slots = Number(count);
  const slotsOk = Number.isInteger(slots) && slots >= 1 && slots <= MAX_SLOTS;
  const [barcode, setBarcode] = useState(existing?.barcode ?? '');

  const save = useMutation({
    mutationFn: async (): Promise<unknown> => {
      if (modal.mode === 'edit') {
        return updateLocation(modal.node.id, isSlot ? { kind, barcode: barcode || undefined } : { code, kind, barcode: barcode || undefined });
      }
      if (modal.mode === 'create-slot') {
        const first = slot ? Number(slot) : undefined;
        if (slots > 1) {
          const created = await createSlots({ warehouseId, parentId: modal.parent.id, count: slots, slot: first });
          toast(`Creati ${created.length} slot: da ${created[0].code} a ${created[created.length - 1].code}`);
          return created;
        }
        return createLocation({
          warehouseId,
          parentId: modal.parent.id,
          kind: 'box',
          slot: first,
          barcode: barcode || undefined,
        });
      }
      // create-main
      return createLocation({ warehouseId, kind, code, barcode: barcode || undefined });
    },
    onSuccess: onSaved,
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const title =
    modal.mode === 'create-slot'
      ? `Nuovi slot in ${modal.parent.code}`
      : modal.mode === 'edit'
        ? isSlot ? 'Modifica slot' : 'Modifica ubicazione'
        : 'Nuova ubicazione principale';

  const firstSlot = modal.mode === 'create-slot' ? Number(slot) || nextSlot(modal.parent) : 0;
  // A barcode belongs to a single location.
  const withBarcode = modal.mode !== 'create-slot' || slots === 1;
  const canSave = modal.mode === 'create-slot' ? slotsOk : isSlot || !!code;

  return (
    <Modal title={title} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); if (canSave) save.mutate(); }} className="space-y-3">
        {modal.mode === 'create-slot' ? (
          <>
            <p className="text-xs text-muted-foreground">
              {!slotsOk ? (
                <>Scrivi un numero di slot da 1 a {MAX_SLOTS}.</>
              ) : slots === 1 ? (
                <>Verrà creato lo slot <span className="font-mono">{modal.parent.code}-{firstSlot}</span>.</>
              ) : (
                <>
                  Verranno creati {slots} slot: da <span className="font-mono">{modal.parent.code}-{firstSlot}</span> a{' '}
                  <span className="font-mono">{modal.parent.code}-{firstSlot + slots - 1}</span>.
                </>
              )}
            </p>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Quanti slot" hint="Per crearne più di uno in una volta, con numeri progressivi: es. 10 se prepari 10 buste.">
                <input className={`${inp} w-full`} type="number" min={1} max={MAX_SLOTS} step={1} value={count} onChange={(e) => setCount(e.target.value)} onFocus={(e) => e.target.select()} autoFocus />
              </Field>
              <Field label="Dal numero (opzionale)" hint="Lo slot è il singolo scomparto in cui metti i componenti, es. una busta o una vaschetta del cassetto. Lascia vuoto per continuare dall’ultimo.">
                <input className={`${inp} w-full`} type="number" min={1} step={1} placeholder={String(nextSlot(modal.parent))} value={slot} onChange={(e) => setSlot(e.target.value)} />
              </Field>
            </div>
          </>
        ) : isSlot ? (
          <p className="text-xs text-muted-foreground">
            Codice slot: <span className="font-mono">{existing?.code}</span> (non modificabile).
          </p>
        ) : (
          <>
            <Field label="Codice (formato A-01)" hint="Una o più lettere, un trattino e due cifre. Per esempio la lettera indica lo scaffale e il numero il cassetto: A-01, A-02, B-01. Gli slot aggiungono un numero: A-01-3.">
              <input className={`${inp} w-full font-mono`} placeholder="es. A-01" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} autoFocus />
            </Field>
            <Field label="Tipo" hint="Che cos’è fisicamente. È solo una descrizione: compare nell’elenco e sull’etichetta.">
              <select className={`${inp} w-full`} value={kind} onChange={(e) => setKind(e.target.value as LocationKind)}>
                {MAIN_KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
              </select>
            </Field>
          </>
        )}
        {withBarcode && <Field label="Barcode (opzionale)" hint="Il codice a barre già presente sul contenitore, se ne ha uno. Puoi scansionarlo in Ubicazioni al posto del QR; puoi lasciarlo vuoto.">
          <input className={`${inp} w-full`} value={barcode ?? ''} onChange={(e) => setBarcode(e.target.value)} />
        </Field>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} data-sound="close" className="rounded-md border border-border px-4 py-2 text-sm">Annulla</button>
          <button type="submit" disabled={!canSave || save.isPending} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
            {save.isPending ? '…' : modal.mode === 'create-slot' && slotsOk && slots > 1 ? `Crea ${slots} slot` : 'Salva'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
