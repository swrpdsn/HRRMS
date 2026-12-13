'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect } from 'react';
import clsx from 'clsx';
import { useSession } from '../providers';

const NAV: Array<{ href: string; label: string; anyOf?: string[] }> = [
  { href: '/overview', label: 'Overview' },
  { href: '/staffing', label: 'Staffing', anyOf: ['deployment.view_all', 'deployment.lead'] },
  { href: '/deployment', label: 'Daily status', anyOf: ['deployment.view_all', 'deployment.lead'] },
  { href: '/onboarding', label: 'Joining', anyOf: ['onboarding.manage'] },
  { href: '/employees', label: 'People' },
  { href: '/certificates', label: 'Certificates' },
  { href: '/leave', label: 'Leave' },
];

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const { session, ready, signOut, can } = useSession();
  const pathname = usePathname();
  const router = useRouter();

  useEffect(() => {
    if (ready && !session) router.replace('/login');
  }, [ready, session, router]);

  if (!ready) return <p className="p-8 text-sm text-muted">Loading...</p>;
  if (!session) return null;

  return (
    <div className="grid min-h-screen grid-rows-[auto_1fr] md:grid-cols-[13rem_1fr] md:grid-rows-1">
      <nav className="flex gap-1 border-b border-line bg-ink px-4 py-3 md:flex-col md:gap-0 md:border-b-0 md:border-r md:px-0 md:py-5">
        <p className="data mb-0 px-4 text-sm text-white/50 md:mb-6">Workforce</p>
        <div className="flex gap-1 md:flex-col">
          {NAV.filter((item) => !item.anyOf || item.anyOf.some(can)).map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={clsx(
                  'rounded px-4 py-1.5 text-sm md:rounded-none md:border-l-2',
                  active
                    ? 'bg-white/10 text-white md:border-white'
                    : 'text-white/60 hover:text-white md:border-transparent',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
        <div className="ml-auto md:ml-0 md:mt-auto md:px-4 md:pt-8">
          <p className="hidden truncate text-xs text-white/40 md:block">{session.email}</p>
          <button onClick={signOut} className="mt-1 text-xs text-white/60 hover:text-white">
            Sign out
          </button>
        </div>
      </nav>
      <main className="min-w-0 px-5 py-6 md:px-8">{children}</main>
    </div>
  );
}
