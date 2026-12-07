'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '../../providers';
import { Button, Empty, ErrorNote, Loading, Panel, Tag } from '@/components/ui';
import type { LeaveBalanceRow, LeaveRequestRow } from '@/lib/types';

const STATUS_TONE: Record<string, 'good' | 'warn' | 'neutral' | 'stop'> = {
  APPROVED: 'good',
  PENDING: 'warn',
  REJECTED: 'stop',
  CANCELLED: 'neutral',
};

export default function LeavePage() {
  const { can } = useSession();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const balances = useQuery({
    queryKey: ['leave-balances'],
    queryFn: () => api<LeaveBalanceRow[]>('/leave/balances'),
  });
  const mine = useQuery({
    queryKey: ['leave-mine'],
    queryFn: () => api<LeaveRequestRow[]>('/leave/requests'),
  });
  const inbox = useQuery({
    queryKey: ['leave-inbox'],
    queryFn: () => api<LeaveRequestRow[]>('/leave/inbox'),
    enabled: can('leave.approve'),
  });

  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      api(`/leave/requests/${id}/decision`, { method: 'POST', body: JSON.stringify({ decision }) }),
    onError: (e) => setError(e instanceof Error ? e.message : 'Could not record the decision.'),
    onSuccess: () => {
      setError(null);
      queryClient.invalidateQueries({ queryKey: ['leave-inbox'] });
      queryClient.invalidateQueries({ queryKey: ['leave-mine'] });
    },
  });

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Leave</h1>
        <p className="mt-1 text-sm text-muted">Balances run on the April to March leave year.</p>
      </header>

      {error ? <ErrorNote message={error} /> : null}

      <Panel title="Your balance">
        {balances.isLoading ? (
          <Loading />
        ) : (balances.data?.length ?? 0) === 0 ? (
          <Empty title="No balance has been opened for this leave year yet." />
        ) : (
          <div className="grid gap-px bg-line sm:grid-cols-2 lg:grid-cols-4">
            {balances.data!.map((b) => (
              <div key={b.leaveType.code} className="bg-surface px-4 py-3">
                <p className="text-sm">{b.leaveType.name}</p>
                <p className="data mt-1 text-2xl font-medium">{b.available.toFixed(1)}</p>
                <p className="data mt-0.5 text-xs text-muted">
                  {b.accrued.toFixed(1)} accrued, {b.consumed.toFixed(1)} taken
                </p>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {can('leave.approve') ? (
        <Panel title="Waiting on you">
          {inbox.isLoading ? (
            <Loading />
          ) : (inbox.data?.length ?? 0) === 0 ? (
            <Empty title="No requests are waiting for a decision." />
          ) : (
            <ul className="divide-y divide-line">
              {inbox.data!.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div>
                    <p className="text-sm font-medium">
                      {r.employee ? `${r.employee.firstName} ${r.employee.lastName}` : 'Employee'}
                      <span className="ml-2 font-normal text-muted">{r.leaveType.name}</span>
                    </p>
                    <p className="data text-xs text-muted">
                      {r.fromDate.slice(0, 10)} to {r.toDate.slice(0, 10)} · {Number(r.days).toFixed(1)} day(s)
                    </p>
                    {r.reason ? <p className="mt-1 text-xs text-muted">{r.reason}</p> : null}
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="quiet"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: r.id, decision: 'APPROVED' })}
                    >
                      Approve
                    </Button>
                    <Button
                      variant="danger"
                      disabled={decide.isPending}
                      onClick={() => decide.mutate({ id: r.id, decision: 'REJECTED' })}
                    >
                      Reject
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      <Panel title="Your requests">
        {mine.isLoading ? (
          <Loading />
        ) : (mine.data?.length ?? 0) === 0 ? (
          <Empty title="You have not applied for leave yet." />
        ) : (
          <ul className="divide-y divide-line">
            {mine.data!.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
                <span>
                  {r.leaveType.name}
                  <span className="data ml-3 text-xs text-muted">
                    {r.fromDate.slice(0, 10)} to {r.toDate.slice(0, 10)}
                  </span>
                </span>
                <Tag tone={STATUS_TONE[r.status] ?? 'neutral'}>
                  {r.status.charAt(0) + r.status.slice(1).toLowerCase()}
                </Tag>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
