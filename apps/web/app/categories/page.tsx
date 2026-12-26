'use client';

import Link from 'next/link';
import {
  addCategoryField,
  createCategory,
  deleteCategory,
  deleteCategoryField,
  listCategories,
  reorderCategoryFields,
  updateCategory,
  updateCategoryField,
  type Category,
  type CategoryField,
  type FieldType,
} from '@/lib/api';
import { Field } from '@/components/field';
import { InfoDot } from '@/components/info-dot';
import { confirmDialog, toast } from '@/components/ui-dialogs';
import { FIELD_TYPE_LABEL } from '@/lib/ui';
import { categoryCodePrefix, toIdentifier } from '@partengine/core';
import { playSound } from '@/lib/sound';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';

const FIELD_TYPES: FieldType[] = ['STRING', 'TEXT', 'NUMBER', 'QUANTITY', 'BOOLEAN', 'ENUM', 'DATE'];
const inp = 'rounded border border-border bg-background px-2 py-1.5 text-sm';

const TIP = {
  kind: 'Categoria: contiene i componenti e ha i suoi parametri (es. Pannelli solari).\nGruppo: riunisce più categorie e non contiene componenti (es. Componenti passivi).',
  name: 'Il nome che vedi negli elenchi, al plurale come le altre categorie. È anche l’inizio del nome automatico dei componenti: «Pannelli solari 2W 350mA».',
  groupName: 'Il titolo sotto cui compaiono le categorie, es. Componenti passivi.',
  slug: 'Identificativo interno, unico e non modificabile dopo la creazione. Solo lettere minuscole senza accenti, numeri e _ (es. pannelli_solari). Viene proposto dal nome: di solito va bene così.',
  parent: 'Il gruppo sotto cui compare la categoria. Se manca quello giusto, crea prima un elemento di tipo Gruppo.',
  prefix: 'Le lettere con cui iniziano i codici automatici dei componenti: PV → PV-2W-350MA. Usa la sigla degli schemi elettrici: R resistori, C condensatori, L induttori, D diodi, Q transistor, U integrati, J connettori, K relè, Y quarzi. Più categorie possono avere lo stesso prefisso.',
  label: 'Il nome del parametro che vedi nella scheda del componente e nei filtri, es. Frequenza.',
  key: 'Identificativo interno del parametro, non modificabile dopo. Viene proposto dall’etichetta; se un’altra categoria ha già lo stesso parametro, viene ripresa la sua chiave, così la ricerca li tratta allo stesso modo.\nPer il contenitore usa footprint o package: sono le chiavi che riempiono la colonna Footprint.',
  type: 'Quantità con unità: valori come 10k, 100nF, 16MHz. Si filtra per intervallo.\nNumero: senza unità, es. numero di pin.\nElenco: scelta tra valori fissi, es. SMD, THT.\nTesto breve / Testo: testo libero.\nSì/No: casella da spuntare.\n\nQuantità ed elenchi entrano nel nome e nel codice automatici dei componenti; testi e numeri solo se obbligatori o se identificano il pezzo (contenitore, filettatura, numero di pin…).',
  unit: 'L’unità di base, senza prefissi: Ω, F, H, V, A, W, Hz (oppure %, °C, Ah, bit/s…). Scrivi A e non mA: quando compili il componente puoi scrivere 100m o 100mA e il valore viene convertito.',
  options: 'I valori tra cui scegliere, separati da virgola: SMD, THT. Nel componente si potranno usare solo questi.',
  required: 'Il componente non si può salvare finché questo parametro è vuoto. Usalo solo per il dato che lo identifica, es. la potenza di un pannello solare.',
};

/** "mA" → "A": quantities are stored in base units, the prefix goes in the value. */
const baseUnit = (unit: string) => /^[pnuµmkMG](Ω|F|H|V|A|W|Hz|Ah|Wh|bit\/s)$/.exec(unit.trim())?.[1];

