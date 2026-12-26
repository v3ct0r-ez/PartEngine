'use client';

import { checkForUpdates, getMe, getUpdateStatus } from '@/lib/api';
import { useUpdatePrompt } from '@/lib/update-prompt';
import { APP_VERSION } from '@/lib/version';
import type { DesktopUpdaterState } from '@/types/partengine';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';

/** "Verifica aggiornamenti" in Impostazioni; the update itself is run by the UpdateBanner card. */
export function UpdateSettings() {
  return window.partengine?.isDesktop ? <DesktopCheck /> : <WebCheck />;
}

function DesktopCheck() {
  const [state, setState] = useState<DesktopUpdaterState | null>(null);
  const updater = window.partengine!.updater;
  useEffect(() => {
    void updater.status().then(setState);
    return updater.onEvent(setState);
  }, [updater]);
  const check = useMutation({ meta: { silent: true }, mutationFn: () => updater.check(), onSuccess: setState });

  const phase = state?.phase;
  return (
    <UpdateRow
      version={window.partengine!.version}
      auto="Il controllo automatico avviene a ogni avvio."
      checkedAt={state?.checkedAt}
      checking={check.isPending || phase === 'checking'}
      onCheck={() => check.mutate()}
      // state.error may also come from a failed download, which the card reports.
      failed={check.isError || (!!state?.error && (!!check.data?.error || !state.latestVersion))}
      upToDate={phase === 'not-available'}
      available={state?.latestVersion ?? null}
      busy={phase === 'downloading' ? 'Download in corso' : phase === 'downloaded' ? 'Pronta da installare' : null}
    />
  );
}

function WebCheck() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: getMe });
  const { data } = useQuery({ queryKey: ['update-status'], queryFn: getUpdateStatus, retry: false });
  const check = useMutation({
    meta: { silent: true },
    mutationFn: checkForUpdates,
    onSuccess: (info) => qc.setQueryData(['update-status'], info),
  });
  const role = me.data?.role;

  return (
    <UpdateRow
      version={data?.currentVersion ?? APP_VERSION}
      auto="Il server controlla da solo periodicamente."
      checkedAt={data?.error ? null : data?.checkedAt}
      checking={check.isPending}
      onCheck={role === 'SUPER_ADMIN' || role === 'WAREHOUSE_MANAGER' ? () => check.mutate() : undefined}
      failed={check.isError || !!data?.error}
      upToDate={!!data?.checkedAt && !data.updateAvailable}
      available={data?.updateAvailable ? (data.latestVersion ?? '').replace(/^v/, '') : null}
      busy={data?.applying ? 'Aggiornamento in corso' : null}
    />
  );
}

function UpdateRow({
  version,
  auto,
  checkedAt,
  checking,
  onCheck,
  failed,
  upToDate,
  available,
  busy,
}: {
  version: string;
  auto: string;
  checkedAt?: string | null;
  checking: boolean;
  /** Absent when the user may not run a check. */
  onCheck?: () => void;
  failed: boolean;
  upToDate: boolean;
  available: string | null;
  busy: string | null;
}) {
  const reopen = useUpdatePrompt((s) => s.reopen);

  let result = '';
  let tone = 'text-muted-foreground';
  if (checking) result = 'Controllo in corso…';
  else if (busy) result = `${busy}${available ? `: versione ${available}` : ''}. Segui l’avviso in alto.`;
  else if (failed) {
    result = 'Controllo non riuscito. Verifica la connessione a Internet e riprova.';
    tone = 'text-red-600 dark:text-red-400';
  } else if (available) {
    result = `È disponibile la versione ${available}: usa l’avviso in alto per aggiornare.`;
    tone = 'font-medium text-primary';
  } else if (upToDate) {
    result = 'Hai già la versione più recente.';
    tone = 'text-emerald-700 dark:text-emerald-400';
  }

  return (
    <section aria-labelledby="updates-title" className="rounded-lg border border-border p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="updates-title" className="text-sm font-semibold">Aggiornamenti</h2>
          <p className="mt-1 text-xs text-muted-foreground">Versione installata: {version}. {auto}</p>
        </div>
        {onCheck && (
          <button
            type="button"
            onClick={() => {
              // Asked for explicitly: undo an earlier "Più tardi".
              reopen();
              onCheck();
            }}
            disabled={checking || !!busy}
            className="shrink-0 rounded-md border border-border px-3 py-1.5 text-sm hover:bg-muted disabled:opacity-50"
          >
            Verifica aggiornamenti
          </button>
        )}
      </div>
      <p role="status" className={`mt-2 text-xs ${tone}`}>{result}</p>
      {checkedAt && !checking && (
        <p className="mt-1 text-xs text-muted-foreground">
          Ultimo controllo: {new Date(checkedAt).toLocaleString('it-IT', { dateStyle: 'short', timeStyle: 'short' })}
        </p>
      )}
    </section>
  );
}
