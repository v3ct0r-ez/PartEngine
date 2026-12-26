'use client';

import Link from 'next/link';
import { ComponentEditor } from '@/components/component-editor';
import { ComponentsTable } from '@/components/components-table';
import { EconomicPanel } from '@/components/economic-panel';
import { FilterSidebar } from '@/components/filter-sidebar';
import { LabelButton } from '@/components/label-button';
import { ParametersPanel } from '@/components/parameters-panel';
import { SavedViews } from '@/components/saved-views';
import { WarehouseOperations } from '@/components/warehouse-operations';
import { getComponent, getLocationContents, listCategories, listRecent, recordRecent, searchComponents, type Category, type ComponentRow } from '@/lib/api';
import { usePrefs } from '@/lib/preferences';
import { playSound } from '@/lib/sound';
import { useUiStore } from '@/lib/store';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Suspense, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { toast } from '@/components/ui-dialogs';

// useSearchParams needs a Suspense boundary in the App Router.
export default function ComponentsRoute() {
  return (
    <Suspense fallback={null}>
      <ComponentsPage />
    </Suspense>
  );
}

function ComponentsPage() {
  const { query, setQuery, category } = useUiStore();
  const [text, setText] = useState(query);
  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(text);
      // Remember non-trivial searches (Memoria Utente).
      if (text.trim().length >= 2) recordRecent({ kind: 'search', label: text.trim() }).catch(() => {});
    }, 400);
    return () => clearTimeout(t);
  }, [text, setQuery]);

  const searchRef = useRef<HTMLInputElement>(null);
  function clearSearch() {
    setText('');
    setQuery(''); // at once, without the typing delay
    searchRef.current?.focus();
  }

  const prefs = usePrefs();

  // Track a component as "recent" whenever its card is opened, and start on the
  // user's preferred detail tab.
  function openComponent(c: ComponentRow) {
    playSound('open');
    setCreatedId(null);
    setSelected(c);
    setTab(prefs.defaultComponentTab);
    recordRecent({ kind: 'component', refId: c.id, label: `${c.internalCode} · ${c.name}` }).catch(() => {});
  }

  const qc = useQueryClient();

  // Deep link from a notification: /components?open=<id> opens that card.
  const searchParams = useSearchParams();
  const router = useRouter();
  const openId = searchParams.get('open');
  useEffect(() => {
    if (!openId) return;
    getComponent(openId)
      .then((c) => openComponent(c))
      .catch(() => toast('Componente non trovato (forse è stato eliminato).', 'error'))
      .finally(() => router.replace('/components'));
  }, [openId]); // eslint-disable-line react-hooks/exhaustive-deps

  const { data: categories = [] } = useQuery({ queryKey: ['categories'], queryFn: listCategories });

  const [selected, setSelected] = useState<ComponentRow | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editing, setEditing] = useState<ComponentRow | null>(null);
  const [tab, setTab] = useState<'warehouse' | 'params' | 'eco'>('warehouse');
  // Just created: its card opens ready to type the quantity to load.
  const [createdId, setCreatedId] = useState<string | null>(null);

  function openNew() {
    playSound('click');
    setEditing(null);
    setEditorOpen(true);
  }
  function openEdit(c: ComponentRow) {
    playSound('click');
    setEditing(c);
    setEditorOpen(true);
  }
  function onSaved() {
    playSound('success');
    setEditorOpen(false);
    qc.invalidateQueries({ queryKey: ['components'] });
    qc.invalidateQueries({ queryKey: ['stock'] });
    // Prices/thresholds changed → refresh the component's economic tab, the
    // category counts and the dashboard total value.
    qc.invalidateQueries({ queryKey: ['component-eco'] });
    qc.invalidateQueries({ queryKey: ['categories'] });
    qc.invalidateQueries({ queryKey: ['dashboard'] });
  }

  // A new component has no stock yet: open its card where the pieces are loaded,
  // whatever the preferred tab is, rather than leaving it to be found in the list.
  async function onCreated(id?: string) {
    onSaved();
    if (!id) return;
    try {
      const c = await getComponent(id);
      setCreatedId(id);
      setSelected(c);
      setTab('warehouse');
      recordRecent({ kind: 'component', refId: c.id, label: `${c.internalCode} · ${c.name}` }).catch(() => {});
    } catch {
      /* saved anyway: it is in the list */
    }
  }

  // USB/keyboard-wedge QR scanner: types the code then Enter → open the match.
  async function onScan(code: string) {
    const c = code.trim();
    if (!c) return;
    const res = await searchComponents({ q: c, limit: 5 });
    const exact = res.items.find((x) => x.internalCode.toLowerCase() === c.toLowerCase());
    // The label of a slot was scanned here: show what is in it.
    if (!exact && (await getLocationContents(c)).length > 0) {
      playSound('scan');
      router.push(`/locations?code=${encodeURIComponent(c)}`);
      return;
    }
    const hit = exact ?? res.items[0];
    if (hit) {
      playSound('scan');
      openComponent(hit);
    } else playSound('error'); // nothing matched the scanned code
  }

  // Enter in the search box: open the component when the query is an exact
  // internal-code match (or the only result); otherwise keep the filtered list
  // so text searches don't jump to an arbitrary component.
  async function onSearchEnter(q: string) {
    const c = q.trim();
    if (!c) return;
    const res = await searchComponents({ q: c, limit: 5 });
    const hit =
      res.items.find((x) => x.internalCode.toLowerCase() === c.toLowerCase()) ??
      (res.items.length === 1 ? res.items[0] : null);
    if (hit) openComponent(hit);
    else if (res.items.length === 0) playSound('error'); // no component found
  }

  const toEditing = (c: ComponentRow | null) =>
    c
      ? {
          id: c.id,
          internalCode: c.internalCode,
          name: c.name,
          categoryId: categories.find((cat: Category) => cat.slug === c.category?.slug)?.id,
          manufacturerId: c.manufacturerId,
          mpn: c.mpn,
          footprint: c.footprint,
          parameters: c.parameters,
        }
      : null;

  // ── Detail (warehouse) view for a selected component ─────────
  if (selected) {
    return (
      <div className="space-y-4">
        <button onClick={() => setSelected(null)} className="text-sm text-primary hover:underline">
          ← Torna all'elenco
        </button>
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold">{selected.name}</h1>
            <p className="text-sm text-muted-foreground">
              <span className="font-mono">{selected.internalCode}</span>
              {selected.category ? ` · ${selected.category.name}` : ''}
              {selected.mpn ? ` · MPN ${selected.mpn}` : ''}
            </p>
          </div>
          <div className="flex gap-2">
            <LabelButton internalCode={selected.internalCode} name={selected.name} />
            <button
              onClick={() => openEdit(selected)}
              className="rounded-md border border-border px-4 py-2 text-sm hover:bg-muted"
            >
              Modifica componente
            </button>
          </div>
        </div>

        {/* Auto-sized tabs (sized to their label, not stretched). */}
        <div className="flex flex-wrap gap-1 border-b border-border">
          {([
            ['params', 'Parametri'],
            ['warehouse', 'Ubicazioni'],
            ['eco', 'Economia'],
          ] as const).map(([k, label]) => (
            <button
              key={k}
              onClick={() => { if (tab !== k) playSound('click'); setTab(k); }}
              className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${
                tab === k
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'warehouse' && <WarehouseOperations componentId={selected.id} focusQuantity={selected.id === createdId} />}
        {tab === 'params' && <ParametersPanel component={selected} categories={categories} />}
        {tab === 'eco' && <EconomicPanel componentId={selected.id} />}

        {editorOpen && (
          <ComponentEditor
            categories={categories}
            component={toEditing(editing)}
            onClose={() => setEditorOpen(false)}
            // Deleted: leave the (now gone) card and go back to the list.
            onDeleted={() => {
              onSaved();
              setSelected(null);
            }}
            onSaved={async () => {
              onSaved();
              // Refresh the header (name/code/mpn/category) with the saved data.
              if (selected) {
                try { setSelected(await getComponent(selected.id)); } catch { /* keep current */ }
              }
            }}
          />
        )}
      </div>
    );
  }

  // ── List view ────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      <header className="flex items-center justify-between gap-4">
        <h1 className="text-2xl font-bold">Componenti</h1>
        <div className="flex items-center gap-2">
          <div className="relative">
            <input
              ref={searchRef}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void onSearchEnter(text);
                else if (e.key === 'Escape' && text) clearSearch();
              }}
              placeholder='Ricerca — es. "resistenza 10k 1% 0603"' aria-label="Ricerca"
              className="w-80 rounded-md border border-border bg-background py-2 pl-3 pr-9 text-sm"
            />
            {text && (
              <button
                type="button"
                onClick={clearSearch}
                aria-label="Cancella ricerca"
                title="Cancella (Esc)"
                className="absolute inset-y-0 right-1 my-auto flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
                  <path d="m4 4 8 8M12 4l-8 8" />
                </svg>
              </button>
            )}
          </div>
          <input
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                void onScan((e.target as HTMLInputElement).value);
                (e.target as HTMLInputElement).value = '';
              }
            }}
            placeholder="⌖ Scansiona QR…" aria-label="Scansiona QR"
            className="w-40 rounded-md border border-border bg-background px-3 py-2 text-sm"
            title="Scanner USB: inquadra il QR di un componente o di uno slot"
          />
          <Link href="/categories" className="rounded-md border border-border px-3 py-2 text-sm hover:bg-muted">Categorie</Link>
          <button onClick={openNew} disabled={categories.length === 0}
            className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50">+ Nuovo</button>
        </div>
      </header>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <RecentSearches onPick={(q) => setText(q)} />
        <SavedViews />
      </div>
      <div className="flex gap-6">
        <FilterSidebar />
        <div className="flex-1">
          <ComponentsTable onRowClick={openComponent} />
        </div>
      </div>

      {editorOpen && (
        <ComponentEditor
          categories={categories}
          component={toEditing(editing)}
          defaultCategory={category}
          onClose={() => setEditorOpen(false)}
          onSaved={onCreated}
        />
      )}
    </div>
  );
}

/** Quick chips of the user's recent searches (Memoria Utente). */
function RecentSearches({ onPick }: { onPick: (q: string) => void }) {
  const recent = useQuery({ queryKey: ['recent', 'search'], queryFn: () => listRecent('search', 6) });
  if (!recent.data || recent.data.length === 0) return <span />;
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
      <span>Recenti:</span>
      {recent.data.map((r) => (
        <button key={r.id} onClick={() => onPick(r.label)} className="rounded-full border border-border px-2 py-0.5 hover:bg-muted">
          {r.label}
        </button>
      ))}
    </div>
  );
}
