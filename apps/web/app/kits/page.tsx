'use client';

import { ComponentSearch } from '@/components/component-search';
import { Modal } from '@/components/modal';
import { confirmDialog, toast } from '@/components/ui-dialogs';
import { getBom, getMe } from '@/lib/api';
import {
  buildKit,
  createKit,
  createKitFromBom,
  deleteKit,
  getKit,
  listKits,
  replaceKitLines,
  updateKit,
  type KitDetail,
  type KitLineInput,
} from '@/lib/api-kits';
import { playSound } from '@/lib/sound';
import { ui } from '@/lib/ui';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useRouter, useSearchParams } from 'next/navigation';
import { Suspense, useEffect, useState } from 'react';

/** Editable line in the kit editor (quantity kept as text while typing). */
interface DraftLine {
  componentId: string;
  internalCode: string;
  name: string;
  quantity: string;
}

const fmtQty = (n: number) => n.toLocaleString('it-IT', { maximumFractionDigits: 4 });

/** "Scheda alimentatore" → "KIT-SCHEDA-ALIMENTATORE". */
function kitCodeFromName(name: string): string {
  const slug = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug ? `KIT-${slug}` : '';
}

function draftToInput(lines: DraftLine[]): KitLineInput[] | null {
  const out: KitLineInput[] = [];
  for (const l of lines) {
    const q = Number(l.quantity.replace(',', '.'));
    if (!Number.isFinite(q) || q <= 0) return null;
    out.push({ componentId: l.componentId, quantity: q });
  }
  return out;
}

/** After a build, quantities/alerts change across the app. */
function refreshAfterBuild(qc: QueryClient) {
  for (const key of ['kits', 'kit', 'stock', 'movements', 'dashboard', 'components', 'recent-movements', 'notifications', 'bom']) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

// useSearchParams needs a Suspense boundary in the App Router.
export default function KitsPage() {
  return (
    <Suspense fallback={null}>
      <KitsPageInner />
    </Suspense>
  );
}

function KitsPageInner() {
  const qc = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const fromBomId = searchParams.get('fromBom');
  const me = useQuery({ queryKey: ['me'], queryFn: getMe });
  const role = me.data?.role;
  const canWrite = role === 'SUPER_ADMIN' || role === 'WAREHOUSE_MANAGER' || role === 'TECHNICIAN';
  const canDelete = role === 'SUPER_ADMIN' || role === 'WAREHOUSE_MANAGER';

  const { data: kits = [], isLoading, isError, error } = useQuery({ queryKey: ['kits'], queryFn: listKits });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold">Kit</h1>
        {canWrite && (
          <button className={ui.btnPrimary} onClick={() => setCreating(true)}>
            + Nuovo kit
          </button>
        )}
      </div>

      <p className="max-w-3xl rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
        Un <strong className="text-foreground">kit</strong> è un insieme di componenti che{' '}
        <strong className="text-foreground">assembli dal magazzino</strong>: assemblarlo{' '}
        <strong className="text-foreground">preleva</strong> i componenti da un&apos;ubicazione (scarico).
        Una <strong className="text-foreground">BOM</strong> invece elenca cosa serve a un progetto e ne verifica
        la disponibilità, senza toccare le giacenze.
      </p>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Codice</th>
                <th className="px-3 py-2">Nome</th>
                <th className="px-3 py-2 text-right">Comp.</th>
                <th className="px-3 py-2 text-right" title="Quanti kit puoi assemblare nell'ubicazione più fornita">
                  Assemblabili
                </th>
              </tr>
            </thead>
            <tbody>
              {kits.map((k) => (
                <tr
                  key={k.id}
                  className={`border-t border-border hover:bg-muted/40 ${selectedId === k.id ? 'bg-muted' : ''}`}
                >
                  <td className="px-3 py-2">
                    <button
                      className="font-mono text-xs underline-offset-2 hover:underline"
                      onClick={() => setSelectedId(k.id)}
                      aria-label={`Apri kit ${k.code}`}
                      aria-pressed={selectedId === k.id}
                    >
                      {k.code}
                    </button>
                  </td>
                  <td className="px-3 py-2">{k.name}</td>
                  <td className="px-3 py-2 text-right font-mono">{k.lineCount}</td>
                  <td className="px-3 py-2 text-right">
                    {k.blocked ? (
                      <span className="rounded bg-red-500/15 px-2 py-0.5 text-xs text-red-700 dark:text-red-400">bloccato</span>
                    ) : k.maxBuildable > 0 ? (
                      <span className="font-mono">
                        {k.maxBuildable}
                        <span className="ml-1 text-xs text-muted-foreground">in {k.bestLocationCode}</span>
                      </span>
                    ) : (
                      <span className="text-xs text-muted-foreground">0</span>
                    )}
                  </td>
                </tr>
              ))}
              {isLoading && (
                <tr><td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">Caricamento…</td></tr>
              )}
              {isError && (
                <tr><td colSpan={4} className="px-3 py-4 text-center text-red-600">{(error as Error).message}</td></tr>
              )}
              {!isLoading && !isError && kits.length === 0 && (
                <tr>
                  <td colSpan={4} className="px-3 py-4 text-center text-muted-foreground">
                    Nessun kit. Creane uno da zero o da una BOM (pulsante «Crea kit» nella pagina BOM).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <div>
          {selectedId ? (
            <KitDetailView
              key={selectedId}
              id={selectedId}
              canWrite={canWrite}
              canDelete={canDelete}
              onDeleted={() => setSelectedId(null)}
            />
          ) : (
            <p className="text-sm text-muted-foreground">Seleziona un kit per vederne i componenti e assemblarlo.</p>
          )}
        </div>
      </div>

      {creating && (
        <NewKitModal
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            qc.invalidateQueries({ queryKey: ['kits'] });
            setSelectedId(id);
          }}
        />
      )}
      {fromBomId && canWrite && (
        <FromBomModal
          bomId={fromBomId}
          onClose={() => router.replace('/kits')}
          onCreated={(id) => {
            router.replace('/kits');
            qc.invalidateQueries({ queryKey: ['kits'] });
            setSelectedId(id);
          }}
        />
      )}
    </div>
  );
}

