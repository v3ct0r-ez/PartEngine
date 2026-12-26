'use client';

import { toast } from '@/components/ui-dialogs';
import { playSound } from '@/lib/sound';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useState } from 'react';

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: 1 },
        },
        // No mutation may fail silently: unless it handles its own error
        // (onError) or shows it inline (meta.inlineError), show a toast.
        mutationCache: new MutationCache({
          onError: (error, _vars, _ctx, mutation) => {
            playSound('error');
            if (mutation.options.onError || mutation.meta?.inlineError) return;
            toast((error as Error)?.message || 'Operazione non riuscita', 'error');
          },
          // Nor succeed silently (after onSuccess, whose own sound wins), except
          // what the user doesn't wait for (meta.silent) or cancelled (null).
          onSettled: (data, error, _vars, _ctx, mutation) => {
            if (!error && data !== null && !mutation.meta?.silent) playSound('success');
          },
        }),
      }),
  );
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}
