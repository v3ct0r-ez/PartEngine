'use client';

import { lookupAcronym } from '@/lib/glossary';
import { useEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * The classic "?" help bubble: a small circle that explains a field or an
 * acronym on hover, keyboard focus or tap. The bubble is rendered in <body> with
 * a fixed position, so tables and dialogs never clip it.
 *
 * Keep this purely the dot: pair it with an acronym via <AcronymPair> (or the
 * helpers below) so the dot stays vertically centred with the text.
 */
export function InfoDot({ text, className = '' }: { text: string; className?: string }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const hide = () => setAt(null);

  useEffect(() => {
    if (!at) return;
    // Escape closes the tip only, not the dialog around it.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      hide();
    };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('scroll', hide, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('scroll', hide, true);
    };
  }, [at]);

  return (
    <span
      aria-label={text}
      role="img"
      tabIndex={0}
      onMouseEnter={(e) => setAt(e.currentTarget.getBoundingClientRect())}
      onFocus={(e) => setAt(e.currentTarget.getBoundingClientRect())}
      onMouseLeave={hide}
      onBlur={hide}
      // Inside a <label> a tap would otherwise move the focus to the control.
      onClick={(e) => { if (e.currentTarget.closest('label')) e.preventDefault(); }}
      className={`inline-flex h-3.5 w-3.5 shrink-0 cursor-help items-center justify-center rounded-full border border-muted-foreground/50 text-[9px] font-bold leading-none text-muted-foreground ${className}`}
    >
      ?
      {at && createPortal(<Bubble at={at} text={text} />, document.body)}
    </span>
  );
}

const WIDTH = 288;

function Bubble({ at, text }: { at: DOMRect; text: string }) {
  const above = at.bottom > window.innerHeight * 0.6;
  const left = Math.max(8, Math.min(at.left + at.width / 2 - WIDTH / 2, window.innerWidth - WIDTH - 8));
  return (
    <span
      aria-hidden="true"
      data-tip=""
      style={{ left, maxWidth: WIDTH, ...(above ? { bottom: window.innerHeight - at.top + 6 } : { top: at.bottom + 6 }) }}
      className="pointer-events-none fixed z-[100] whitespace-pre-line rounded-md bg-slate-900 px-3 py-2 text-xs font-normal normal-case leading-relaxed tracking-normal text-white shadow-lg dark:border dark:border-slate-600 dark:bg-slate-800"
    >
      {text}
    </span>
  );
}

/** An acronym (or any text) followed by a help dot, vertically centred together. */
function AcronymPair({ label, hint }: { label: ReactNode; hint: string }) {
  return (
    <span className="inline-flex items-center gap-1 align-middle">
      {label}
      <InfoDot text={hint} />
    </span>
  );
}

/** Renders a label followed by an InfoDot when the label is a known acronym. */
export function AcronymLabel({ label, hint }: { label: string; hint?: string }) {
  const text = hint ?? lookupAcronym(label);
  return text ? <AcronymPair label={label} hint={text} /> : <>{label}</>;
}

// Tokens that look like acronyms: 2+ letters, optionally with a (suffix), e.g.
// MPN, RDS(on), VDS, EEPROM.
const TOKEN = /([A-Za-z]{2,}(?:\([A-Za-z]+\))?)/g;

/**
 * Scans arbitrary text and appends an InfoDot after every word that is a known
 * acronym, so any label/heading/cell can get acronym help automatically.
 */
export function AutoAcronyms({ children }: { children: string }): ReactNode {
  const parts: ReactNode[] = [];
  let last = 0;
  let m: RegExpExecArray | null;
  TOKEN.lastIndex = 0;
  while ((m = TOKEN.exec(children)) !== null) {
    const hint = lookupAcronym(m[0]);
    if (!hint) continue;
    if (m.index > last) parts.push(children.slice(last, m.index));
    parts.push(<AcronymPair key={m.index} label={m[0]} hint={hint} />);
    last = m.index + m[0].length;
  }
  if (parts.length === 0) return children;
  if (last < children.length) parts.push(children.slice(last));
  return <>{parts}</>;
}