/** Lines editor shared by "Nuovo kit" and "Modifica componenti". */
function LinesEditor({ lines, onChange }: { lines: DraftLine[]; onChange: (l: DraftLine[]) => void }) {
  return (
    <div className="space-y-2">
      <ComponentSearch
        placeholder="Aggiungi componente (codice, nome, MPN)…"
        onPick={(c) => {
          if (lines.some((l) => l.componentId === c.id)) {
            toast(`${c.internalCode} è già nel kit: modifica la quantità.`);
            return;
          }
          onChange([...lines, { componentId: c.id, internalCode: c.internalCode, name: c.name, quantity: '1' }]);
        }}
      />
      <div className="overflow-x-auto rounded border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-2 py-1.5">Componente</th>
              <th className="w-28 px-2 py-1.5">Q.tà per kit</th>
              <th className="w-10 px-2 py-1.5"><span className="sr-only">Azioni</span></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const q = Number(l.quantity.replace(',', '.'));
              const invalid = !Number.isFinite(q) || q <= 0;
              return (
                <tr key={l.componentId} className="border-t border-border">
                  <td className="px-2 py-1.5">
                    <span className="font-mono text-xs">{l.internalCode}</span> {l.name}
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      className={`${ui.input} w-24 ${invalid ? 'border-red-500' : ''}`}
                      inputMode="decimal"
                      value={l.quantity}
                      aria-label={`Quantità per kit di ${l.internalCode}`}
                      aria-invalid={invalid}
                      onChange={(e) => onChange(lines.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <button
                      type="button"
                      className={ui.btnLinkDanger}
                      aria-label={`Rimuovi ${l.internalCode}`}
                      onClick={() => onChange(lines.filter((_, j) => j !== i))}
                    >
                      Rimuovi
                    </button>
                  </td>
                </tr>
              );
            })}
            {lines.length === 0 && (
              <tr><td colSpan={3} className="px-2 py-3 text-center text-xs text-muted-foreground">Nessun componente. Cercane uno qui sopra.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NewKitModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [codeTouched, setCodeTouched] = useState(false);
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([]);
  useEffect(() => {
    if (!codeTouched) setCode(kitCodeFromName(name));
  }, [name, codeTouched]);

  const input = draftToInput(lines);
  const create = useMutation({
    meta: { inlineError: true },
    mutationFn: () => createKit({ code: code.trim(), name: name.trim(), notes: notes.trim() || undefined, lines: input ?? [] }),
    onSuccess: (k) => {
      playSound('success');
      toast(`Kit ${code.trim()} creato`);
      onCreated(k.id);
    },
    onError: () => playSound('error'),
  });
  const valid = code.trim() && name.trim() && lines.length > 0 && input !== null;

  return (
    <Modal title="Nuovo kit" onClose={onClose} size="lg">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) create.mutate();
        }}
      >
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Nome</span>
            <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} placeholder="Kit riparazione alimentatore" autoFocus />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Codice (automatico, modificabile)</span>
            <input className={ui.input} value={code} onChange={(e) => { setCode(e.target.value); setCodeTouched(true); }} placeholder="KIT-001" />
          </label>
        </div>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Note (facoltative)</span>
          <input className={ui.input} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        <LinesEditor lines={lines} onChange={setLines} />
        {create.isError && <p role="alert" className="text-sm text-red-600">{(create.error as Error).message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary} onClick={onClose}>Annulla</button>
          <button type="submit" className={ui.btnPrimary} disabled={!valid || create.isPending}>
            {create.isPending ? 'Creazione…' : 'Crea kit'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

function FromBomModal({ bomId, onClose, onCreated }: { bomId: string; onClose: () => void; onCreated: (id: string) => void }) {
  const bom = useQuery({ queryKey: ['bom', bomId], queryFn: () => getBom(bomId) });
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  useEffect(() => {
    if (bom.data) {
      setName(bom.data.name);
      setCode(kitCodeFromName(bom.data.name));
    }
  }, [bom.data]);
  const create = useMutation({
    meta: { inlineError: true },
    mutationFn: () => createKitFromBom(bomId, { code: code.trim(), name: name.trim() }),
    onSuccess: (r) => {
      playSound('success');
      toast(
        r.skipped.length
          ? `Kit ${r.kit.code} creato. Righe escluse: ${r.skipped.map((s) => `${s.reference ?? s.rawMpn ?? '?'} (${s.reason})`).join('; ')}`
          : `Kit ${r.kit.code} creato`,
      );
      onCreated(r.kit.id);
    },
    onError: () => playSound('error'),
  });
  const unmatched = bom.data?.lines.filter((l) => !l.component).length ?? 0;

  return (
    <Modal title="Crea kit da BOM" onClose={onClose}>
      {bom.isError ? (
        <p role="alert" className="text-sm text-red-600">{(bom.error as Error).message}</p>
      ) : !bom.data ? (
        <p className="text-sm text-muted-foreground">Caricamento…</p>
      ) : (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (code.trim() && name.trim()) create.mutate();
          }}
        >
          <p className="text-sm text-muted-foreground">
            Dalla BOM <span className="font-mono">{bom.data.code}</span> v{bom.data.version}: {bom.data.lines.length} righe
            {unmatched > 0 && <>, di cui {unmatched} non associate a un componente (verranno escluse)</>}. Le quantità
            richieste dalla BOM diventano le quantità per kit.
          </p>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Nome</span>
            <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-xs text-muted-foreground">Codice</span>
            <input className={ui.input} value={code} onChange={(e) => setCode(e.target.value)} />
          </label>
          {create.isError && <p role="alert" className="text-sm text-red-600">{(create.error as Error).message}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className={ui.btnSecondary} onClick={onClose}>Annulla</button>
            <button type="submit" className={ui.btnPrimary} disabled={!code.trim() || !name.trim() || create.isPending}>
              {create.isPending ? 'Creazione…' : 'Crea kit'}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}

function KitDetailView({
  id,
  canWrite,
  canDelete,
  onDeleted,
}: {
  id: string;
  canWrite: boolean;
  canDelete: boolean;
  onDeleted: () => void;
}) {
  const qc = useQueryClient();
  const { data: kit, isError, error } = useQuery({ queryKey: ['kit', id], queryFn: () => getKit(id) });
  const [editing, setEditing] = useState(false);

  const remove = useMutation({
    mutationFn: () => deleteKit(id),
    onSuccess: () => {
      playSound('success');
      toast('Kit eliminato');
      qc.invalidateQueries({ queryKey: ['kits'] });
      qc.removeQueries({ queryKey: ['kit', id] });
      onDeleted();
    },
    onError: (e) => {
      playSound('error');
      toast((e as Error).message, 'error');
    },
  });

  if (isError) return <p className="text-sm text-red-600">{(error as Error).message}</p>;
  if (!kit) return <p className="text-sm text-muted-foreground">Caricamento…</p>;

  return (
    <section className="space-y-4" aria-label={`Kit ${kit.code}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-lg font-semibold">
            <span className="font-mono text-sm">{kit.code}</span> — {kit.name}
          </h2>
          {kit.notes && <p className="text-xs text-muted-foreground">{kit.notes}</p>}
        </div>
        <div className="flex gap-2">
          {canWrite && (
            <button className={ui.btn} onClick={() => setEditing(true)}>
              Modifica
            </button>
          )}
          {canDelete && (
            <button
              // ui.btnDanger's red-600 is 4.49:1 on the page background: use red-700.
              className="rounded-md border border-red-500/40 px-4 py-2 text-sm text-red-700 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-400"
              disabled={remove.isPending}
              onClick={async () => {
                if (await confirmDialog(`Eliminare il kit ${kit.code}? I movimenti di magazzino già registrati restano.`)) {
                  remove.mutate();
                }
              }}
            >
              Elimina
            </button>
          )}
        </div>
      </div>

      {kit.blockedReason && (
        <p role="alert" className="rounded border border-red-500/40 bg-red-500/10 p-2 text-sm text-red-700 dark:text-red-400">
          {kit.blockedReason}
        </p>
      )}

      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Componenti del kit</caption>
          <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Codice</th>
              <th className="px-3 py-2">Nome</th>
              <th className="px-3 py-2 text-right">Per kit</th>
              <th className="px-3 py-2 text-right" title="Disponibili (giacenza − riservati) in tutte le ubicazioni">Disponibili</th>
            </tr>
          </thead>
          <tbody>
            {kit.lines.map((l) => (
              <tr key={l.id} className="border-t border-border">
                <td className="px-3 py-2 font-mono text-xs">{l.component.internalCode}</td>
                <td className="px-3 py-2">
                  {l.component.name}
                  {l.component.deletedAt && <span className="ml-2 text-xs text-red-600">(eliminato)</span>}
                </td>
                <td className="px-3 py-2 text-right font-mono">{fmtQty(l.quantity)}</td>
                <td className={`px-3 py-2 text-right font-mono ${l.available < l.quantity ? 'text-red-600' : ''}`}>
                  {fmtQty(l.available)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="rounded-lg border border-border p-4">
        <h3 className="mb-2 text-sm font-semibold">Assemblabili per ubicazione</h3>
        <p className="mb-2 text-xs text-muted-foreground">
          I componenti di un assemblaggio vengono prelevati tutti dalla stessa ubicazione; le quantità riservate non
          sono utilizzabili.
        </p>
        {kit.buildable.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {kit.blockedReason ? 'Non assemblabile.' : 'Nessuna ubicazione contiene tutti i componenti nelle quantità necessarie.'}
          </p>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {kit.buildable.map((b) => (
              <li key={b.locationId} className="rounded border border-border px-2 py-1 text-sm">
                <span className="font-mono text-xs">{b.locationCode}</span>
                <span className="ml-2 font-semibold">{b.buildable}</span>
                <span className="ml-1 text-xs text-muted-foreground">kit</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {canWrite && kit.buildable.length > 0 && <BuildForm kit={kit} />}

      {editing && <EditKitModal kit={kit} onClose={() => setEditing(false)} />}
    </section>
  );
}

function BuildForm({ kit }: { kit: KitDetail }) {
  const qc = useQueryClient();
  const [locationId, setLocationId] = useState(kit.buildable[0]?.locationId ?? '');
  const [qty, setQty] = useState('1');
  const loc = kit.buildable.find((b) => b.locationId === locationId) ?? kit.buildable[0];
  // Keep the selection valid when the data refreshes (e.g. after a build).
  useEffect(() => {
    if (!kit.buildable.some((b) => b.locationId === locationId)) setLocationId(kit.buildable[0]?.locationId ?? '');
  }, [kit.buildable, locationId]);
  const n = Number(qty);
  const max = loc?.buildable ?? 0;
  const valid = Number.isInteger(n) && n > 0 && n <= max;

  const build = useMutation({
    meta: { inlineError: true },
    mutationFn: () => buildKit(kit.id, { locationId: loc!.locationId, quantity: n }),
    onSuccess: (r) => {
      playSound('success');
      toast(`Assemblati ${r.built} kit ${kit.code} da ${loc?.locationCode}`);
      setQty('1');
      refreshAfterBuild(qc);
    },
    onError: () => playSound('error'),
  });

  async function submit() {
    if (!valid || !loc) return;
    const consumed = kit.lines.map((l) => `${l.component.internalCode} ×${fmtQty(l.quantity * n)}`).join(', ');
    const ok = await confirmDialog(
      `Assemblare ${n} kit ${kit.code} dall'ubicazione ${loc.locationCode}? Verranno prelevati: ${consumed}.`,
    );
    if (ok) build.mutate();
  }

  return (
    <form
      className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <h3 className="w-full text-sm font-semibold">Assembla</h3>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">Ubicazione di prelievo</span>
        <select className={ui.input} value={loc?.locationId ?? ''} onChange={(e) => setLocationId(e.target.value)}>
          {kit.buildable.map((b) => (
            <option key={b.locationId} value={b.locationId}>
              {b.locationCode} (max {b.buildable})
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-xs text-muted-foreground">Numero di kit (max {max})</span>
        <input
          className={`${ui.input} w-28`}
          type="number"
          min={1}
          max={max}
          step={1}
          value={qty}
          onChange={(e) => setQty(e.target.value)}
          aria-invalid={!valid}
        />
      </label>
      <button type="submit" className={ui.btnPrimary} disabled={!valid || build.isPending}>
        {build.isPending ? 'Assemblaggio…' : 'Assembla…'}
      </button>
      {build.isError && <p role="alert" className="w-full text-sm text-red-600">{(build.error as Error).message}</p>}
    </form>
  );
}

function EditKitModal({ kit, onClose }: { kit: KitDetail; onClose: () => void }) {
  const qc = useQueryClient();
  const [name, setName] = useState(kit.name);
  const [notes, setNotes] = useState(kit.notes ?? '');
  const [lines, setLines] = useState<DraftLine[]>(() =>
    kit.lines
      // Deleted components can't stay in the kit: drop them so it can be saved.
      .filter((l) => !l.component.deletedAt)
      .map((l) => ({
        componentId: l.componentId,
        internalCode: l.component.internalCode,
        name: l.component.name,
        quantity: String(l.quantity),
      })),
  );
  const input = draftToInput(lines);
  const droppedDeleted = kit.lines.some((l) => l.component.deletedAt);

  const save = useMutation({
    meta: { inlineError: true },
    mutationFn: async () => {
      if (name.trim() !== kit.name || notes !== (kit.notes ?? '')) {
        await updateKit(kit.id, { name: name.trim(), notes });
      }
      await replaceKitLines(kit.id, input ?? []);
    },
    onSuccess: () => {
      playSound('success');
      toast('Kit aggiornato');
      qc.invalidateQueries({ queryKey: ['kits'] });
      qc.invalidateQueries({ queryKey: ['kit', kit.id] });
      onClose();
    },
    onError: () => playSound('error'),
  });
  const valid = name.trim() && lines.length > 0 && input !== null;

  return (
    <Modal title={`Modifica kit ${kit.code}`} onClose={onClose} size="lg">
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) save.mutate();
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Nome</span>
          <input className={ui.input} value={name} onChange={(e) => setName(e.target.value)} autoFocus />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Note</span>
          <input className={ui.input} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </label>
        {droppedDeleted && (
          <p className="text-xs text-amber-700 dark:text-amber-400">
            I componenti eliminati sono stati tolti dall&apos;elenco: salvando, il kit torna assemblabile.
          </p>
        )}
        <LinesEditor lines={lines} onChange={setLines} />
        {save.isError && <p role="alert" className="text-sm text-red-600">{(save.error as Error).message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className={ui.btnSecondary} onClick={onClose}>Annulla</button>
          <button type="submit" className={ui.btnPrimary} disabled={!valid || save.isPending}>
            {save.isPending ? 'Salvataggio…' : 'Salva'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
