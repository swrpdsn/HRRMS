'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from '@/lib/api';
import { useSession } from '../providers';
import { Button, ErrorNote, Field } from '@/components/ui';

export default function LoginPage() {
  const router = useRouter();
  const { setSession } = useSession();
  const [tenantSlug, setTenantSlug] = useState('demo-marine');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      setSession(await signIn(tenantSlug.trim(), email.trim(), password));
      router.push('/overview');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not sign in.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <div className="hidden flex-col justify-between bg-ink p-10 text-white lg:flex">
        <p className="data text-sm text-white/50">Workforce</p>
        <div className="max-w-md">
          <h1 className="text-3xl font-semibold leading-tight">
            Every person, every site, every certificate that expires next month.
          </h1>
          <p className="mt-4 text-sm leading-relaxed text-white/60">
            One record per employee, dated so that last quarter&rsquo;s headcount still reconciles after
            this quarter&rsquo;s transfers.
          </p>
        </div>
        <p className="data text-xs text-white/40">Demo tenant: demo-marine</p>
      </div>

      <div className="flex items-center justify-center px-6 py-16">
        <div className="w-full max-w-sm space-y-5">
          <div>
            <h2 className="text-xl font-semibold">Sign in</h2>
            <p className="mt-1 text-sm text-muted">Use the workspace code your HR team gave you.</p>
          </div>
          {error ? <ErrorNote message={error} /> : null}
          <Field label="Workspace" value={tenantSlug} onChange={(e) => setTenantSlug(e.target.value)} />
          <Field
            label="Work email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <Field
            label="Password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
          />
          <Button onClick={submit} disabled={busy || !email || !password} className="w-full py-2">
            {busy ? 'Signing in' : 'Sign in'}
          </Button>
        </div>
      </div>
    </main>
  );
}
