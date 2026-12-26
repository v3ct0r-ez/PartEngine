'use client';

import { playSound } from '@/lib/sound';
import { useEffect, useId, useRef, type ReactNode } from 'react';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Shared modal dialog: role="dialog" + aria-modal, Escape closes, focus moves
 * into the dialog (first field) and is kept there (Tab cycles), and returns to
 * the element that opened it. A backdrop click does NOT close by default, so a
 * half-filled form is never lost by a stray click (pass dismissOnBackdrop for
 * read-only dialogs).
 */
export function Modal({
  title,
  onClose,
  children,
  size = 'md',
  dismissOnBackdrop = false,
  closeOnEscape = true,
  z = 'z-30',
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl';
  dismissOnBackdrop?: boolean;
  closeOnEscape?: boolean;
  z?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => playSound('open'), []);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const node = ref.current;
    const first = node?.querySelector<HTMLElement>('[autofocus], input, select, textarea') ??
      node?.querySelector<HTMLElement>(FOCUSABLE);
    (first ?? node)?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (!node) return;
      if (e.key === 'Escape' && closeOnEscape) {
        // Only the top-most dialog reacts.
        const dialogs = document.querySelectorAll('[role="dialog"]');
        if (dialogs[dialogs.length - 1] !== node) return;
        e.stopPropagation();
        playSound('close');
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) return;
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && document.activeElement === firstEl) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && document.activeElement === lastEl) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, [closeOnEscape]);

  const width = { sm: 'max-w-sm', md: 'max-w-md', lg: 'max-w-2xl', xl: 'max-w-4xl' }[size];

  return (
    <div
      // m-0: a parent's space-y-* would shift the backdrop down.
      className={`fixed inset-0 !m-0 ${z} flex items-center justify-center bg-black/40 p-4`}
      onMouseDown={(e) => {
        if (!dismissOnBackdrop || e.target !== e.currentTarget) return;
        playSound('close');
        onClose();
      }}
    >
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`max-h-[90vh] w-full ${width} space-y-4 overflow-y-auto rounded-xl border border-border bg-background p-6 shadow-xl focus:outline-none`}
      >
        <div className="flex items-start justify-between gap-4">
          <h2 id={titleId} className="text-lg font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            data-sound="close"
            className="-mr-2 -mt-1 rounded px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            ✕
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
