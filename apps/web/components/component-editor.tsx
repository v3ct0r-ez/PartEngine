'use client';

import {
  createComponent,
  createManufacturer,
  deleteAttachment,
  deleteComponent,
  listAttachments,
  listManufacturers,
  openAttachment,
  updateComponent,
  uploadAttachment,
  type Category,
  type CategoryField,
} from '@/lib/api';
import { getComponent } from '@/lib/api';
import {
  carryParameters,
  categoryCodePrefix,
  composeNaming,
  takesPrefix,
  validateParameters,
  type FieldTemplate,
} from '@partengine/core';
import { Modal } from '@/components/modal';
import { confirmDialog, promptDialog, toast } from '@/components/ui-dialogs';
import { InfoDot } from '@/components/info-dot';
import { playSound } from '@/lib/sound';
import { lookupAcronym } from '@/lib/glossary';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';

interface EditingComponent {
  id: string;
  internalCode: string;
  name: string;
  categoryId?: string;
  manufacturerId?: string | null;
  mpn?: string | null;
  footprint?: string | null;
  tags?: string[];
  parameters?: Record<string, unknown>;
}

const toTemplate = (f: CategoryField): FieldTemplate => ({
  key: f.key,
  label: f.label,
  type: f.type,
  unit: f.unit ?? undefined,
  options: f.options ?? undefined,
  required: f.required,
});

/** Modal to create / edit / delete a component. Dynamic fields come from the
 * selected category (data-driven), so user-created categories work too. */
