'use client';

import { useDismiss } from '@/lib/hooks';
import { ui } from '@/lib/ui';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';

export interface LocationOption {
  id: string;
  code: string;
  /** Shown after the code, e.g. the quantity in that slot. */
  note?: string;
}

type Row = { key: string; group: string; count: number } | { key: string; option: LocationOption; nested: boolean };

/** With few slots there is nothing to tidy up: show them all at once. */
const SHOW_ALL_UP_TO = 8;

const natural = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/** "A-01-16" → "A-01"; a main location has no group. */
const groupOf = (code: string) => /^(.+-\d+)-\d+$/.exec(code)?.[1] ?? null;

/**
 * Picks a location from a list where the slots are gathered under their main
 * location, which opens and closes. Typing (or scanning) a code filters the
 * slots; ↑/↓ move, →/← open and close, Enter picks, Escape closes.
 */
export function LocationSelect({
  label,
  value,
  onChange,
  options,
  empty,
}: {
  label: string;
  value: string;
  onChange: (id: string) => void;
  options: LocationOption[];
  /** Why there is nothing to choose. */
  empty?: string;
}) {
  const id = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  const [active, setActive] = useState('');

  const selected = options.find((o) => o.id === value);
  const text = query.trim().toLowerCase();

  const rows = useMemo(() => {
    const groups = new Map<string, LocationOption[]>();
    const list: Row[] = [];
    const shown = options.filter((o) => o.code.toLowerCase().includes(text)).sort((a, b) => natural(a.code, b.code));
    for (const o of shown) {
      const group = groupOf(o.code);
      if (group === null) list.push({ key: o.id, option: o, nested: false });
      else groups.set(group, [...(groups.get(group) ?? []), o]);
    }
    for (const [group, slots] of groups) {
      list.push({ key: `group ${group}`, group, count: slots.length });
      if (text || openGroups.has(group)) list.push(...slots.map((o) => ({ key: o.id, option: o, nested: true })));
    }
    return list;
  }, [options, text, openGroups]);

  // While filtering, Enter takes the exact code (a scan) or else the first slot.
  const exact = rows.find((r) => 'option' in r && r.option.code.toLowerCase() === text);
  const current =
    rows.find((r) => r.key === active) ?? exact ?? (text ? rows.find((r) => 'option' in r) : undefined) ?? rows[0];

  const close = useCallback(() => setIsOpen(false), []);
  useDismiss(rootRef, close, isOpen);

  function open(typed = '') {
    const groups = options.map((o) => groupOf(o.code)).filter((g) => g !== null);
    const start = options.length <= SHOW_ALL_UP_TO ? groups : selected ? [groupOf(selected.code) ?? ''] : [];
    setOpenGroups(new Set(start));
    setQuery(typed);
    setActive(typed ? '' : (selected?.id ?? ''));
    setIsOpen(true);
  }
  function pick(option: LocationOption) {
    onChange(option.id);
    close();
    triggerRef.current?.focus();
  }
  function toggle(group: string, show = !openGroups.has(group)) {
    const next = new Set(openGroups);
    if (show) next.add(group);
    else next.delete(group);
    setOpenGroups(next);
    setActive(`group ${group}`);
  }

  useEffect(() => {
    // Also when a group opens: the list gets taller and could end off screen.
    if (isOpen) panelRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, openGroups]);
  const currentKey = current?.key;
  useEffect(() => {
    if (isOpen) panelRef.current?.querySelector('[data-active]')?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, currentKey]);

  function onKeyDown(e: React.KeyboardEvent) {
    const move = (step: number) => {
      const i = rows.findIndex((r) => r.key === currentKey);
      const next = rows[Math.min(Math.max(i + step, 0), rows.length - 1)];
      if (next) setActive(next.key);
    };
    if (e.key === 'ArrowDown') move(1);
    else if (e.key === 'ArrowUp') move(-1);
    else if (e.key === 'ArrowRight' && !text && current && 'group' in current) toggle(current.group, true);
    else if (e.key === 'ArrowLeft' && !text && current) {
      const group = 'group' in current ? current.group : groupOf(current.option.code);
      if (group !== null) toggle(group, false);
    } else if (e.key === 'Enter') {
      if (current && 'option' in current) pick(current.option);
      else if (current && !text) toggle(current.group);
    } else if (e.key === 'Escape') {
      e.stopPropagation(); // only this list, not the dialog around it
      close();
      triggerRef.current?.focus();
    } else return;
    e.preventDefault(); // Enter must not submit a surrounding form
  }

  const rowId = (key: string) => `${id}-${key.replace(/\s/g, '_')}`;

  return (
    <div className="flex flex-col gap-1">
      <span id={`${id}-label`} className="text-xs text-muted-foreground">{label}</span>
      <div
        ref={rootRef}
        className="relative"
        onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) close(); }}
      >
        <button
          ref={triggerRef}
          id={`${id}-trigger`}
          type="button"
          disabled={options.length === 0}
          aria-haspopup="tree"
          aria-expanded={isOpen}
          aria-labelledby={`${id}-label ${id}-trigger`}
          onClick={() => (isOpen ? close() : open())}
          onKeyDown={(e) => {
            // Like a native list: the arrows open it, and typing looks for a code.
            const typed = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
            if (isOpen || (!typed && e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return;
            e.preventDefault();
            open(typed ? e.key : '');
          }}
          className={`${ui.input} flex w-full min-w-40 items-center justify-between gap-2 text-left disabled:opacity-60`}
        >
          <span className="truncate">{selected ? <OptionText option={selected} /> : '—'}</span>
          <Chevron className="rotate-90 text-muted-foreground" />
        </button>
        {isOpen && (
          <div ref={panelRef} className="absolute z-20 mt-1 w-full min-w-56 rounded-md border border-border bg-background shadow-lg">
            <div className="border-b border-border p-1.5">
              <input
                autoFocus
                className={`${ui.input} w-full`}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(''); }}
                onKeyDown={onKeyDown}
                placeholder="Cerca o scansiona (A-01-3)"
                aria-label={`Cerca: ${label}`}
                role="combobox"
                aria-haspopup="tree"
                aria-expanded
                aria-controls={`${id}-tree`}
                aria-activedescendant={current ? rowId(current.key) : undefined}
                autoComplete="off"
              />
            </div>
            {rows.length === 0 && <p className="px-3 py-2 text-sm text-muted-foreground">Nessuno slot con questo codice.</p>}
            <div id={`${id}-tree`} role="tree" aria-labelledby={`${id}-label`} className="max-h-64 overflow-y-auto">
              {rows.map((row) => {
                const isCurrent = row.key === currentKey;
                const isGroup = 'group' in row;
                const expanded = isGroup && (text !== '' || openGroups.has(row.group));
                return (
                  <div
                    key={row.key}
                    id={rowId(row.key)}
                    role="treeitem"
                    aria-level={isGroup || !row.nested ? 1 : 2}
                    aria-expanded={isGroup ? expanded : undefined}
                    aria-selected={isGroup ? undefined : row.option.id === value}
                    data-active={isCurrent || undefined}
                    onMouseDown={(e) => e.preventDefault()} // the focus stays in the search box
                    onClick={() => (isGroup ? toggle(row.group) : pick(row.option))}
                    className={`flex cursor-pointer items-center gap-2 py-1.5 pr-3 text-sm hover:bg-muted ${isCurrent ? 'bg-muted' : ''} ${
                      isGroup ? 'pl-2 font-medium' : row.nested ? 'pl-8' : 'pl-3'
                    } ${!isGroup && row.option.id === value ? 'font-semibold text-primary' : ''}`}
                  >
                    {isGroup ? (
                      <>
                        <Chevron className={`text-muted-foreground transition-transform ${expanded ? 'rotate-90' : ''}`} />
                        <span className="font-mono">{row.group}</span>
                        <span className="text-xs font-normal text-muted-foreground">{row.count} slot</span>
                      </>
                    ) : (
                      <OptionText option={row.option} />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
      {empty && <span className="text-xs text-amber-600">{empty}</span>}
    </div>
  );
}

function OptionText({ option }: { option: LocationOption }) {
  return (
    <>
      <span className="font-mono">{option.code}</span>
      {option.note && <span className="ml-1.5 text-xs font-normal text-muted-foreground">{option.note}</span>}
    </>
  );
}

function Chevron({ className = '' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`shrink-0 ${className}`}>
      <path d="M6 3.5 10.5 8 6 12.5" />
    </svg>
  );
}
