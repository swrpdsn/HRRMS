'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Empty, ErrorNote, Loading, Tag } from '@/components/ui';
import type { EmployeeRow, Paged } from '@/lib/types';

const STATUS_TONE: Record<string, 'good' | 'warn' | 'neutral'> = {
  ACTIVE: 'good',
  NOTICE_PERIOD: 'warn',
  SUSPENDED: 'warn',
  EXITED: 'neutral',
};

function title(value: string): string {
  return value.charAt(0) + value.slice(1).toLowerCase().replace(/_/g, ' ');
}

export default function EmployeesPage() {
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  const { data, isLoading, error } = useQuery({
    queryKey: ['employees', search, page],
    queryFn: () =>
      api<Paged<EmployeeRow>>(
        `/employees?page=${page}&pageSize=25${search ? `&search=${encodeURIComponent(search)}` : ''}`,
      ),
  });

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold">People</h1>
          <p className="mt-1 text-sm text-muted">
            Department, grade and site shown as they stand today.
          </p>
        </div>
        <input
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
          placeholder="Search name, code or email"
          className="w-64 rounded border border-line bg-surface px-3 py-1.5 text-sm focus:border-harbour focus:outline-none"
        />
      </header>

      {error ? <ErrorNote message={(error as Error).message} /> : null}

      <div className="overflow-x-auto rounded border border-line bg-surface">
        {isLoading ? (
          <Loading />
        ) : (data?.data.length ?? 0) === 0 ? (
          <Empty title={search ? `No one matches "${search}".` : 'No employees yet.'} />
        ) : (
          <table className="w-full min-w-[46rem] text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">Code</th>
                <th className="px-4 py-2 font-medium">Name</th>
                <th className="px-4 py-2 font-medium">Designation</th>
                <th className="px-4 py-2 font-medium">Site</th>
                <th className="px-4 py-2 font-medium">Engagement</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {data!.data.map((e) => (
                <tr key={e.id} className="hover:bg-ground/60">
                  <td className="data whitespace-nowrap px-4 py-2.5 text-muted">{e.employeeCode}</td>
                  <td className="px-4 py-2.5 font-medium">
                    {e.firstName} {e.lastName}
                    {e.workEmail ? <div className="text-xs font-normal text-muted">{e.workEmail}</div> : null}
                  </td>
                  <td className="px-4 py-2.5 text-muted">{e.current?.designation?.name ?? '—'}</td>
                  <td className="px-4 py-2.5 text-muted">
                    {e.current?.location?.name ?? '—'}
                    {e.current?.projectCode ? (
                      <span className="data ml-2 text-xs">{e.current.projectCode}</span>
                    ) : null}
                  </td>
                  <td className="px-4 py-2.5 text-muted">{title(e.employmentType)}</td>
                  <td className="px-4 py-2.5">
                    <Tag tone={STATUS_TONE[e.status] ?? 'neutral'}>{title(e.status)}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {data && data.meta.totalPages > 1 ? (
        <div className="flex items-center justify-between text-sm text-muted">
          <span className="data">
            {(data.meta.page - 1) * data.meta.pageSize + 1}&ndash;
            {Math.min(data.meta.page * data.meta.pageSize, data.meta.total)} of {data.meta.total}
          </span>
          <div className="flex gap-2">
            <button
              onClick={() => setPage((p) => p - 1)}
              disabled={page <= 1}
              className="rounded border border-line px-2 py-1 disabled:opacity-40"
            >
              Previous
            </button>
            <button
              onClick={() => setPage((p) => p + 1)}
              disabled={page >= data.meta.totalPages}
              className="rounded border border-line px-2 py-1 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
