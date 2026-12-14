'use client';

import { SideNav } from '@/components/side-nav';
import { useDismiss } from '@/lib/hooks';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';

/** Navigation for narrow windows, where the sidebar is hidden (below md). */
export function MobileNav() {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const pathname = usePathname();
  useEffect(() => setOpen(false), [pathname]); // close after navigating
  useDismiss(ref, useCallback(() => setOpen(false), []), open);

  return (
    <div ref={ref} className="mr-auto md:hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-label="Menu di navigazione"
        className="rounded-md px-3 py-2 text-sm hover:bg-muted"
      >
        ☰ Menu
      </button>
      {open && (
        <div className="absolute left-2 z-40 mt-1 max-h-[80vh] w-64 overflow-y-auto rounded-lg border border-border bg-card p-3 shadow-xl">
          <SideNav />
        </div>
      )}
    </div>
  );
}
