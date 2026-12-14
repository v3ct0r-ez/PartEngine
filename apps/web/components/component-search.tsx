'use client';

import { searchComponents, type ComponentRow } from '@/lib/api';
import { useDismiss } from '@/lib/hooks';
import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useRef, useState } from 'react';

/**
 * Reusable inline component search/picker (a combobox). Debounced; ↑/↓ move the
 * highlight, Enter picks it (never submits a surrounding form), Escape or a
 * click outside closes the list. Calls onPick with the chosen row.
 */
export function ComponentSearch({
  onPick,
  placeholder = 'Cerca componente…',
}: {
  onPick: (c: ComponentRow) => void;
  placeholder?: string;
}) {
  const [q, setQ] = useState('');
  const [debounced, setDebounced] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  useEffect(() => {
    const t = setTimeout(() => setDebounced(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  const { data, isFetching } = useQuery({
    queryKey: ['comp-search', debounced],
    queryFn: () => searchComponents({ q: debounced, limit: 8 }),
    enabled: debounced.length >= 1,
  });
  const items = data?.items ?? [];
  useEffect(() => setActive(0), [debounced]);
  useDismiss(rootRef, useCallback(() => setOpen(false), []), open);

  const pick = (c: ComponentRow) => {
    onPick(c);
    setQ('');
    setDebounced('');
    setOpen(false);
  };

  const showList = open && q.trim().length > 0;

  return (
    <div className="relative" ref={rootRef}>
      <input
        className="w-full rounded border border-border bg-background px-2 py-1.5 text-sm"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            setOpen(true);
            setActive((i) => Math.min(i + 1, Math.max(items.length - 1, 0)));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === 'Enter') {
            // Inside a <form> (e.g. purchase orders) Enter must pick, not submit.
            e.preventDefault();
            const c = items[active];
            if (showList && c) pick(c);
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={showList && items[active] ? `${listId}-${items[active].id}` : undefined}
      />
      {showList && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-10 mt-1 max-h-60 w-full overflow-y-auto rounded-md border border-border bg-background shadow-lg"
        >
          {items.map((c, i) => (
            <li key={c.id} id={`${listId}-${c.id}`} role="option" aria-selected={i === active}>
              <button
                type="button"
                tabIndex={-1}
                onMouseEnter={() => setActive(i)}
                onClick={() => pick(c)}
                className={`flex w-full items-center gap-2 px-3 py-2 text-left text-sm ${i === active ? 'bg-muted' : 'hover:bg-muted'}`}
              >
                <span className="font-mono text-xs">{c.internalCode}</span>
                <span>{c.name}</span>
              </button>
            </li>
          ))}
          {items.length === 0 && (
            <li className="px-3 py-2 text-sm text-muted-foreground">
              {isFetching || q.trim() !== debounced ? 'Ricerca…' : 'Nessun componente trovato'}
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
