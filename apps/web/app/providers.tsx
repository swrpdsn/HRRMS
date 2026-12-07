'use client';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { api, signOut as apiSignOut, tokens, type Session } from '@/lib/api';

interface SessionContext {
  session: Session | null;
  ready: boolean;
  setSession: (s: Session | null) => void;
  signOut: () => Promise<void>;
  can: (permission: string) => boolean;
}

const Ctx = createContext<SessionContext | null>(null);

export function useSession(): SessionContext {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error('useSession must be used inside Providers');
  return ctx;
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        defaultOptions: { queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: false } },
      }),
  );
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const router = useRouter();

  useEffect(() => {
    if (!tokens.access() && !tokens.refresh()) {
      setReady(true);
      return;
    }
    api<Session & { userId: string; tenantId: string }>('/auth/me')
      .then((me) => setSession({ email: me.email, employeeId: me.employeeId, permissions: me.permissions }))
      .catch(() => tokens.clear())
      .finally(() => setReady(true));
  }, []);

  const value = useMemo<SessionContext>(
    () => ({
      session,
      ready,
      setSession,
      can: (permission) =>
        Boolean(session?.permissions.includes(permission) || session?.permissions.includes('*')),
      signOut: async () => {
        await apiSignOut();
        setSession(null);
        client.clear();
        router.push('/login');
      },
    }),
    [session, ready, client, router],
  );

  return (
    <QueryClientProvider client={client}>
      <Ctx.Provider value={value}>{children}</Ctx.Provider>
    </QueryClientProvider>
  );
}
