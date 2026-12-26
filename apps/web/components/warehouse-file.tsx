'use client';

import { playSound } from '@/lib/sound';
import type { WarehouseFileResult } from '@/types/partengine';
import { useMutation } from '@tanstack/react-query';

/** A refusal from the main process becomes a normal error; null = dismissed. */
async function run(job: () => Promise<WarehouseFileResult>): Promise<WarehouseFileResult | null> {
  const r = await job();
  if (r.cancelled) return null;
  if (!r.ok) throw new Error(r.error ?? 'Operazione non riuscita');
  return r;
}

/** Import a warehouse file: once confirmed, PartEngine restarts by itself. */
function useWarehouseImport() {
  return useMutation({ meta: { inlineError: true }, mutationFn: () => run(window.partengine!.warehouse!.import) });
}

const count = (n = 0, one: string, many: string) => `${n.toLocaleString('it-IT')} ${n === 1 ? one : many}`;
function size(bytes = 0): string {
  const mb = bytes / 1024 / 1024;
  if (mb < 0.1) return 'meno di 0,1 MB';
  return mb < 1024
    ? `${mb.toLocaleString('it-IT', { maximumFractionDigits: 1 })} MB`
    : `${(mb / 1024).toLocaleString('it-IT', { maximumFractionDigits: 1 })} GB`;
}

/** "Esporta / importa magazzino" in Impostazioni (desktop app only). */
export function WarehouseFileSettings() {
  const exporting = useMutation({
    meta: { inlineError: true },
    mutationFn: () => run(window.partengine!.warehouse!.export),
    onSuccess: (r) => { if (r) playSound('success'); },
  });
  const importing = useWarehouseImport();
  if (!window.partengine?.warehouse) return null;

  const busy = exporting.isPending || importing.isPending;
  const done = exporting.data;
  const btn = 'rounded-md px-3 py-1.5 text-sm disabled:opacity-50';

  return (
    <section aria-labelledby="warehouse-file-title" className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-64">
          <h2 id="warehouse-file-title" className="text-sm font-semibold">Esporta e importa il magazzino</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Salva tutto in un unico file (componenti, giacenze, ordini, utenti e allegati), per esempio prima di
            formattare il PC. Dopo aver reinstallato PartEngine, importalo per ritrovare tutto.
          </p>
        </div>
        <div className="flex shrink-0 gap-2">
          <button type="button" disabled={busy} onClick={() => { importing.reset(); exporting.mutate(); }}
            className={`${btn} bg-primary font-medium text-primary-foreground hover:opacity-90`}>
            Esporta magazzino
          </button>
          <button type="button" disabled={busy} onClick={() => { exporting.reset(); importing.mutate(); }}
            className={`${btn} border border-border hover:bg-muted`}>
            Importa…
          </button>
        </div>
      </div>

      <div role="status" className="text-xs">
        {exporting.isPending && <p className="mt-3 text-muted-foreground">Esportazione in corso: non chiudere PartEngine…</p>}
        {importing.isPending && <p className="mt-3 text-muted-foreground">Scegli il file: viene controllato prima di importarlo…</p>}
        {importing.data && <p className="mt-3 text-muted-foreground">Riavvio di PartEngine in corso…</p>}
        {done && (
          <div className="mt-3 space-y-1">
            <p className="font-medium text-emerald-700 dark:text-emerald-400">
              Magazzino esportato e verificato: {count(done.components, 'componente', 'componenti')},{' '}
              {count(done.attachments, 'allegato', 'allegati')} ({size(done.bytes)}).
            </p>
            <p className="break-all font-mono text-muted-foreground">{done.file}</p>
            {!!done.missing && (
              <p className="font-medium text-amber-700 dark:text-amber-400">
                Attenzione: {count(done.missing, 'allegato non è stato trovato', 'allegati non sono stati trovati')} nella
                cartella degli allegati e {done.missing === 1 ? 'manca' : 'mancano'} dal file.
              </p>
            )}
            <p>
              Prima di formattare copialo su una chiavetta, un NAS o nel cloud. Contiene tutti i tuoi dati: conservalo in
              un posto sicuro.
            </p>
            <button type="button" onClick={() => void window.partengine!.warehouse!.reveal()} className="text-primary hover:underline">
              Mostra nella cartella
            </button>
          </div>
        )}
      </div>
      {(exporting.error ?? importing.error) && (
        <p role="alert" className="mt-3 text-xs text-red-600 dark:text-red-400">
          {exporting.error ? 'Esportazione non riuscita' : 'Importazione non riuscita'}: {(exporting.error ?? importing.error)!.message}
        </p>
      )}
    </section>
  );
}

/** First run on a new PC: bring back an exported warehouse instead of starting empty. */
export function ImportOnSetup() {
  const importing = useWarehouseImport();
  if (!window.partengine?.warehouse) return null;
  return (
    <div className="border-t border-border pt-4 text-center text-sm">
      <p className="text-muted-foreground">Hai già un magazzino esportato?</p>
      <button type="button" disabled={importing.isPending || !!importing.data} onClick={() => importing.mutate()}
        className="mt-1 font-medium text-primary hover:underline disabled:opacity-50">
        {importing.data ? 'Riavvio in corso…' : importing.isPending ? 'Controllo del file…' : 'Importa magazzino'}
      </button>
      {importing.error && <p role="alert" className="mt-2 text-xs text-red-600 dark:text-red-400">{importing.error.message}</p>}
    </div>
  );
}
