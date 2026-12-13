'use client';

import { useState } from 'react';
import Link from 'next/link';
import clsx from 'clsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '../../providers';
import { Empty, ErrorNote, Loading, Panel } from '@/components/ui';

interface Site {
  locationId: string;
  name: string;
  city: string | null;
  mallName: string | null;
  lead: string | null;
  required: number | null;
  selected: number;
  ytj: number;
  active: number;
  onNotice: number;
  onBreak: number;
  open: number | null;
  leftThisMonth: number;
  abscondedThisMonth: number;
  statusNote: string | null;
}

interface Dashboard {
  date: string;
  totals: Record<'required' | 'selected' | 'ytj' | 'active' | 'open' | 'onBreak' | 'leftThisMonth' | 'abscondedThisMonth', number>;
  sites: Site[];
}

export default function StaffingPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [city, setCity] = useState('');
  const dash = useQuery({ queryKey: ['staffing'], queryFn: () => api<Dashboard>('/staffing/dashboard') });
  const note = useMutation({
    mutationFn: (v: { id: string; statusNote: string | null }) =>
      api(`/staffing/sites/${v.id}/status-note`, { method: 'PATCH', body: JSON.stringify({ statusNote: v.statusNote }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['staffing'] }),
  });

  const d = dash.data;
  const cities = [...new Set((d?.sites ?? []).map((s) => s.city).filter(Boolean) as string[])].sort();
  const sites = (d?.sites ?? []).filter((s) => !city || s.city === city);
  const manage = can('deployment.manage');

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">Staffing</h1>
          <p className="mt-1 text-sm text-muted">Required, selected, yet to join and active, site by site.</p>
        </div>
        <div className="flex items-end gap-3">
          {cities.length > 1 ? (
            <label className="text-sm text-muted">
              <span className="mb-1 block">City</span>
              <select
                value={city}
                onChange={(e) => setCity(e.target.value)}
                className="rounded border border-line bg-surface px-3 py-1.5 text-sm text-ink"
              >
                <option value="">All</option>
                {cities.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </label>
          ) : null}
          {manage ? (
            <Link
              href="/staffing/import"
              className="rounded border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:bg-ground"
            >
              Import mastersheet
            </Link>
          ) : null}
        </div>
      </header>

      {dash.error ? <ErrorNote message={(dash.error as Error).message} /> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Fig label="Required" value={d?.totals.required} />
        <Fig label="Selected" value={d?.totals.selected} />
        <Fig label="Yet to join" value={d?.totals.ytj} />
        <Fig label="Active" value={d?.totals.active} tone="good" />
        <Fig label="Open" value={d?.totals.open} tone={d && d.totals.open > 0 ? 'warn' : undefined} />
        <Fig label="On break" value={d?.totals.onBreak} />
        <Fig
          label="Left this month"
          value={d?.totals.leftThisMonth}
          sub={d && d.totals.abscondedThisMonth > 0 ? `${d.totals.abscondedThisMonth} absconded` : undefined}
        />
      </div>

      <Panel title="Sites">
        {dash.isLoading ? (
          <Loading />
        ) : sites.length === 0 ? (
          <Empty title="No sites yet. Import the mastersheet to start." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-normal">Site</th>
                  <th className="px-2 py-2 font-normal">Lead</th>
                  {['Required', 'Selected', 'YTJ', 'Active', 'Open', 'Break', 'Left (month)'].map((h) => (
                    <th key={h} className="px-2 py-2 text-right font-normal">
                      {h}
                    </th>
                  ))}
                  <th className="px-4 py-2 font-normal">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sites.map((s) => (
                  <tr key={s.locationId} className="align-top">
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{s.name}</span>
                      {s.mallName && s.mallName !== s.name ? (
                        <span className="block text-xs text-muted">{s.mallName}</span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2.5 text-muted">{s.lead ?? '—'}</td>
                    <Num>{s.required ?? '—'}</Num>
                    <Num>{s.selected}</Num>
                    <Num>{s.ytj}</Num>
                    <Num strong>{s.active}</Num>
                    <Num warn={(s.open ?? 0) > 0}>{s.open ?? '—'}</Num>
                    <Num>{s.onBreak}</Num>
                    <Num warn={s.abscondedThisMonth > 0}>
                      {s.leftThisMonth}
                      {s.abscondedThisMonth > 0 ? ` (${s.abscondedThisMonth} abs.)` : ''}
                    </Num>
                    <td className="max-w-md px-4 py-2.5 text-xs text-muted">
                      {manage ? (
                        <button
                          type="button"
                          className="text-left hover:text-ink"
                          title="Edit status"
                          onClick={() => {
                            const v = window.prompt(`Status for ${s.name}`, s.statusNote ?? '');
                            if (v !== null) note.mutate({ id: s.locationId, statusNote: v.trim() || null });
                          }}
                        >
                          {s.statusNote || <span className="italic">Add status</span>}
                        </button>
                      ) : (
                        s.statusNote ?? ''
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="text-xs text-muted">
        Selected = active + yet to join. Open = required − active − yet to join. Active includes people serving notice.
      </p>
    </div>
  );
}

function Fig({ label, value, sub, tone }: { label: string; value?: number; sub?: string; tone?: 'good' | 'warn' }) {
  return (
    <div className="rounded border border-line bg-surface px-3 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p className={clsx('data mt-1 text-2xl font-medium', tone === 'good' && 'text-deepsea', tone === 'warn' && 'text-oxide')}>
        {value ?? <span className="text-muted">&mdash;</span>}
      </p>
      {sub ? <p className="text-xs text-oxide">{sub}</p> : null}
    </div>
  );
}

function Num({ children, strong, warn }: { children: React.ReactNode; strong?: boolean; warn?: boolean }) {
  return (
    <td className={clsx('data whitespace-nowrap px-2 py-2.5 text-right', strong && 'font-semibold', warn && 'text-oxide')}>
      {children}
    </td>
  );
}
