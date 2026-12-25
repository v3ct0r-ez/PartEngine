'use client';

import { toast } from '@/components/ui-dialogs';
import { createReorderDrafts, listReorderSuggestions, listSuppliers, type ReorderSuggestion } from '@/lib/api';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';

const inp = 'rounded border border-border bg-background px-2 py-1 text-sm';

interface RowState {
  selected: boolean;
  quantity: string;
  supplierId: string;
}

/**
 * "Riordino sotto scorta": parts at or below their minimum (counting what is
 * already ordered or sitting in a draft), with the suggested quantity and
 * supplier. Selected rows become DRAFT purchase orders, one per supplier.
 */
export function ReorderPanel({ onCreated }: { onCreated: (firstOrderId: string) => void }) {
  const qc = useQueryClient();
  const suggestions = useQuery({ queryKey: ['reorder'], queryFn: listReorderSuggestions });
  const suppliers = useQuery({ queryKey: ['suppliers'], queryFn: listSuppliers });
  const [open, setOpen] = useState(false);
  const [edits, setEdits] = useState<Record<string, Partial<RowState>>>({});

  const rows = suggestions.data ?? [];
  const state = (r: ReorderSuggestion): RowState => ({
    selected: edits[r.componentId]?.selected ?? r.supplier != null,
    quantity: edits[r.componentId]?.quantity ?? String(r.quantity),
    supplierId: edits[r.componentId]?.supplierId ?? r.supplier?.id ?? '',
  });
  const patch = (id: string, p: Partial<RowState>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...p } }));

  const chosen = rows
    .map((r) => ({ r, s: state(r) }))
    .filter(({ s }) => s.selected && s.supplierId && Number(s.quantity) > 0);
  const supplierCount = new Set(chosen.map(({ s }) => s.supplierId)).size;

  const groups = useMemo(() => {
    const m = new Map<string, { label: string; rows: ReorderSuggestion[] }>();
    for (const r of rows) {
      const key = r.supplier?.id ?? '';
      const g = m.get(key) ?? { label: r.supplier?.name ?? 'Senza fornitore', rows: [] };
      g.rows.push(r);
      m.set(key, g);
    }
    // Parts without a supplier go last: they need a choice before ordering.
    return [...m.entries()].sort(([a], [b]) => (a === '' ? 1 : b === '' ? -1 : 0)).map(([, g]) => g);
  }, [rows]);

  const create = useMutation({
    meta: { inlineError: true },
    mutationFn: () =>
      createReorderDrafts(
        chosen.map(({ r, s }) => {
          const offer = r.offers.find((o) => o.supplierId === s.supplierId);
          return {
            componentId: r.componentId,
            supplierId: s.supplierId,
            quantity: Number(s.quantity),
            unitPrice: offer?.unitPrice ?? undefined,
          };
        }),
      ),
    onSuccess: (orders) => {
      setEdits({});
      qc.invalidateQueries({ queryKey: ['orders'] });
      qc.invalidateQueries({ queryKey: ['reorder'] });
      toast(orders.length === 1 ? `Creata la bozza ${orders[0].code}` : `Create ${orders.length} bozze d'ordine`);
      if (orders[0]) onCreated(orders[0].id);
    },
  });

  // Users without purchasing rights get 403: just don't show the panel.
  if (suggestions.isError || (suggestions.isSuccess && rows.length === 0)) return null;
  if (!suggestions.data) return null;

  return (
    <section className="rounded-lg border border-amber-500/40 bg-amber-500/5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-center justify-between px-4 py-3 text-left"
      >
        <span className="font-medium">
          Riordino sotto scorta <span className="ml-1 rounded bg-amber-500/20 px-2 py-0.5 text-xs">{rows.length}</span>
        </span>
        <span className="text-xs text-muted-foreground">{open ? 'Chiudi' : 'Mostra suggerimenti'}</span>
      </button>
      {open && (
        <div className="space-y-4 border-t border-amber-500/30 px-4 py-3">
          <p className="text-xs text-muted-foreground">
            Componenti con disponibilità (giacenza − riservato + in ordine + in bozza) pari o sotto la scorta minima. La
            quantità proposta riporta la scorta al livello ideale (o massimo, o al doppio del minimo) rispettando il minimo
            d'ordine del fornitore.
          </p>
          {groups.map((g) => (
            <div key={g.label}>
              <h3 className="mb-1 text-sm font-semibold">{g.label}</h3>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="text-left text-xs uppercase text-muted-foreground">
                    <tr>
                      <th className="w-8 py-1"><span className="sr-only">Seleziona</span></th>
                      <th className="py-1">Componente</th>
                      <th className="py-1 text-right">Disp.</th>
                      <th className="py-1 text-right">In ordine</th>
                      <th className="py-1 text-right">Min</th>
                      <th className="py-1 pl-3">Fornitore</th>
                      <th className="py-1 pl-3">Qtà</th>
                    </tr>
                  </thead>
                  <tbody>
                    {g.rows.map((r) => {
                      const s = state(r);
                      const offer = r.offers.find((o) => o.supplierId === s.supplierId);
                      const supplierOptions = r.offers.length
                        ? r.offers.map((o) => ({ id: o.supplierId, name: o.isPreferred ? `★ ${o.supplierName}` : o.supplierName }))
                        : (suppliers.data ?? []).map((x) => ({ id: x.id, name: x.name }));
                      return (
                        <tr key={r.componentId} className="border-t border-border">
                          <td className="py-1">
                            <input
                              type="checkbox"
                              checked={s.selected}
                              onChange={(e) => patch(r.componentId, { selected: e.target.checked })}
                              aria-label={`Seleziona ${r.internalCode}`}
                            />
                          </td>
                          <td className="py-1">
                            <span className="font-mono text-xs">{r.internalCode}</span> {r.name}
                          </td>
                          <td className="py-1 text-right font-mono">{r.available}</td>
                          <td className="py-1 text-right font-mono">
                            {r.onOrder + r.inDraft}
                            {r.inDraft > 0 && <span className="ml-1 text-xs text-muted-foreground">({r.inDraft} bozza)</span>}
                          </td>
                          <td className="py-1 text-right font-mono">{r.minQty}</td>
                          <td className="py-1 pl-3">
                            <select
                              className={inp}
                              value={s.supplierId}
                              onChange={(e) => patch(r.componentId, { supplierId: e.target.value, selected: !!e.target.value })}
                              aria-label={`Fornitore per ${r.internalCode}`}
                            >
                              <option value="">—</option>
                              {supplierOptions.map((o) => (
                                <option key={o.id} value={o.id}>{o.name}</option>
                              ))}
                            </select>
                            {offer?.unitPrice != null && (
                              <span className="ml-2 text-xs text-muted-foreground">
                                {offer.unitPrice} {r.currency ?? ''}
                              </span>
                            )}
                          </td>
                          <td className="py-1 pl-3">
                            <input
                              type="number"
                              min={1}
                              className={`${inp} w-20`}
                              value={s.quantity}
                              onChange={(e) => patch(r.componentId, { quantity: e.target.value })}
                              aria-label={`Quantità da ordinare per ${r.internalCode}`}
                            />
                            {offer?.moq != null && offer.moq > 1 && (
                              <span className="ml-1 text-xs text-muted-foreground">min. {offer.moq}</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => create.mutate()}
              disabled={chosen.length === 0 || create.isPending}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
            >
              {supplierCount <= 1 ? 'Crea bozza d\'ordine' : `Crea ${supplierCount} bozze d'ordine`}
            </button>
            <span className="text-xs text-muted-foreground">
              {chosen.length} righe selezionate · le bozze si rivedono e si inviano dall'elenco qui sotto
            </span>
            {create.isError && <span className="w-full text-xs text-red-500">{(create.error as Error).message}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