export function ComponentEditor({
  categories,
  component,
  defaultCategory,
  onClose,
  onSaved,
  onDeleted,
}: {
  categories: Category[];
  component?: EditingComponent | null;
  /** Slug a new component starts from: the category selected in the list. */
  defaultCategory?: string;
  onClose: () => void;
  /** Gets the id of the saved component (none after a delete). */
  onSaved: (id?: string) => void;
  /** Called after a successful delete (defaults to onSaved). */
  onDeleted?: () => void;
}) {
  const editing = !!component;
  const leaves = categories.filter((c) => !c.isGroup);
  const groups = categories.filter((c) => c.isGroup);
  // Empty when no category is selected: the user picks it, rather than getting
  // the first one of the list by mistake.
  const [categoryId, setCategoryId] = useState(
    component?.categoryId ?? leaves.find((c) => c.slug === defaultCategory)?.id ?? '',
  );
  const [internalCode, setInternalCode] = useState(component?.internalCode ?? '');
  const [name, setName] = useState(component?.name ?? '');
  const [mpn, setMpn] = useState(component?.mpn ?? '');
  const [manufacturerId, setManufacturerId] = useState(component?.manufacturerId ?? '');
  const [tags, setTags] = useState((component?.tags ?? []).join(', '));
  // Alternative manufacturers / MPNs for the same logical part (single stock).
  const [aliases, setAliases] = useState('');
  const [params, setParams] = useState<Record<string, unknown>>(component?.parameters ?? {});
  // Economic / stock thresholds.
  const [minQty, setMinQty] = useState('');
  const [idealQty, setIdealQty] = useState('');
  const [maxQty, setMaxQty] = useState('');
  const [lastPrice, setLastPrice] = useState('');
  const [avgPrice, setAvgPrice] = useState('');
  const [currency, setCurrency] = useState('EUR');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Load the authoritative record on a DEDICATED key. Using the shared
  // ['component-eco'] key (EconomicPanel registers it too, with a different
  // queryFn) made the editor reuse that cached query, so the seeding side-effect
  // never ran and the form kept the stale parameters passed in. A separate key +
  // seeding via useEffect (not inside queryFn) loads the live values reliably.
  const full = useQuery({
    queryKey: ['component-edit', component?.id],
    enabled: editing,
    staleTime: 0,
    queryFn: () => getComponent(component!.id),
  });
  // Seed the form from the fetched record. Keyed on full.data so that when a
  // re-open serves a stale cache entry first and then the fresh refetch lands,
  // the fresh values win (an id guard would have frozen the stale ones).
  useEffect(() => {
    const c = full.data;
    if (!c) return;
    const s = (v: unknown) => (v == null ? '' : String(v));
    setMinQty(s(c.minQty)); setIdealQty(s(c.idealQty)); setMaxQty(s(c.maxQty));
    setLastPrice(s(c.lastPrice)); setAvgPrice(s(c.avgPrice)); setCurrency(c.currency || 'EUR');
    setParams(c.parameters ?? {});
    setName(c.name); setInternalCode(c.internalCode); setMpn(c.mpn ?? '');
    setTags((c.tags ?? []).join(', '));
    setAliases((c.aliases ?? []).join(', '));
  }, [full.data]);
  // Once the user edits code/name manually we stop auto-generating them.
  // When editing an existing component we never auto-overwrite.
  const [codeTouched, setCodeTouched] = useState(editing);
  const [nameTouched, setNameTouched] = useState(editing);

  const qc = useQueryClient();
  const { data: manufacturers = [] } = useQuery({
    queryKey: ['manufacturers'],
    queryFn: listManufacturers,
  });

  async function addManufacturer() {
    const name = (await promptDialog('Nome del nuovo produttore:'))?.trim();
    if (!name) return;
    try {
      const m = await createManufacturer({ name });
      await qc.invalidateQueries({ queryKey: ['manufacturers'] });
      setManufacturerId(m.id);
      playSound('success');
    } catch (e) {
      playSound('error');
      setError((e as Error).message);
    }
  }

  const category = categories.find((c) => c.id === categoryId);
  const fields = category?.fields ?? [];

  const templates: FieldTemplate[] = useMemo(() => fields.map(toTemplate), [fields]);

  function changeCategory(id: string) {
    const next = categories.find((c) => c.id === id)?.fields ?? [];
    setCategoryId(id);
    setParams((p) => carryParameters(next.map(toTemplate), p));
  }

  const fieldErrors = useMemo(() => {
    const list = validateParameters(templates, params);
    return Object.fromEntries(list.map((e) => [e.field, e.message]));
  }, [templates, params]);

  // When editing, decide ONCE whether the loaded name/code are auto-generated
  // (match what the generator produces for the loaded params) or hand-customised.
  // If they're auto, clear the "touched" flags so they keep tracking parameter
  // edits; if custom, leave them frozen. (New components always auto-generate.)
  const decidedFor = useRef<string | null>(null);
  useEffect(() => {
    const c = full.data;
    if (!c || !category || category.slug !== c.category?.slug || decidedFor.current === c.id) return;
    decidedFor.current = c.id;
    try {
      const prefix = category.codePrefix || categoryCodePrefix(category.slug, category.name);
      const gen = composeNaming({
        categoryName: category.name,
        prefix,
        fields: templates.map((f) => ({ key: f.key, type: f.type, unit: f.unit, required: f.required })),
        params: (c.parameters ?? {}) as Record<string, unknown>,
      });
      setNameTouched(c.name !== gen.name);
      setCodeTouched(c.internalCode !== gen.code);
    } catch {
      /* keep them frozen on any parse edge case */
    }
  }, [full.data, category, templates]);

  // Footprint has no separate top-level input: it lives in the per-category
  // parameters. Whichever key the category defines — `footprint` (e.g. 0603) or
  // `package` (e.g. SOT-23) — is the single source used for the name/code and
  // for the denormalised Component.footprint column (listing + search).
  const footprintKey = useMemo(
    () => templates.find((f) => f.key === 'footprint' || f.key === 'package')?.key,
    [templates],
  );
  const footprintValue =
    footprintKey && params[footprintKey] != null ? String(params[footprintKey]) : '';

  // Auto-generate the name + code from the category's recognition parameters
  // (data-driven via composeNaming, so colour/dielectric/channel/footprint… all
  // flow in). A best-effort, editable suggestion that stops once the user edits.
  useEffect(() => {
    if (!category || (codeTouched && nameTouched)) return;
    try {
      const { name: autoName, code: autoCode } = composeNaming({
        categoryName: category?.name,
        prefix: category?.codePrefix || categoryCodePrefix(category?.slug, category?.name),
        fields: templates.map((f) => ({ key: f.key, type: f.type, unit: f.unit, required: f.required })),
        params,
      });
      if (!nameTouched) setName(autoName);
      if (!codeTouched) setInternalCode(autoCode);
    } catch {
      // Auto-suggestion is best-effort — never let a parse edge case crash the editor.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [categoryId, JSON.stringify(params), JSON.stringify(templates), codeTouched, nameTouched, category?.name, category?.slug]);

  // Not before the stored record is in the form: thresholds and tags still blank
  // would be saved over the real ones.
  const loading = editing && full.isPending;
  const canSave = !loading && internalCode && name && categoryId && Object.keys(fieldErrors).length === 0;

  // The component may be created on the fly (before the user hits Save) so that
  // attachments — which need an id — work in the "new component" window too.
  const [createdId, setCreatedId] = useState<string | null>(null);
  const componentId = component?.id ?? createdId;

  function buildBody() {
    return {
      internalCode,
      name,
      categoryId,
      mpn: mpn || undefined,
      footprint: footprintValue || undefined,
      manufacturerId: manufacturerId || undefined,
      tags: tags ? tags.split(',').map((t) => t.trim()).filter(Boolean) : [],
      aliases: aliases ? aliases.split(',').map((a) => a.trim()).filter(Boolean) : [],
      parameters: params,
      minQty: minQty !== '' ? Number(minQty) : undefined,
      idealQty: idealQty !== '' ? Number(idealQty) : undefined,
      maxQty: maxQty !== '' ? Number(maxQty) : undefined,
      lastPrice: lastPrice !== '' ? Number(lastPrice) : undefined,
      avgPrice: avgPrice !== '' ? Number(avgPrice) : undefined,
      currency: currency || undefined,
    };
  }

  /**
   * Ensure a component id exists, creating it if needed (without closing the
   * editor). Used by the attachments panel so files can be added while still on
   * the "new component" window. Returns null if required fields are missing.
   */
  async function ensureComponentId(): Promise<string | null> {
    if (componentId) return componentId;
    if (!canSave) {
      playSound('error');
      setError('Compila i campi obbligatori (codice, nome, categoria) prima di allegare file.');
      return null;
    }
    setBusy(true);
    setError(null);
    try {
      const created = await createComponent(buildBody());
      setCreatedId(created.id);
      return created.id;
    } catch (e) {
      playSound('error');
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const saved = componentId ? await updateComponent(componentId, buildBody()) : await createComponent(buildBody());
      onSaved(saved.id);
    } catch (e) {
      playSound('error');
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!editing || !(await confirmDialog('Eliminare questo componente?'))) return;
    setBusy(true);
    try {
      await deleteComponent(component!.id);
      playSound('remove');
      (onDeleted ?? onSaved)();
    } catch (e) {
      playSound('error');
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // Closing a NEW component after a file was attached: the component already
  // exists (it had to, to hold the attachment) — say so and open it like a saved
  // one, instead of pretending the creation was cancelled.
  function close() {
    if (!editing && createdId) {
      toast('Il componente è stato creato quando hai allegato il primo file.');
      onSaved(createdId);
      return;
    }
    onClose();
  }

  return (
    <Modal title={editing ? 'Modifica componente' : 'Nuovo componente'} onClose={close} size="lg" z="z-20">

        <div className="grid grid-cols-2 gap-3">
          <Field label="Codice interno *" hint="Il codice unico del componente nel tuo magazzino, stampato sulle etichette. Si compone da solo dal prefisso della categoria e dai parametri; se lo scrivi tu, non cambia più da solo."><input className={inp} value={internalCode} onChange={(e) => { setCodeTouched(true); setInternalCode(e.target.value); }} /></Field>
          <Field label="Nome *" hint="Si compone da solo dalla categoria e dai parametri, es. Resistori 10kΩ 1% 0603. Se lo scrivi tu, non cambia più da solo."><input className={inp} value={name} onChange={(e) => { setNameTouched(true); setName(e.target.value); }} /></Field>
          <Field label="Categoria *" hint="Decide quali parametri compilare. Se la cambi, restano i parametri che le due categorie hanno in comune.">
            <select className={inp} value={categoryId} onChange={(e) => changeCategory(e.target.value)}>
              {!categoryId && <option value="">Scegli la categoria…</option>}
              {groups.map((g) => {
                const opts = leaves.filter((l) => l.parentId === g.id);
                if (opts.length === 0) return null;
                return (
                  <optgroup key={g.id} label={g.name}>
                    {opts.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </optgroup>
                );
              })}
              {leaves.filter((l) => !l.parentId).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
          <Field label="MPN" hint={lookupAcronym('MPN')}><input className={inp} value={mpn ?? ''} onChange={(e) => setMpn(e.target.value)} /></Field>
          <Field label="Produttore">
            <div className="flex gap-1">
              <select className={inp} value={manufacturerId ?? ''} onChange={(e) => setManufacturerId(e.target.value)}>
                <option value="">—</option>
                {manufacturers.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
              <button type="button" onClick={addManufacturer} className="rounded border border-border px-2 text-sm" title="Nuovo produttore">+</button>
            </div>
          </Field>
          <Field label="Tag (separati da virgola)" hint="Parole a tua scelta per ritrovare il componente con la ricerca, una parola ciascuna: es. arduino, audio. Maiuscole e minuscole contano."><input className={inp} value={tags} onChange={(e) => setTags(e.target.value)} /></Field>
          <Field label="Produttori / MPN alternativi (separati da virgola)" hint="Componenti equivalenti di altri produttori che tieni nella stessa giacenza."><input className={inp} value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="es. Yageo RC0603, Vishay CRCW0603" /></Field>
        </div>

        {!category && <p className="mt-5 text-sm text-muted-foreground">Scegli la categoria per compilare i parametri.</p>}

        {templates.length > 0 && (
          <>
            <h3 className="mb-2 mt-5 text-xs font-semibold uppercase text-muted-foreground">Parametri ({category?.name})</h3>
            <div className="grid grid-cols-2 gap-3">
              {templates.map((f) => (
                <Field key={f.key} label={`${f.label}${f.required ? ' *' : ''}${f.unit && f.type === 'QUANTITY' ? ` (${f.unit})` : ''}`} hint={lookupAcronym(f.label)} err={fieldErrors[f.key]}>
                  <FieldInput field={f} value={params[f.key]} onChange={(v) => setParams((p) => ({ ...p, [f.key]: v }))} />
                </Field>
              ))}
            </div>
          </>
        )}

        <h3 className="mb-2 mt-5 text-xs font-semibold uppercase text-muted-foreground">Economia & scorte</h3>
        <div className="grid grid-cols-3 gap-3">
          <Field label="Scorta minima" hint="Quando i pezzi disponibili arrivano a questa quantità compare l’avviso di scorta bassa e il componente viene proposto per il riordino. Con 0 nessun avviso di scorta bassa."><input className={inp} type="number" value={minQty} onChange={(e) => setMinQty(e.target.value)} /></Field>
          <Field label="Scorta ideale" hint="La quantità a cui vuoi tornare con un riordino. Se è vuota si usa la scorta massima, altrimenti il doppio della minima."><input className={inp} type="number" value={idealQty} onChange={(e) => setIdealQty(e.target.value)} /></Field>
          <Field label="Scorta massima"><input className={inp} type="number" value={maxQty} onChange={(e) => setMaxQty(e.target.value)} /></Field>
          <Field label="Ultimo prezzo" hint="L’ultimo prezzo di un pezzo. Si aggiorna da solo con i listini dei fornitori e gli ordini ricevuti."><input className={inp} type="number" step="0.0001" value={lastPrice} onChange={(e) => setLastPrice(e.target.value)} /></Field>
          <Field label="Prezzo medio" hint="Prezzo per un pezzo, usato per il valore del magazzino. Si aggiorna da solo con i listini dei fornitori e gli ordini ricevuti."><input className={inp} type="number" step="0.0001" value={avgPrice} onChange={(e) => setAvgPrice(e.target.value)} /></Field>
          <Field label="Valuta"><input className={inp} value={currency} onChange={(e) => setCurrency(e.target.value)} /></Field>
        </div>

        <AttachmentsPanel componentId={componentId} ensureComponentId={ensureComponentId} />

        {error && <p className="mt-3 text-sm text-red-500">{error}</p>}

        <div className="mt-6 flex items-center justify-between">
          {editing ? (
            <button onClick={remove} disabled={busy} className="rounded-md border border-red-500/40 px-4 py-2 text-sm text-red-600 disabled:opacity-50">Elimina</button>
          ) : <span />}
          <div className="flex gap-2">
            <button onClick={close} data-sound="close" className="rounded-md border border-border px-4 py-2 text-sm">Annulla</button>
            <button onClick={save} disabled={!canSave || busy} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">
              {busy ? 'Salvataggio…' : 'Salva'}
            </button>
          </div>
        </div>
    </Modal>
  );
}

const inp = 'w-full rounded border border-border bg-background px-2 py-1.5 text-sm';

function Field({ label, err, hint, children }: { label: string; err?: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">{label}{hint && <InfoDot text={hint} />}</span>
      {children}
      {err && <span className="text-xs text-red-500">{err}</span>}
    </label>
  );
}

/** What a typical value looks like, for the units where "4.7k" would be odd. */
const UNIT_EXAMPLES: Record<string, string> = {
  F: '100nF', H: '10µH', V: '3.3V', A: '500mA', W: '250mW', Hz: '16MHz', B: '16MB', Ah: '2000mAh', C: '30nC',
  m: '1.5m', 'bit/s': '1Mbit/s', '%': '1%', 'ppm/°C': '50ppm/°C', nm: '620nm', mcd: '2000mcd',
  ppm: '20ppm', K: '3950K', J: '10J', s: '50ns', dBi: '3dBi',
};
const unitExample = (unit: string) => UNIT_EXAMPLES[unit] ?? (takesPrefix(unit) ? `4.7k${unit}` : `10${unit}`);

function FieldInput({ field, value, onChange }: { field: FieldTemplate; value: unknown; onChange: (v: unknown) => void }) {
  if (field.type === 'BOOLEAN')
    return <input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} className="h-5 w-5" />;
  if (field.type === 'ENUM')
    return (
      <select className={inp} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)}>
        <option value="">—</option>
        {field.options?.map((o) => <option key={o} value={o}>{o}</option>)}
      </select>
    );
  return (
    <input
      className={inp}
      placeholder={field.type === 'QUANTITY' && field.unit ? `es. ${unitExample(field.unit)}` : ''}
      value={String(value ?? '')}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

const ATTACHMENT_KIND: Record<string, string> = { DATASHEET: 'Datasheet', IMAGE: 'Immagine', OTHER: 'Altro' };

function AttachmentsPanel({
  componentId,
  ensureComponentId,
}: {
  /** The component id, or null while creating a not-yet-saved component. */
  componentId: string | null;
  /** Create the component on demand and return its id (for the "new" window). */
  ensureComponentId: () => Promise<string | null>;
}) {
  const qc = useQueryClient();
  const fileRef = useRef<HTMLInputElement>(null);
  const { data: files = [] } = useQuery({
    queryKey: ['attachments', componentId],
    queryFn: () => listAttachments(componentId!),
    enabled: !!componentId,
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['attachments', componentId] });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const id = await ensureComponentId(); // create the component first if needed
      if (!id) return null;
      return uploadAttachment(id, file);
    },
    onSuccess: refresh,
    onError: (e) => toast(`Caricamento non riuscito: ${(e as Error).message}`, 'error'),
  });
  const del = useMutation({
    mutationFn: deleteAttachment,
    onSuccess: () => { playSound('remove'); refresh(); },
    onError: (e) => toast(`Eliminazione non riuscita: ${(e as Error).message}`, 'error'),
  });

  return (
    <div className="mt-5 border-t border-border pt-4">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-xs font-semibold uppercase text-muted-foreground">Allegati / datasheet</h3>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="rounded-md border border-border px-3 py-1 text-xs"
        >
          + Carica file
        </button>
        <input
          ref={fileRef}
          type="file"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) upload.mutate(f);
            e.target.value = '';
          }}
        />
      </div>
      {upload.isPending && <p className="text-xs text-muted-foreground">Caricamento…</p>}
      <ul className="space-y-1 text-sm">
        {files.map((a) => (
          <li key={a.id} className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openAttachment(a.id, a.fileName).catch((e) => toast((e as Error).message, 'error'))}
              className="text-primary hover:underline"
            >
              {a.fileName}
            </button>
            <span className="text-xs text-muted-foreground">
              {(a.sizeBytes / 1024).toFixed(0)} KB · {ATTACHMENT_KIND[a.kind] ?? a.kind}
            </span>
            <button
              type="button"
              onClick={async () => { if (await confirmDialog(`Eliminare l’allegato «${a.fileName}»?`)) del.mutate(a.id); }}
              disabled={del.isPending}
              className="ml-auto text-xs text-red-600 hover:underline disabled:opacity-50"
            >
              elimina
            </button>
          </li>
        ))}
        {files.length === 0 && <li className="text-xs text-muted-foreground">Nessun allegato.</li>}
      </ul>
    </div>
  );
}
