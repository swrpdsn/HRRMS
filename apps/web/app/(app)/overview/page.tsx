'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '../../providers';
import { Empty, Loading, Panel, Tag } from '@/components/ui';
import type { ExpiryRow, LeaveRequestRow, Paged, EmployeeRow } from '@/lib/types';

export default function OverviewPage() {
  const { can } = useSession();

  const people = useQuery({
    queryKey: ['people-count'],
    queryFn: () => api<Paged<EmployeeRow>>('/employees?pageSize=1'),
    enabled: can('employee.read'),
  });

  const expiring = useQuery({
    queryKey: ['expiring', 60],
    queryFn: () => api<ExpiryRow[]>('/certifications/expiring?days=60'),
    enabled: can('certification.read'),
  });

  const inbox = useQuery({
    queryKey: ['leave-inbox'],
    queryFn: () => api<LeaveRequestRow[]>('/leave/inbox'),
  });

  const blocked = expiring.data?.filter((r) => r.expired && r.blocksDeployment) ?? [];

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Overview</h1>
        <p className="mt-1 text-sm text-muted">What needs a decision from you today.</p>
      </header>

      <div className="grid gap-4 sm:grid-cols-3">
        <Figure label="People on roll" value={people.data?.meta.total} href="/employees" />
        <Figure
          label="Certificates expiring in 60 days"
          value={expiring.data?.length}
          href="/certificates"
          tone={expiring.data && expiring.data.length > 0 ? 'warn' : undefined}
        />
        <Figure
          label="Not deployable today"
          value={blocked.length}
          href="/certificates"
          tone={blocked.length > 0 ? 'stop' : undefined}
        />
      </div>

      <Panel title="Leave waiting on you">
        {inbox.isLoading ? (
          <Loading />
        ) : (inbox.data?.length ?? 0) === 0 ? (
          <Empty title="Nothing waiting. Requests appear here when your team applies." />
        ) : (
          <ul className="divide-y divide-line">
            {inbox.data!.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-4 px-4 py-3 text-sm">
                <span>
                  {r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : 'Employee'}
                  <span className="ml-2 text-muted">{r.leaveType.name}</span>
                </span>
                <span className="data text-xs text-muted">
                  {r.fromDate.slice(0, 10)} to {r.toDate.slice(0, 10)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function Figure({
  label,
  value,
  href,
  tone,
}: {
  label: string;
  value: number | undefined;
  href: string;
  tone?: 'warn' | 'stop';
}) {
  return (
    <Link
      href={href}
      className="block rounded border border-line bg-surface px-4 py-4 hover:border-harbour"
    >
      <p className="text-sm text-muted">{label}</p>
      <p className="data mt-2 text-3xl font-medium">
        {value === undefined ? <span className="text-muted">&mdash;</span> : value}
      </p>
      {tone ? (
        <span className="mt-2 inline-block">
          <Tag tone={tone}>{tone === 'stop' ? 'Action needed' : 'Review'}</Tag>
        </span>
      ) : null}
    </Link>
  );
}
