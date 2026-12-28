'use client';

import { toast } from '@/components/ui-dialogs';
import { applyUpdate, getUpdateStatus } from '@/lib/api';
import { useUpdatePrompt } from '@/lib/update-prompt';
import type { DesktopUpdaterState } from '@/types/partengine';
import { parseReleaseNotes } from '@partengine/core';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useEffect, useId, useState, type ReactNode } from 'react';

const RELEASE_URL = 'https://github.com/v3ct0r-ez/PartEngine-releases/releases/tag/v';

/**
 * Update notice — notify + one-click apply, in both deployment modes:
 *  - Desktop (Electron): drives electron-updater over the window.partengine
 *    bridge (check → download → install & restart), with live progress.
 *  - Web/Docker: polls the API's cached update status and triggers the
 *    server-side apply endpoint.
 */
export function UpdateBanner() {
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null);
  useEffect(() => setIsDesktop(!!window.partengine?.isDesktop), []);
  if (isDesktop === null) return null;
  return isDesktop ? <DesktopUpdate /> : <WebUpdate />;
}

// ── Desktop: electron-updater via the preload bridge ─────────
function DesktopUpdate() {
  const [state, setState] = useState<DesktopUpdaterState | null>(null);
  const setVersion = useUpdatePrompt((s) => s.setVersion);
  const reopen = useUpdatePrompt((s) => s.reopen);

  useEffect(() => {
    const u = window.partengine!.updater;
    void u.status().then(setState);
    return u.onEvent(setState);
  }, []);

  const phase = state?.phase;
  const version = state?.latestVersion ?? null;
  // latestVersion is only known once an update was found, so a failed routine
  // check (e.g. offline) stays silent and only a failed download is reported.
  const relevant =
    phase === 'available' ||
    phase === 'downloading' ||
    phase === 'downloaded' ||
    // Checking again while an update is already on offer: keep the card in place.
    ((phase === 'error' || phase === 'checking') && !!version);
  useEffect(() => setVersion(relevant ? version : null), [relevant, version, setVersion]);
  // Something new to say (download finished or failed): show the card again.
  useEffect(() => {
    if (phase === 'downloaded' || phase === 'error') reopen();
  }, [phase, reopen]);

  if (!state || !relevant || !version) return null;
  const u = window.partengine!.updater;
  const details = { notes: state.releaseNotes, link: RELEASE_URL + version };

  if (phase === 'downloading') {
    const size =
      state.total && state.transferred != null ? `${mb(state.transferred)} di ${mb(state.total)} MB · ` : '';
    return (
      <UpdateCard
        icon="download"
        title={`Download di PartEngine ${version}`}
        text={`${size}Puoi continuare a lavorare.`}
        progress={state.percent}
        {...details}
      />
    );
  }
  if (phase === 'downloaded') {
    return (
      <UpdateCard
        icon="ready"
        title={`PartEngine ${version} è pronto`}
        text="L’app si chiude e parte l’installazione: salva prima il lavoro in corso. Windows può chiedere una conferma."
        action={<Primary onClick={() => void u.install()}>Installa e riavvia</Primary>}
        dismissable
        {...details}
      />
    );
  }
  if (phase === 'error') {
    return (
      <UpdateCard
        icon="error"
        title="Aggiornamento non riuscito"
        text={`Non è stato possibile scaricare la versione ${version}. Controlla la connessione e riprova.`}
        action={<Primary onClick={() => void u.download()}>Riprova</Primary>}
        dismissable
        {...details}
      />
    );
  }
  return (
    <UpdateCard
      icon="new"
      title={`È disponibile PartEngine ${version}`}
      text={`Stai usando la versione ${state.currentVersion}. I tuoi dati restano al loro posto.`}
      action={<Primary onClick={() => void u.download()}>Scarica</Primary>}
      dismissable
      {...details}
    />
  );
}

