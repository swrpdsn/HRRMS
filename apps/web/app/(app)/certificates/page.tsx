'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Empty, ErrorNote, Loading, Tag } from '@/components/ui';
import type { ExpiryRow } from '@/lib/types';

const WINDOWS = [30, 60, 90, 180];

/**
 * The runway: each certificate is a bar measured in days remaining, with zero
 * fixed at the same x position on every row. Anything left of the line has
 * already lapsed, so a supervisor sees the cliff rather than reading dates.
 */
export default function CertificatesPage() {
  const [days, setDays] = useState(90);

  const { data, isLoading, error } = useQuery({
    queryKey: ['expiring', days],
    queryFn: () => api<ExpiryRow[]>(`/certifications/expiring?days=${days}`),
  });

  const rows = data ?? [];
  const lapsed = rows.filter((r) => r.expired);
  const ahead = rows.filter((r) => !r.expired);
  const maxOverdue = Math.max(30, ...lapsed.map((r) => Math.abs(r.daysLeft ?? 0)));

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">Certificates</h1>
          <p className="mt-1 text-sm text-muted">
            Lapsed certificates sit left of the line. Ones marked as gating stop deployment to site.
          </p>
        </div>
        <div className="flex gap-1">
          {WINDOWS.map((w) => (
            <button
              key={w}
              onClick={() => setDays(w)}
              aria-pressed={days === w}
              className={`data rounded border px-2.5 py-1 text-xs ${
                days === w ? 'border-ink bg-ink text-white' : 'border-line bg-surface text-muted'
              }`}
            >
              {w}d
            </button>
          ))}
        </div>
      </header>

      {error ? <ErrorNote message={(error as Error).message} /> : null}

      <div className="rounded border border-line bg-surface">
        {isLoading ? (
          <Loading />
        ) : rows.length === 0 ? (
          <Empty title={`Nothing expires in the next ${days} days.`} />
        ) : (
          <>
            {lapsed.length > 0 ? (
              <Group title={`Already lapsed (${lapsed.length})`}>
                {lapsed.map((r) => (
                  <Row key={r.id} row={r} scale={maxOverdue} horizon={days} />
                ))}
              </Group>
            ) : null}
            {ahead.length > 0 ? (
              <Group title={`Expiring within ${days} days (${ahead.length})`}>
                {ahead.map((r) => (
                  <Row key={r.id} row={r} scale={maxOverdue} horizon={days} />
                ))}
              </Group>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-line last:border-b-0">
      <h2 className="border-b border-line bg-ground/60 px-4 py-2 text-xs font-medium text-muted">{title}</h2>
      <ul className="divide-y divide-line">{children}</ul>
    </div>
  );
}

function Row({ row, scale, horizon }: { row: ExpiryRow; scale: number; horizon: number }) {
  const daysLeft = row.daysLeft ?? 0;
  // Zero sits at 40% across, so overdue bars grow left and remaining bars grow right.
  const zero = 40;
  const width = row.expired
    ? (Math.min(Math.abs(daysLeft), scale) / scale) * zero
    : (Math.min(daysLeft, horizon) / horizon) * (100 - zero);

  return (
    <li className="grid gap-2 px-4 py-3 md:grid-cols-[16rem_1fr_9rem] md:items-center md:gap-4">
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{row.employee.name}</p>
        <p className="data truncate text-xs text-muted">
          {row.employee.code}
          {row.employee.site ? ` · ${row.employee.site}` : ''}
        </p>
      </div>

      <div className="min-w-0">
        <div className="mb-1 flex items-center gap-2">
          <span className="data text-xs">{row.certification.code}</span>
          <span className="truncate text-xs text-muted">{row.certification.name}</span>
          {row.blocksDeployment ? <Tag tone={row.expired ? 'stop' : 'warn'}>Gating</Tag> : null}
        </div>
        <div className="relative h-2 rounded-sm bg-ground" role="img"
             aria-label={row.expired ? `Lapsed ${Math.abs(daysLeft)} days ago` : `${daysLeft} days remaining`}>
          <div className="absolute inset-y-[-3px] w-px bg-ink/40" style={{ left: `${zero}%` }} />
          <div
            className={`absolute inset-y-0 rounded-sm ${row.expired ? 'bg-oxide' : 'bg-deepsea'}`}
            style={
              row.expired
                ? { right: `${100 - zero}%`, width: `${width}%` }
                : { left: `${zero}%`, width: `${width}%` }
            }
          />
        </div>
      </div>

      <div className="md:text-right">
        <p className={`data text-sm ${row.expired ? 'text-oxide' : 'text-ink'}`}>
          {row.expired ? `${Math.abs(daysLeft)}d overdue` : `${daysLeft}d left`}
        </p>
        <p className="data text-xs text-muted">{row.expiresOn?.slice(0, 10) ?? '—'}</p>
      </div>
    </li>
  );
}