export default function CategoriesPage() {
  const qc = useQueryClient();
  const { data: categories = [] } = useQuery({ queryKey: ['categories'], queryFn: listCategories });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = categories.find((c) => c.id === selectedId) ?? null;
  const byOrder = (a: (typeof categories)[number], b: (typeof categories)[number]) =>
    (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name);
  const groups = categories.filter((c) => c.isGroup).sort(byOrder);
  const leavesOf = (gid: string) => categories.filter((c) => !c.isGroup && c.parentId === gid).sort(byOrder);
  const refresh = () => qc.invalidateQueries({ queryKey: ['categories'] });

  // create
  const [kind, setKind] = useState<'group' | 'leaf'>('leaf');
  const [name, setName] = useState('');
  // null = follow the name until the user types a slug of their own.
  const [ownSlug, setOwnSlug] = useState<string | null>(null);
  const slug = ownSlug ?? toIdentifier(name);
  const [parentId, setParentId] = useState('');
  const [codePrefix, setCodePrefix] = useState('');
  const create = useMutation({
    meta: { inlineError: true },
    mutationFn: () =>
      createCategory({
        slug,
        name,
        isGroup: kind === 'group',
        parentId: kind === 'leaf' ? parentId || undefined : undefined,
        codePrefix: kind === 'leaf' ? codePrefix || undefined : undefined,
      }),
    onSuccess: () => { setOwnSlug(null); setName(''); setCodePrefix(''); refresh(); },
  });
  const delCat = useMutation({ mutationFn: deleteCategory, onSuccess: () => { playSound('remove'); setSelectedId(null); refresh(); } });

  return (
    <div className="space-y-5">
      <header className="flex items-center justify-between">
        <h1 className="text-2xl font-bold">Categorie & parametri</h1>
        <Link href="/components" className="text-sm text-primary hover:underline">← Componenti</Link>
      </header>

      <form onSubmit={(e) => { e.preventDefault(); if (slug && name && (kind === 'group' || parentId)) create.mutate(); }}
        className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4">
        <Field label="Tipo" hint={TIP.kind}>
          <select className={inp} value={kind} onChange={(e) => setKind(e.target.value as 'group' | 'leaf')}>
            <option value="leaf">Categoria</option><option value="group">Gruppo</option>
          </select>
        </Field>
        <Field label="Nome" hint={kind === 'group' ? TIP.groupName : TIP.name}>
          <input className={`${inp} w-48`} value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'group' ? 'es. Componenti passivi' : 'es. Pannelli solari'} />
        </Field>
        <Field label="Slug" hint={TIP.slug}>
          <input className={`${inp} w-44 font-mono`} value={slug} placeholder="dal nome"
            onChange={(e) => setOwnSlug(e.target.value.toLowerCase().replace(/[\s-]+/g, '_').replace(/[^a-z0-9_]/g, '') || null)} />
        </Field>
        {kind === 'leaf' && (
          <>
            <Field label="Gruppo" hint={TIP.parent}>
              <select className={inp} value={parentId} onChange={(e) => setParentId(e.target.value)}>
                <option value="">Scegli…</option>
                {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
            </Field>
            <Field label="Prefisso codice" hint={`${TIP.prefix}${slug ? `\nSe lo lasci vuoto si usa ${categoryCodePrefix(slug, name)}.` : ''}`}>
              <input className={`${inp} w-24`} value={codePrefix} onChange={(e) => setCodePrefix(e.target.value.toUpperCase())} placeholder={slug ? categoryCodePrefix(slug, name) : 'es. Y'} />
            </Field>
          </>
        )}
        <button type="submit" disabled={!slug || !name || (kind === 'leaf' && !parentId) || create.isPending}
          className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">+ Crea</button>
        {create.isError && <span className="text-xs text-red-500">{(create.error as Error).message}</span>}
      </form>

      <details className="rounded-lg border border-border px-4 py-3 text-sm">
        <summary className="cursor-pointer font-medium">Come creare una categoria: esempio con i pannelli solari</summary>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-muted-foreground">
          <li>Crea la categoria: nome <b>Pannelli solari</b>, slug <b>pannelli_solari</b> (proposto dal nome), gruppo <b>Alimentazione</b>, prefisso <b>PV</b>.</li>
          <li>Selezionala nell’elenco qui sotto e aggiungi i parametri, dal più importante: <b>Potenza</b> (quantità, unità W, obbligatorio), <b>Corrente di cortocircuito</b> (quantità, unità A), <b>Tipo</b> (elenco: Monocristallino, Policristallino).</li>
          <li>Crea un componente nella nuova categoria: scrivendo 2 e 350m, nome e codice diventano <b>Pannelli solari 2W 350mA</b> e <b>PV-2W-350MA</b>.</li>
        </ol>
      </details>

      <div className="flex gap-6">
        <div className="w-64 shrink-0 space-y-2 border-r border-border pr-3 text-sm">
          {groups.map((g) => (
            <div key={g.id}>
              <button onClick={() => setSelectedId(g.id)}
                className={`w-full rounded px-2 py-1 text-left text-[11px] font-semibold uppercase text-muted-foreground hover:bg-muted ${selected?.id === g.id ? 'bg-muted' : ''}`}>
                {g.name}
              </button>
              <ul className="space-y-0.5">
                {leavesOf(g.id).map((c) => (
                  <li key={c.id}>
                    <button onClick={() => setSelectedId(c.id)}
                      className={`flex w-full items-center justify-between rounded px-2 py-1 text-left hover:bg-muted ${selected?.id === c.id ? 'bg-muted font-medium' : ''}`}>
                      <span>{c.name}</span>
                      <span className="text-xs text-muted-foreground">{c._count?.components ?? 0}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {groups.length === 0 && <p className="px-2 text-xs text-muted-foreground">Nessun gruppo.</p>}
        </div>

        <div className="flex-1">
          {selected ? (
            <CategoryDetail key={selected.id} category={selected} categories={categories} onChange={refresh} onDelete={async () => {
              const n = selected._count?.components ?? 0;
              const what = selected.isGroup ? 'il gruppo' : 'la categoria';
              if (await confirmDialog(`Eliminare ${what} «${selected.name}»?${n ? ` Contiene ${n} componenti: l'eliminazione verrà rifiutata.` : ''}`)) {
                delCat.mutate(selected.id);
              }
            }} delError={(delCat.error as Error)?.message} />
          ) : (
            <p className="text-sm text-muted-foreground">Seleziona una categoria.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function CategoryDetail({ category, categories, onChange, onDelete, delError }: { category: Category; categories: Category[]; onChange: () => void; onDelete: () => void; delError?: string }) {
  const [catName, setCatName] = useState(category.name);
  const [prefix, setPrefix] = useState(category.codePrefix ?? '');
  const save = useMutation({ mutationFn: () => updateCategory(category.id, { name: catName, codePrefix: prefix || undefined }), onSuccess: onChange });

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="flex items-end gap-2">
          <Field label={category.isGroup ? 'Nome (gruppo)' : 'Nome'} hint={category.isGroup ? TIP.groupName : TIP.name}>
            <input className={inp} value={catName} onChange={(e) => setCatName(e.target.value)} />
          </Field>
          {!category.isGroup && (
            <Field label="Prefisso" hint={`${TIP.prefix}\nSe lo cambi, i codici già assegnati restano come sono.`}>
              <input className={`${inp} w-24`} value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} />
            </Field>
          )}
          {(catName !== category.name || prefix !== (category.codePrefix ?? '')) && (
            <button onClick={() => save.mutate()} className="rounded-md bg-primary px-3 py-1.5 text-xs text-primary-foreground">Salva</button>
          )}
          <span className="font-mono text-xs text-muted-foreground">/{category.slug}</span>
        </div>
        <button onClick={onDelete} className="rounded-md border border-red-500/40 px-3 py-1.5 text-xs text-red-600">Elimina</button>
      </div>
      {delError && <p className="text-xs text-red-500">{delError}</p>}
      {!category.isGroup && <CategoryFields category={category} categories={categories} onChange={onChange} />}
      {category.isGroup && <p className="text-sm text-muted-foreground">I gruppi non hanno parametri; contengono categorie.</p>}
    </div>
  );
}

function CategoryFields({ category, categories, onChange }: { category: Category; categories: Category[]; onChange: () => void }) {
  const [label, setLabel] = useState('');
  const [type, setType] = useState<FieldType>('QUANTITY');
  const [unit, setUnit] = useState('');
  const [options, setOptions] = useState('');
  const [required, setRequired] = useState(false);
  // Until the user types a key: the one another category already uses for the
  // same parameter ("Tensione" in V → voltage), else one made from the label.
  const [ownKey, setOwnKey] = useState<string | null>(null);
  const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
  const known = categories
    .flatMap((c) => c.fields)
    .find((f) => same(f.label, label) && f.type === type && (type !== 'QUANTITY' || (f.unit ?? '') === unit.trim()));
  const key = ownKey ?? known?.key ?? toIdentifier(label);

  const add = useMutation({
    meta: { inlineError: true },
    mutationFn: () => addCategoryField(category.id, {
      key, label, type, unit: type === 'QUANTITY' ? unit.trim() || undefined : undefined,
      options: type === 'ENUM' ? options.split(',').map((o) => o.trim()).filter(Boolean) : undefined,
      required,
    }),
    onSuccess: () => { setOwnKey(null); setLabel(''); setUnit(''); setOptions(''); setRequired(false); onChange(); },
  });
  const del = useMutation({ mutationFn: deleteCategoryField, onSuccess: () => { playSound('remove'); onChange(); } });

  // Drag-and-drop ordering of the category's parameters (persisted as sortOrder).
  // `items` mirrors the saved order and is updated optimistically on drop.
  const [items, setItems] = useState<CategoryField[]>(category.fields);
  useEffect(() => setItems(category.fields), [category.fields]);
  const dragId = useRef<string | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const clearDrag = () => { dragId.current = null; setDraggingId(null); setOverId(null); };
  const reorder = useMutation({
    meta: { silent: true }, // the move is already on screen
    mutationFn: (ids: string[]) => reorderCategoryFields(category.id, ids),
    onSuccess: onChange,
    // The list was reordered optimistically: put it back if the save failed.
    onError: (e) => {
      setItems(category.fields);
      toast(`Ordine non salvato: ${(e as Error).message}`, 'error');
    },
  });
  /** Keyboard-accessible alternative to drag & drop. */
  function move(id: string, dir: -1 | 1) {
    const ids = items.map((f) => f.id);
    const i = ids.indexOf(id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setItems(ids.map((x) => items.find((f) => f.id === x)!));
    reorder.mutate(ids);
  }
  function handleDrop(targetId: string) {
    const from = dragId.current;
    clearDrag();
    if (!from || from === targetId) return;
    const ids = items.map((f) => f.id);
    ids.splice(ids.indexOf(from), 1);
    ids.splice(ids.indexOf(targetId), 0, from);
    setItems(ids.map((id) => items.find((f) => f.id === id)!)); // optimistic
    reorder.mutate(ids);
  }

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Trascina <span className="font-mono">☰</span> per cambiare l’ordine dei parametri (usato nella scheda del componente).</p>
      <table className="w-full text-sm">
        <thead className="bg-muted/50 text-left text-xs uppercase text-muted-foreground">
          <tr><th className="w-6" /><th className="px-3 py-2">Chiave</th><th className="px-3 py-2">Etichetta</th><th className="px-3 py-2">Tipo</th><th className="px-3 py-2">Unità</th><th className="px-3 py-2">Opzioni/Obbl.</th><th /></tr>
        </thead>
        <tbody>
          {items.map((f) => (
            <EditableFieldRow
              key={f.id}
              field={f}
              isDragging={draggingId === f.id}
              isOver={overId === f.id && draggingId !== f.id}
              onSaved={onChange}
              onDelete={async () => {
                if (await confirmDialog(`Eliminare il parametro «${f.label}»? Il valore verrà rimosso da tutti i componenti di questa categoria.`)) {
                  del.mutate(f.id);
                }
              }}
              onMoveUp={() => move(f.id, -1)}
              onMoveDown={() => move(f.id, 1)}
              onDragStart={() => { dragId.current = f.id; setDraggingId(f.id); }}
              onDragOverRow={() => setOverId(f.id)}
              onDropRow={() => handleDrop(f.id)}
              onDragEnd={clearDrag}
            />
          ))}
          {items.length === 0 && <tr><td colSpan={7} className="px-3 py-4 text-center text-muted-foreground">Nessun parametro.</td></tr>}
        </tbody>
      </table>

      <form onSubmit={(e) => { e.preventDefault(); if (key && label) add.mutate(); }} className="flex flex-wrap items-end gap-2 rounded-lg border border-border p-4">
        <Field label="Etichetta" hint={TIP.label}><input className={inp} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="es. Frequenza" /></Field>
        <Field label="Chiave" hint={TIP.key}>
          <input className={`${inp} font-mono`} value={key} placeholder="dall’etichetta"
            onChange={(e) => setOwnKey(e.target.value.replace(/[\s-]+/g, '_').replace(/[^a-zA-Z0-9_]/g, '') || null)} />
        </Field>
        <Field label="Tipo" hint={TIP.type}><select className={inp} value={type} onChange={(e) => setType(e.target.value as FieldType)}>{FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t] ?? t}</option>)}</select></Field>
        {type === 'QUANTITY' && <Field label="Unità" hint={TIP.unit}><input className={`${inp} w-24`} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="es. Hz" /></Field>}
        {type === 'ENUM' && <Field label="Opzioni (virgola)" hint={TIP.options}><input className={inp} value={options} onChange={(e) => setOptions(e.target.value)} placeholder="es. SMD, THT" /></Field>}
        <span className="flex items-center gap-1 pb-1.5 text-sm">
          <label className="flex items-center gap-1"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> obbligatorio</label>
          <InfoDot text={TIP.required} />
        </span>
        <button type="submit" disabled={!key || !label || add.isPending} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">+ Parametro</button>
        {add.isError && <span className="text-xs text-red-500">{(add.error as Error).message}</span>}
        {type === 'QUANTITY' && baseUnit(unit) && (
          <p role="status" className="w-full text-xs text-amber-700 dark:text-amber-400">
            Meglio l’unità di base: scrivi {baseUnit(unit)} invece di {unit.trim()}. Nel componente potrai comunque inserire valori in {unit.trim()}.
          </p>
        )}
      </form>
    </div>
  );
}

function EditableFieldRow({
  field,
  isDragging,
  isOver,
  onSaved,
  onDelete,
  onDragStart,
  onMoveUp,
  onMoveDown,
  onDragOverRow,
  onDropRow,
  onDragEnd,
}: {
  field: CategoryField;
  isDragging: boolean;
  isOver: boolean;
  onSaved: () => void;
  onDelete: () => void;
  onDragStart: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  onDragOverRow: () => void;
  onDropRow: () => void;
  onDragEnd: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [label, setLabel] = useState(field.label);
  const [type, setType] = useState<FieldType>(field.type);
  const [unit, setUnit] = useState(field.unit ?? '');
  const [options, setOptions] = useState((field.options ?? []).join(', '));
  const [required, setRequired] = useState(field.required);

  const save = useMutation({
    mutationFn: () => updateCategoryField(field.id, {
      label, type, unit: type === 'QUANTITY' ? unit || undefined : undefined,
      options: type === 'ENUM' ? options.split(',').map((o) => o.trim()).filter(Boolean) : [],
      required,
    }),
    onSuccess: () => { setEditing(false); onSaved(); },
  });

  if (!editing) {
    return (
      <tr
        className={`border-t transition-all ${
          isDragging
            ? 'border-primary bg-primary/10 opacity-60 shadow-lg [&>td]:ring-1 [&>td]:ring-inset [&>td]:ring-primary'
            : isOver
              ? 'border-t-[3px] border-primary bg-primary/5'
              : 'border-border'
        }`}
        draggable
        onDragStart={onDragStart}
        onDragOver={(e) => { e.preventDefault(); onDragOverRow(); }}
        onDrop={onDropRow}
        onDragEnd={onDragEnd}
      >
        <td className={`select-none whitespace-nowrap px-2 text-center text-base ${isDragging ? 'cursor-grabbing text-primary' : 'cursor-grab text-muted-foreground hover:text-foreground'}`} title="Trascina per riordinare">
          <span aria-hidden>☰</span>
          <button type="button" onClick={onMoveUp} aria-label={`Sposta su ${field.label}`} className="ml-1 px-0.5 text-xs hover:text-foreground">▲</button>
          <button type="button" onClick={onMoveDown} aria-label={`Sposta giù ${field.label}`} className="px-0.5 text-xs hover:text-foreground">▼</button>
        </td>
        <td className="px-3 py-2 font-mono text-xs">{field.key}</td>
        <td className="px-3 py-2">{field.label}</td>
        <td className="px-3 py-2">{FIELD_TYPE_LABEL[field.type] ?? field.type}</td>
        <td className="px-3 py-2">{field.unit ?? '—'}</td>
        <td className="px-3 py-2 text-xs">{field.type === 'ENUM' ? (field.options ?? []).join(', ') : field.required ? 'obbligatorio' : '—'}</td>
        <td className="px-3 py-2 text-right">
          <button onClick={() => setEditing(true)} className="mr-3 text-xs text-primary hover:underline">modifica</button>
          <button onClick={onDelete} className="text-xs text-red-600 hover:underline">elimina</button>
        </td>
      </tr>
    );
  }
  return (
    <tr className="border-t border-border bg-muted/30">
      <td className="px-2 text-center text-muted-foreground">☰</td>
      <td className="px-3 py-2 font-mono text-xs">{field.key}</td>
      <td className="px-2 py-2"><input className={inp} value={label} onChange={(e) => setLabel(e.target.value)} /></td>
      <td className="px-2 py-2"><select className={inp} value={type} onChange={(e) => setType(e.target.value as FieldType)}>{FIELD_TYPES.map((t) => <option key={t} value={t}>{FIELD_TYPE_LABEL[t] ?? t}</option>)}</select></td>
      <td className="px-2 py-2">{type === 'QUANTITY' && <input className={inp} value={unit} onChange={(e) => setUnit(e.target.value)} placeholder="Ω" />}</td>
      <td className="px-2 py-2">{type === 'ENUM'
        ? <input className={inp} value={options} onChange={(e) => setOptions(e.target.value)} placeholder="N, P" />
        : <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={required} onChange={(e) => setRequired(e.target.checked)} /> obblig.</label>}</td>
      <td className="px-3 py-2 text-right">
        <button onClick={() => save.mutate()} disabled={save.isPending} className="mr-2 text-xs text-primary hover:underline">salva</button>
        <button onClick={() => setEditing(false)} data-sound="close" className="text-xs text-muted-foreground hover:underline">annulla</button>
      </td>
    </tr>
  );
}