// ── Web/Docker: API status + server-side apply ───────────────
function WebUpdate() {
  const { data } = useQuery({
    queryKey: ['update-status'],
    queryFn: getUpdateStatus,
    refetchInterval: 5 * 60_000,
    retry: false,
  });
  const apply = useMutation({
    meta: { silent: true },
    mutationFn: applyUpdate,
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const setVersion = useUpdatePrompt((s) => s.setVersion);
  const version = data?.updateAvailable ? (data.latestVersion ?? '').replace(/^v/, '') : null;
  useEffect(() => setVersion(version), [version, setVersion]);

  if (apply.isSuccess || data?.applying) {
    return (
      <UpdateCard
        icon="download"
        title="Aggiornamento in corso"
        text="Il sistema si riavvierà a breve. Ricarica la pagina tra qualche istante."
      />
    );
  }
  if (!data || !version) return null;
  return (
    <UpdateCard
      icon="new"
      title={`È disponibile PartEngine ${version}`}
      text={`Stai usando la versione ${data.currentVersion}. I tuoi dati restano al loro posto.`}
      notes={data.releaseNotes}
      link={data.releaseUrl}
      action={
        <Primary onClick={() => apply.mutate()} disabled={apply.isPending}>
          {apply.isPending ? 'Avvio…' : 'Aggiorna ora'}
        </Primary>
      }
      dismissable
    />
  );
}

// ── Presentation ─────────────────────────────────────────────
const mb = (bytes: number) => Math.round(bytes / 1024 / 1024);

const ICONS = {
  new: <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9zM19 16v4M17 18h4" />,
  download: <path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 20h14" />,
  ready: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  error: <path d="M12 7v6M12 16.5v.5" />,
};

function Primary({ onClick, disabled, children }: { onClick: () => void; disabled?: boolean; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground shadow-sm transition hover:brightness-110 disabled:opacity-50"
    >
      {children}
    </button>
  );
}

function UpdateCard({
  icon,
  title,
  text,
  action,
  progress,
  notes,
  link,
  dismissable,
}: {
  icon: keyof typeof ICONS;
  title: string;
  text: string;
  action?: ReactNode;
  progress?: number;
  notes?: string | null;
  link?: string | null;
  dismissable?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { dismissed, dismiss } = useUpdatePrompt();
  const notesId = useId();
  const sections = parseReleaseNotes(notes);

  if (dismissed) return null;
  return (
    <section aria-label="Aggiornamento di PartEngine" className="px-6 pt-4">
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-sm">
        <div className="bg-gradient-to-r from-fuchsia-500/10 via-violet-500/10 to-transparent">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-3">
            <span
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white shadow-sm ${
                icon === 'error' ? 'bg-red-600' : 'bg-gradient-to-br from-fuchsia-500 via-violet-500 to-indigo-500'
              }`}
            >
              <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {ICONS[icon]}
              </svg>
            </span>
            <div className="min-w-[14rem] flex-1">
              {/* Only the title is announced: the text changes at every progress tick. */}
              <p role="status" className="text-sm font-semibold">{title}</p>
              <p className="text-sm text-muted-foreground">{text}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {sections.length > 0 ? (
                <button
                  type="button"
                  onClick={() => setOpen((o) => !o)}
                  aria-expanded={open}
                  aria-controls={notesId}
                  className="rounded-md px-3 py-2 text-sm text-primary hover:bg-muted"
                >
                  {open ? 'Nascondi novità' : 'Novità'}
                </button>
              ) : (
                link && (
                  <a href={link} target="_blank" rel="noreferrer" className="rounded-md px-3 py-2 text-sm text-primary hover:bg-muted">
                    Novità
                  </a>
                )
              )}
              {dismissable && (
                <button type="button" onClick={dismiss} data-sound="close" className="rounded-md px-3 py-2 text-sm text-muted-foreground hover:bg-muted">
                  Più tardi
                </button>
              )}
              {progress != null && <span className="w-12 text-right text-sm font-semibold tabular-nums">{progress}%</span>}
              {action}
            </div>
          </div>
          {progress != null && (
            <div role="progressbar" aria-label={title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress} className="h-1.5 bg-muted">
              <div
                className="h-full bg-gradient-to-r from-fuchsia-500 via-violet-500 to-indigo-500 transition-[width] duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </div>
        {open && sections.length > 0 && (
          // Focusable: it scrolls, so it must be reachable from the keyboard.
          <div id={notesId} role="region" aria-label="Novità" tabIndex={0} className="max-h-72 overflow-y-auto border-t border-border px-4 py-3 text-sm">
            {sections.map((s, i) => (
              <div key={i} className="mb-3 last:mb-0">
                {s.title && <h2 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{s.title}</h2>}
                <ul className="list-disc space-y-1 pl-5 marker:text-primary">
                  {s.items.map((item, j) => <li key={j}>{item}</li>)}
                </ul>
              </div>
            ))}
            {link && (
              <a href={link} target="_blank" rel="noreferrer" className="mt-3 inline-block text-primary hover:underline">
                Apri la pagina della versione
              </a>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
