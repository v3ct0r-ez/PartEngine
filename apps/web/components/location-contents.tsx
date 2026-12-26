'use client';

import { getLocationContents, type LocationContents } from '@/lib/api';
import { LOCATION_KIND_LABEL, ui } from '@/lib/ui';
import { useQuery } from '@tanstack/react-query';
import Link from 'next/link';

/** Query options shared by the scan box (which checks the code) and the panel. */
export const locationContentsQuery = (code: string) => ({
  queryKey: ['stock', 'location', code],
  queryFn: () => getLocationContents(code),
  staleTime: 0,
});

/** The parts stored in the scanned (or picked) location. */
export function LocationContentsPanel({ code, onClose }: { code: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery(locationContentsQuery(code));
  return (
    <section aria-label={`Contenuto di ${code}`} className="max-w-4xl space-y-4 rounded-lg border border-primary/50 p-4">
      {isLoading && <p className="text-sm text-muted-foreground">Caricamento…</p>}
      {error && <p className="text-sm text-red-500">{(error as Error).message}</p>}
      {data?.length === 0 && <p className="text-sm text-muted-foreground">Nessuna ubicazione con codice {code}.</p>}
      {data?.map((location, i) => (
        <Contents key={location.id} location={location} action={i === 0 ? <button onClick={onClose} data-sound="close" className={ui.btn}>Chiudi</button> : null} />
      ))}
      {data?.length === 0 || error ? <button onClick={onClose} data-sound="close" className={ui.btn}>Chiudi</button> : null}
    </section>
  );
}

function Contents({ location, action }: { location: LocationContents; action: React.ReactNode }) {
  const { items } = location;
  const parts = new Set(items.map((i) => i.componentId)).size;
  // In a main location the parts sit in different slots: say which.
  const showSlot = !location.isSlot && items.length > 0;
  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-mono text-lg font-bold">{location.code}</h2>
          <p className="text-xs text-muted-foreground">
            {location.isSlot ? 'Slot' : LOCATION_KIND_LABEL[location.kind] ?? location.kind} · {location.warehouse.name} ·{' '}
            {parts === 1 ? '1 componente' : `${parts} componenti`}
          </p>
        </div>
        {action}
      </div>
      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">Vuoto: nessun componente in questa ubicazione.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr className="border-b border-border">
                {showSlot && <th className="py-1.5 pr-3 font-medium">Slot</th>}
                <th className="py-1.5 pr-3 font-medium">Codice</th>
                <th className="py-1.5 pr-3 font-medium">Nome</th>
                <th className="py-1.5 pr-3 font-medium">Categoria</th>
                <th className="py-1.5 pr-3 text-right font-medium">Quantità</th>
                <th className="py-1.5 text-right font-medium">Riservati</th>
              </tr>
            </thead>
            <tbody>
              {items.map((i) => (
                <tr key={`${i.locationCode}/${i.componentId}`} className="border-b border-border/60 last:border-0 hover:bg-muted/50">
                  {showSlot && <td className="py-1.5 pr-3 font-mono text-xs">{i.locationCode}</td>}
                  <td className="py-1.5 pr-3 font-mono text-xs">
                    <Link href={`/components?open=${i.componentId}`} className="text-primary hover:underline">{i.internalCode}</Link>
                  </td>
                  <td className="py-1.5 pr-3">{i.name}</td>
                  <td className="py-1.5 pr-3 text-muted-foreground">{i.category}</td>
                  <td className="py-1.5 pr-3 text-right font-medium tabular-nums">{i.quantity}</td>
                  <td className="py-1.5 text-right tabular-nums text-muted-foreground">{i.reserved || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
