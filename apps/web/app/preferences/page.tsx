'use client';

import { useTheme } from '@/components/theme';
import type { ThemePref } from '@/lib/api';
import { buildLabelHtml, DEFAULT_LABEL_PREFS, type LabelPrefs } from '@/lib/label';
import { configureSound, previewSound, SOUND_STYLES, SOUND_TYPES, type SoundStyle } from '@/lib/sound';
import {
  COMPONENT_COLUMNS,
  COMPONENT_TABS,
  usePrefs,
  useUpdatePrefs,
  type ComponentTab,
} from '@/lib/preferences';
import { useEffect, useRef, useState } from 'react';

const card = 'space-y-4 rounded-lg border border-border p-5';
const inp = 'rounded border border-border bg-background px-2 py-1.5 text-sm';
const colLabel = (k: string) => COMPONENT_COLUMNS.find((c) => c.key === k)?.label ?? k;

export default function PreferencesPage() {
  const prefs = usePrefs();
  const update = useUpdatePrefs();
  const [theme, setTheme] = useTheme();

  // Working copy for the column editor; (re)seeded from the saved prefs until
  // the user starts editing, so it picks up the real values once they load.
  const [order, setOrder] = useState<string[]>([]);
  const [visible, setVisible] = useState<Record<string, boolean>>({});
  const [dirty, setDirty] = useState(false);
  const colsKey = prefs.componentColumns.join(',');
  useEffect(() => {
    if (dirty) return;
    const vis = prefs.componentColumns;
    const hidden = COMPONENT_COLUMNS.map((c) => c.key).filter((k) => !vis.includes(k));
    setOrder([...vis, ...hidden]);
    setVisible(Object.fromEntries(COMPONENT_COLUMNS.map((c) => [c.key, vis.includes(c.key)])));
  }, [colsKey, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  function persistColumns(nextOrder: string[], nextVisible: Record<string, boolean>) {
    const cols = nextOrder.filter((k) => nextVisible[k]);
    if (cols.length === 0) return; // never hide every column
    update.mutate({ componentColumns: cols });
  }
  function move(key: string, dir: -1 | 1) {
    const i = order.indexOf(key);
    const j = i + dir;
    if (j < 0 || j >= order.length) return;
    const next = [...order];
    [next[i], next[j]] = [next[j], next[i]];
    setDirty(true);
    setOrder(next);
    persistColumns(next, visible);
  }
  function toggle(key: string) {
    const next = { ...visible, [key]: !visible[key] };
    setDirty(true);
    setVisible(next);
    persistColumns(order, next);
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold">Preferenze</h1>

      <section className={card}>
        <h2 className="font-semibold">Aspetto</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Tema</span>
          <select className={inp} value={theme} onChange={(e) => setTheme(e.target.value as ThemePref)}>
            <option value="system">Sistema</option>
            <option value="light">Chiaro</option>
            <option value="dark">Scuro</option>
          </select>
        </label>
      </section>

      <SoundSection />

      <section className={card}>
        <h2 className="font-semibold">Scheda componente</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Tab mostrata per prima</span>
          <select
            className={inp}
            value={prefs.defaultComponentTab}
            onChange={(e) => update.mutate({ defaultComponentTab: e.target.value as ComponentTab })}
          >
            {COMPONENT_TABS.map((t) => (
              <option key={t.key} value={t.key}>{t.label}</option>
            ))}
          </select>
        </label>
      </section>

      <section className={card}>
        <h2 className="font-semibold">Elenco componenti</h2>
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Righe per pagina</span>
          <input
            type="number"
            min={10}
            max={200}
            className={`${inp} w-24`}
            defaultValue={prefs.pageSize}
            key={`ps-${prefs.pageSize}`}
            onBlur={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n) && n > 0) update.mutate({ pageSize: n });
            }}
          />
        </label>

        <div>
          <p className="mb-2 text-sm text-muted-foreground">Colonne visibili e ordine</p>
          <ul className="divide-y divide-border rounded border border-border">
            {order.map((k, i) => (
              <li key={k} className="flex items-center gap-3 px-3 py-2 text-sm">
                <input type="checkbox" checked={!!visible[k]} onChange={() => toggle(k)} className="h-4 w-4" aria-label={`Mostra colonna ${colLabel(k)}`} />
                <span className="flex-1">{colLabel(k)}</span>
                <button onClick={() => move(k, -1)} disabled={i === 0} className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Sposta su ${colLabel(k)}`}>▲</button>
                <button onClick={() => move(k, 1)} disabled={i === order.length - 1} className="px-1 text-muted-foreground hover:text-foreground disabled:opacity-30" aria-label={`Sposta giù ${colLabel(k)}`}>▼</button>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <LabelPrefsSection />

      {update.isError && <p className="text-sm text-red-500">Salvataggio non riuscito. Riprova.</p>}
      <p className="text-xs text-muted-foreground">
        Le preferenze sono salvate sul tuo profilo e si applicano automaticamente.
      </p>
    </div>
  );
}

/** UI sound settings: on/off, style, volume, interface sounds, and a preview of every sound. */
function SoundSection() {
  const prefs = usePrefs();
  const update = useUpdatePrefs();
  const [vol, setVol] = useState(prefs.soundVolume);
  useEffect(() => { setVol(prefs.soundVolume); }, [prefs.soundVolume]);

  return (
    // Every control here plays what it sets.
    <section className={card} data-sound="none">
      <h2 className="font-semibold">Suoni</h2>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Suoni interfaccia</span>
        <input type="checkbox" checked={prefs.soundEnabled} className="h-4 w-4"
          onChange={(e) => {
            update.mutate({ soundEnabled: e.target.checked });
            configureSound({ enabled: e.target.checked });
            if (e.target.checked) previewSound('success');
          }} />
      </label>
      {prefs.soundEnabled && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Stile</span>
          <select className={inp} value={prefs.soundStyle}
            onChange={(e) => {
              const style = e.target.value as SoundStyle;
              update.mutate({ soundStyle: style });
              configureSound({ style });
              previewSound('success');
            }}>
            {SOUND_STYLES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
      )}
      {prefs.soundEnabled && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Volume</span>
          <input
            type="range" min={0} max={1} step={0.05} value={vol} className="w-40 cursor-pointer"
            onChange={(e) => { const v = Number(e.target.value); setVol(v); configureSound({ volume: v }); }}
            onPointerUp={() => { update.mutate({ soundVolume: vol }); previewSound('success'); }}
            onKeyUp={(e) => { if (e.key !== 'Tab') { update.mutate({ soundVolume: vol }); previewSound('success'); } }}
          />
        </label>
      )}
      {prefs.soundEnabled && (
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Clic, aperture e chiusure</span>
          <input type="checkbox" checked={prefs.soundClicks} className="h-4 w-4"
            onChange={(e) => {
              update.mutate({ soundClicks: e.target.checked });
              configureSound({ clicks: e.target.checked });
              if (e.target.checked) previewSound('click');
            }} />
        </label>
      )}
      {prefs.soundEnabled && (
        <div role="group" aria-labelledby="sound-preview" className="space-y-2">
          <p id="sound-preview" className="text-sm text-muted-foreground">Ascolta</p>
          <div className="flex flex-wrap gap-2">
            {SOUND_TYPES.map((s) => (
              <button key={s.key} type="button" onClick={() => previewSound(s.key)}
                className="rounded-md border border-border px-3 py-1.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                {s.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

const SIZE_PRESETS: { label: string; w: number; h: number }[] = [
  { label: '50 × 30 mm', w: 50, h: 30 },
  { label: '40 × 30 mm', w: 40, h: 30 },
  { label: '60 × 40 mm', w: 60, h: 40 },
  { label: '100 × 50 mm', w: 100, h: 50 },
];

/** Print-label customisation: size, QR position/size, which values to print. */
function LabelPrefsSection() {
  const prefs = usePrefs();
  const update = useUpdatePrefs();

  // Working copy, (re)seeded from saved prefs until the user starts editing.
  const [lab, setLab] = useState<LabelPrefs>(prefs.label);
  const [dirty, setDirty] = useState(false);
  const savedKey = JSON.stringify(prefs.label);
  useEffect(() => {
    if (!dirty) setLab(prefs.label);
  }, [savedKey, dirty]); // eslint-disable-line react-hooks/exhaustive-deps

  // Preview updates immediately; the save is debounced so dragging a colour or
  // toggling several options sends one request, not one per change.
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  function set(patch: Partial<LabelPrefs>) {
    const next = { ...lab, ...patch };
    setDirty(true);
    setLab(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => update.mutate({ label: next }), 400);
  }
  function reset() {
    if (saveTimer.current) clearTimeout(saveTimer.current); // drop a pending debounced save
    setDirty(true);
    setLab(DEFAULT_LABEL_PREFS);
    update.mutate({ label: DEFAULT_LABEL_PREFS });
  }

  // Live preview of a representative QR label.
  const [html, setHtml] = useState<string | null>(null);
  const labKey = JSON.stringify(lab);
  useEffect(() => {
    let alive = true;
    buildLabelHtml({ code: 'R-0001', name: 'Resistenza 10kΩ 0603', qr: true }, lab).then((h) => { if (alive) setHtml(h); });
    return () => { alive = false; };
  }, [labKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const presetValue = SIZE_PRESETS.find((p) => p.w === lab.widthMm && p.h === lab.heightMm)?.label ?? 'custom';
  const scale = Math.min(3, 150 / lab.widthMm);

  return (
    <section className={card}>
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Etichette di stampa</h2>
        <button
          type="button"
          onClick={reset}
          className="rounded-md border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          Ripristina predefiniti
        </button>
      </div>

      {/* Dimensione */}
      <div className="space-y-2">
        <label className="flex items-center justify-between gap-3 text-sm">
          <span className="text-muted-foreground">Dimensione</span>
          <select
            className={inp}
            value={presetValue}
            onChange={(e) => {
              const p = SIZE_PRESETS.find((x) => x.label === e.target.value);
              if (p) set({ widthMm: p.w, heightMm: p.h });
            }}
          >
            {SIZE_PRESETS.map((p) => <option key={p.label} value={p.label}>{p.label}</option>)}
            <option value="custom">Personalizzata…</option>
          </select>
        </label>
        <div className="flex items-center justify-end gap-2 text-sm">
          <span className="text-xs text-muted-foreground">Larghezza</span>
          <NumInput aria-label="Larghezza etichetta (mm)" min={20} max={120} className={`${inp} w-20`} value={lab.widthMm} onCommit={(n) => set({ widthMm: n })} />
          <span className="text-xs text-muted-foreground">× Altezza</span>
          <NumInput aria-label="Altezza etichetta (mm)" min={15} max={120} className={`${inp} w-20`} value={lab.heightMm} onCommit={(n) => set({ heightMm: n })} />
          <span className="text-xs text-muted-foreground">mm</span>
        </div>
      </div>

      {/* Margine interno */}
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Margine (mm)</span>
        <NumInput min={0} max={10} step={0.5} className={`${inp} w-24`} value={lab.marginMm} onCommit={(n) => set({ marginMm: n })} />
      </label>

      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Risoluzione della stampante</span>
        <select className={inp} value={lab.dpi} onChange={(e) => set({ dpi: Number(e.target.value) })}>
          <option value={203}>203 dpi (la più comune)</option>
          <option value={300}>300 dpi</option>
          <option value={600}>600 dpi</option>
        </select>
      </label>
      <p className="text-xs text-muted-foreground">
        Il QR viene disegnato sui punti della stampante, così è più nitido: può risultare più piccolo della dimensione scelta. Se il testo è lungo, il QR si restringe quanto basta per lasciargli posto, restando facile da leggere.
        La risoluzione è scritta nelle caratteristiche della stampante. Per testo e QR è consigliato il nero pieno: le stampanti termiche non hanno i grigi.
      </p>

      {/* QR */}
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Mostra QR</span>
        <input type="checkbox" checked={lab.qrEnabled} onChange={(e) => set({ qrEnabled: e.target.checked })} className="h-4 w-4" />
      </label>
      {/* QR sub-options appear only when the QR is enabled (no disabled/dimmed rows). */}
      {lab.qrEnabled && (
        <>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Posizione QR</span>
            <select className={inp} value={lab.qrPosition}
              onChange={(e) => set({ qrPosition: e.target.value as 'left' | 'right' })}>
              <option value="left">Sinistra</option>
              <option value="right">Destra</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Dimensione massima QR (mm)</span>
            <NumInput min={8} max={Math.round(lab.heightMm - 2 * lab.marginMm)} className={`${inp} w-24`} value={lab.qrSizeMm} onCommit={(n) => set({ qrSizeMm: n })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Spazio QR–testo (mm)</span>
            <NumInput min={0} max={20} step={0.5} className={`${inp} w-24`} value={lab.gapMm} onCommit={(n) => set({ gapMm: n })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Correzione errori</span>
            <select className={inp} value={lab.qrEcLevel}
              onChange={(e) => set({ qrEcLevel: e.target.value as 'L' | 'M' | 'Q' | 'H' })}>
              <option value="L">Bassa (L · 7%)</option>
              <option value="M">Media (M · 15%)</option>
              <option value="Q">Alta (Q · 25%)</option>
              <option value="H">Massima (H · 30%)</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Zona di rispetto (moduli)</span>
            <NumInput min={0} max={8} step={1} className={`${inp} w-24`} value={lab.qrMarginModules} onCommit={(n) => set({ qrMarginModules: Math.round(n) })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Colore moduli</span>
            <input type="color" className="h-8 w-12 cursor-pointer rounded border border-border bg-background" value={lab.qrColor}
              onChange={(e) => set({ qrColor: e.target.value })} />
          </label>
          <label className="flex items-center justify-between gap-3 text-sm">
            <span className="text-muted-foreground">Logo nel QR</span>
            <input type="checkbox" checked={lab.logoInQr} onChange={(e) => set({ logoInQr: e.target.checked })} className="h-4 w-4" />
          </label>
          {lab.logoInQr && (
            <label className="flex items-center justify-between gap-3 text-sm">
              <span className="text-muted-foreground">Dimensione logo (%)</span>
              <NumInput min={10} max={40} step={1} className={`${inp} w-24`} value={lab.qrLogoScale} onCommit={(n) => set({ qrLogoScale: n })} />
            </label>
          )}
          {lab.logoInQr && lab.qrEcLevel !== 'H' && (
            <p className="text-xs text-amber-600 dark:text-amber-400">
              Con il logo al centro è consigliata la correzione errori Massima (H) per restare leggibile.
            </p>
          )}
        </>
      )}

      {/* Valori stampati */}
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Valori stampati</p>
        <div className="space-y-2 rounded border border-border p-3">
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={lab.showCode} onChange={(e) => set({ showCode: e.target.checked })} className="h-4 w-4" />
            <span>Codice</span>
          </label>
          <label className="flex items-center gap-3 text-sm">
            <input type="checkbox" checked={lab.showName} onChange={(e) => set({ showName: e.target.checked })} className="h-4 w-4" />
            <span>Nome</span>
          </label>
        </div>
      </div>

      {/* Testo e layout */}
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Allineamento testo</span>
        <select className={inp} value={lab.textAlign}
          onChange={(e) => set({ textAlign: e.target.value as 'left' | 'center' | 'right' })}>
          <option value="left">Sinistra</option>
          <option value="center">Centro</option>
          <option value="right">Destra</option>
        </select>
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Colore testo</span>
        <input type="color" className="h-8 w-12 cursor-pointer rounded border border-border bg-background" value={lab.textColor}
          onChange={(e) => set({ textColor: e.target.value })} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Dimensione testo Codice (mm)</span>
        <NumInput min={1.2} max={12} step={0.1} className={`${inp} w-24`} value={lab.codeFontMm} onCommit={(n) => set({ codeFontMm: n })} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Dimensione testo Nome (mm)</span>
        <NumInput min={1} max={12} step={0.1} className={`${inp} w-24`} value={lab.nameFontMm} onCommit={(n) => set({ nameFontMm: n })} />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Adatta il Nome allo spazio (se senza Codice)</span>
        <input type="checkbox" checked={lab.nameAutoFit} onChange={(e) => set({ nameAutoFit: e.target.checked })} className="h-4 w-4" />
      </label>
      <label className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">Bordo etichetta</span>
        <input type="checkbox" checked={lab.border} onChange={(e) => set({ border: e.target.checked })} className="h-4 w-4" />
      </label>

      <p className="text-xs text-muted-foreground">
        Le dimensioni del testo valgono per le etichette con QR; se codice e nome sono lunghi si riducono quanto basta per starci. In quelle di sole scritte delle ubicazioni il testo riempie da solo tutta l’etichetta.
      </p>

      {/* Live preview */}
      <div>
        <p className="mb-2 text-sm text-muted-foreground">Anteprima</p>
        <div className="flex justify-center rounded border border-border bg-white p-4">
          <div style={{ width: `calc(${lab.widthMm}mm * ${scale})`, height: `calc(${lab.heightMm}mm * ${scale})` }}>
            {html && (
              <iframe
                title="Anteprima etichetta"
                srcDoc={html}
                scrolling="no"
                className="border border-border bg-white"
                style={{ width: `${lab.widthMm}mm`, height: `${lab.heightMm}mm`, transform: `scale(${scale})`, transformOrigin: 'top left' }}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Number field that can be cleared while typing: it commits on blur or Enter
 * (clamped to min/max), and reverts if the text isn't a number.
 */
function NumInput({
  value,
  onCommit,
  min,
  max,
  step,
  className,
  ...rest
}: {
  value: number;
  onCommit: (n: number) => void;
  min?: number;
  max?: number;
  step?: number;
  className?: string;
  'aria-label'?: string;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const commit = () => {
    const n = Number(text.replace(',', '.'));
    if (text.trim() === '' || !Number.isFinite(n)) {
      setText(String(value));
      return;
    }
    const clamped = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, n));
    setText(String(clamped));
    if (clamped !== value) onCommit(clamped);
  };
  return (
    <input
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      className={className}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
      {...rest}
    />
  );
}
