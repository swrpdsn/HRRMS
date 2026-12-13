'use client';

import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, ApiError } from '@/lib/api';
import { useSession } from '../../providers';
import { Button, Empty, ErrorNote, Loading, Panel, Tag } from '@/components/ui';

type Status = 'PRESENT' | 'HALF_DAY' | 'LEAVE' | 'WEEK_OFF' | 'ABSENT' | 'NOT_REPORTED';
type Counts = Record<Status, number> & { deployed: number };

interface SiteDay {
  locationId: string;
  code: string;
  name: string;
  city: string | null;
  requiredHeadcount: number | null;
  minOnSite: number | null;
  weekendFullHouse: boolean;
  neededOnSiteToday: number | null;
  leads: Array<{ employeeId: string; name: string }>;
  counts: Counts;
  onSite: number;
  vacancies: number | null;
  belowMinimum: boolean;
}

interface Day {
  date: string;
  mode: 'LIVE' | 'FROZEN';
  cutoffTime: string;
  cutoffAt: string;
  totals: Counts;
  onSite: number;
  requiredHeadcount: number;
  sites: SiteDay[];
}

interface PersonDay {
  employeeId: string;
  employeeCode: string;
  name: string;
  status: Status;
  workedOnWeekOff: boolean;
  punchInAt: string | null;
  selfieUrl?: string | null;
  markReason: string | null;
  note: string | null;
}

interface SiteDetail {
  date: string;
  mode: 'LIVE' | 'FROZEN';
  site: SiteDay;
  people: PersonDay[];
}

const LABEL: Record<Status, string> = {
  PRESENT: 'Present',
  HALF_DAY: 'Half-day',
  LEAVE: 'Leave',
  WEEK_OFF: 'Week-off',
  ABSENT: 'Absent',
  NOT_REPORTED: 'Not reported',
};

const ORDER: Status[] = ['PRESENT', 'HALF_DAY', 'WEEK_OFF', 'LEAVE', 'ABSENT', 'NOT_REPORTED'];

const toneOf = (s: Status) =>
  s === 'PRESENT' || s === 'HALF_DAY' ? 'good' : s === 'ABSENT' || s === 'NOT_REPORTED' ? 'warn' : 'neutral';

const istToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(
    new Date(),
  );

const time = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))
    : '';

export default function DeploymentPage() {
  const { can } = useSession();
  const [date, setDate] = useState(istToday);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [city, setCity] = useState('');

  const day = useQuery({
    queryKey: ['deployment-day', date],
    queryFn: () => api<Day>(`/deployment/day?date=${date}`),
    refetchInterval: 60_000,
  });

  const cities = useMemo(
    () => [...new Set((day.data?.sites ?? []).map((s) => s.city).filter(Boolean) as string[])].sort(),
    [day.data],
  );
  const sites = (day.data?.sites ?? []).filter((s) => !city || s.city === city);

  if (!can('deployment.view_all') && !can('deployment.lead')) {
    return <ErrorNote message="You do not have access to the deployment view." />;
  }

  const d = day.data;
  const pct = d && d.totals.deployed > 0 ? Math.round((d.onSite / d.totals.deployed) * 100) : null;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold">Deployment</h1>
          <p className="mt-1 text-sm text-muted">
            Who is on site today, site by site.{' '}
            {d ? (
              d.mode === 'FROZEN' ? (
                <Tag tone="neutral">Frozen at {d.cutoffTime}</Tag>
              ) : (
                <Tag tone="good">Live until {d.cutoffTime}</Tag>
              )
            ) : null}
          </p>
        </div>
        <div className="flex items-end gap-3">
          <label className="text-sm text-muted">
            <span className="mb-1 block">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                setDate(e.target.value);
                setSiteId(null);
              }}
              className="rounded border border-line bg-surface px-3 py-1.5 text-sm text-ink"
            />
          </label>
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
        </div>
      </header>

      {day.error ? <ErrorNote message={(day.error as Error).message} /> : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        <Figure label="Deployed" value={d?.totals.deployed} sub={d ? `of ${d.requiredHeadcount} required` : undefined} />
        <Figure label="On site" value={d?.onSite} sub={pct !== null ? `${pct}%` : undefined} tone="good" />
        <Figure label="Week-off" value={d?.totals.WEEK_OFF} />
        <Figure label="Leave" value={d?.totals.LEAVE} />
        <Figure label="Half-day" value={d?.totals.HALF_DAY} />
        <Figure label="Absent" value={d?.totals.ABSENT} tone={d && d.totals.ABSENT > 0 ? 'warn' : undefined} />
        <Figure
          label="Not reported"
          value={d?.totals.NOT_REPORTED}
          tone={d && d.totals.NOT_REPORTED > 0 ? 'warn' : undefined}
        />
      </div>

      <Panel title="Site-wise split">
        {day.isLoading ? (
          <Loading />
        ) : sites.length === 0 ? (
          <Empty title="No sites yet. Set a required headcount for a site, or deploy people to one." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-line text-left text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-normal">Site</th>
                  <th className="px-2 py-2 font-normal">Lead</th>
                  <Th>Required</Th>
                  <Th>Deployed</Th>
                  <Th>On site</Th>
                  <Th>Week-off</Th>
                  <Th>Leave</Th>
                  <Th>Absent</Th>
                  <Th>Not reported</Th>
                  <Th>Vacancies</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {sites.map((s) => (
                  <tr
                    key={s.locationId}
                    onClick={() => setSiteId(s.locationId === siteId ? null : s.locationId)}
                    className={clsx(
                      'cursor-pointer hover:bg-ground',
                      s.locationId === siteId && 'bg-ground',
                    )}
                  >
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{s.name}</span>
                      {s.city ? <span className="ml-2 text-xs text-muted">{s.city}</span> : null}
                      {s.belowMinimum ? (
                        <span className="ml-2">
                          <Tag tone="stop">Below min {s.neededOnSiteToday}</Tag>
                        </span>
                      ) : null}
                    </td>
                    <td className="px-2 py-2.5 text-muted">{s.leads.map((l) => l.name).join(', ') || '—'}</td>
                    <Td>{s.requiredHeadcount ?? '—'}</Td>
                    <Td>{s.counts.deployed}</Td>
                    <Td strong>{s.onSite}</Td>
                    <Td>{s.counts.WEEK_OFF}</Td>
                    <Td>{s.counts.LEAVE}</Td>
                    <Td warn={s.counts.ABSENT > 0}>{s.counts.ABSENT}</Td>
                    <Td warn={s.counts.NOT_REPORTED > 0}>{s.counts.NOT_REPORTED}</Td>
                    <Td warn={(s.vacancies ?? 0) > 0}>{s.vacancies ?? '—'}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {siteId ? <SitePanel siteId={siteId} date={date} canCorrect={can('deployment.manage')} /> : null}
    </div>
  );
}

function SitePanel({ siteId, date, canCorrect }: { siteId: string; date: string; canCorrect: boolean }) {
  const qc = useQueryClient();
  const detail = useQuery({
    queryKey: ['deployment-site', siteId, date],
    queryFn: () => api<SiteDetail>(`/deployment/day/sites/${siteId}?date=${date}`),
  });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['deployment-site', siteId, date] });
    qc.invalidateQueries({ queryKey: ['deployment-day', date] });
  };

  const allPresent = useMutation({
    mutationFn: () =>
      api<{ marked: number }>('/deployment/marks/all-present', {
        method: 'POST',
        body: JSON.stringify({ locationId: siteId, date, mark: 'PRESENT' }),
      }),
    onSuccess: refresh,
  });

  const mark = useMutation({
    mutationFn: (v: { employeeId: string; mark: 'PRESENT' | 'ABSENT' | 'HALF_DAY' | 'CLEAR'; reason?: string }) =>
      api('/deployment/marks', { method: 'POST', body: JSON.stringify({ ...v, date }) }),
    onSuccess: refresh,
  });

  const correct = useMutation({
    mutationFn: (v: { employeeId: string; status: Status; note: string }) =>
      api(`/deployment/day/${v.employeeId}`, {
        method: 'PATCH',
        body: JSON.stringify({ date, status: v.status, note: v.note }),
      }),
    onSuccess: refresh,
  });

  const err = (mark.error ?? correct.error ?? allPresent.error) as ApiError | null;
  const frozen = detail.data?.mode === 'FROZEN';

  return (
    <Panel
      title={detail.data ? `${detail.data.site.name} — ${date}` : 'Site'}
      action={
        detail.data ? (
          <span className="flex items-center gap-2">
            {detail.data.mode === 'LIVE' && detail.data.people.some((p) => p.status === 'NOT_REPORTED') ? (
              <Button disabled={allPresent.isPending} onClick={() => allPresent.mutate()}>
                Mark the rest present
              </Button>
            ) : null}
            <Tag tone="neutral">{detail.data.people.length} people</Tag>
          </span>
        ) : null
      }
    >
      {err ? (
        <div className="px-4 pt-3">
          <ErrorNote message={err.message} />
        </div>
      ) : null}
      {detail.isLoading ? (
        <Loading />
      ) : !detail.data || detail.data.people.length === 0 ? (
        <Empty title="Nobody is deployed at this site on this date." />
      ) : (
        <ul className="divide-y divide-line">
          {detail.data.people.map((p) => (
            <li
              key={p.employeeId}
              className="grid grid-cols-1 items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm sm:grid-cols-[minmax(12rem,1.2fr)_4.5rem_8.5rem_minmax(6rem,1fr)_auto]"
            >
              <span className="flex items-center gap-2">
                {p.selfieUrl ? (
                  <a href={p.selfieUrl} target="_blank" rel="noreferrer" title="Punch-in selfie">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={p.selfieUrl} alt={`${p.name} punch-in selfie`} className="h-8 w-8 rounded object-cover" />
                  </a>
                ) : (
                  <span className="h-8 w-8 rounded bg-ground" aria-hidden />
                )}
                <span className="font-medium">{p.name}</span>
                <span className="data ml-2 text-xs text-muted">{p.employeeCode}</span>
              </span>
              <span className="data whitespace-nowrap text-xs text-muted">{time(p.punchInAt) || '—'}</span>
              <span className="whitespace-nowrap">
                <Tag tone={toneOf(p.status)}>{LABEL[p.status]}</Tag>
                {p.workedOnWeekOff ? <span className="ml-1 text-xs text-deepsea">+comp-off</span> : null}
              </span>
              <span className="text-xs text-muted">{p.note ?? p.markReason ?? ''}</span>
              {!frozen && p.status !== 'PRESENT' && p.status !== 'LEAVE' && p.status !== 'WEEK_OFF' ? (
                <span className="flex justify-end gap-2">
                  <Button
                    variant="quiet"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ employeeId: p.employeeId, mark: 'PRESENT' })}
                  >
                    Present
                  </Button>
                  {p.status !== 'ABSENT' ? (
                    <Button
                      variant="quiet"
                      disabled={mark.isPending}
                      onClick={() => {
                        const reason = window.prompt(`Why is ${p.name} absent?`);
                        if (reason) mark.mutate({ employeeId: p.employeeId, mark: 'ABSENT', reason });
                      }}
                    >
                      Absent
                    </Button>
                  ) : null}
                  <Button
                    variant="quiet"
                    disabled={mark.isPending}
                    onClick={() => mark.mutate({ employeeId: p.employeeId, mark: 'HALF_DAY' })}
                  >
                    Half-day
                  </Button>
                  {p.status === 'ABSENT' ? (
                    <Button
                      variant="quiet"
                      disabled={mark.isPending}
                      onClick={() => mark.mutate({ employeeId: p.employeeId, mark: 'CLEAR' })}
                    >
                      Clear
                    </Button>
                  ) : null}
                </span>
              ) : null}
              {frozen || p.status === 'PRESENT' || p.status === 'LEAVE' || p.status === 'WEEK_OFF' ? (
                frozen && canCorrect ? null : <span />
              ) : null}
              {frozen && canCorrect ? (
                <select
                  aria-label={`Correct status for ${p.name}`}
                  value={p.status}
                  disabled={correct.isPending}
                  onChange={(e) => {
                    const status = e.target.value as Status;
                    const note = window.prompt(`Reason for changing ${p.name} to ${LABEL[status]}`);
                    if (note) correct.mutate({ employeeId: p.employeeId, status, note });
                  }}
                  className="rounded border border-line bg-surface px-2 py-1 text-xs"
                >
                  {ORDER.map((s) => (
                    <option key={s} value={s}>
                      {LABEL[s]}
                    </option>
                  ))}
                </select>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {frozen && !canCorrect ? (
        <p className="border-t border-line px-4 py-2 text-xs text-muted">Frozen. Ask HR to change a status.</p>
      ) : null}
    </Panel>
  );
}

function Figure({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: number | undefined;
  sub?: string;
  tone?: 'good' | 'warn';
}) {
  return (
    <div className="rounded border border-line bg-surface px-3 py-3">
      <p className="text-xs text-muted">{label}</p>
      <p
        className={clsx(
          'data mt-1 text-2xl font-medium',
          tone === 'good' && 'text-deepsea',
          tone === 'warn' && 'text-oxide',
        )}
      >
        {value === undefined ? <span className="text-muted">&mdash;</span> : value}
      </p>
      {sub ? <p className="text-xs text-muted">{sub}</p> : null}
    </div>
  );
}

function Th({ children }: { children: React.ReactNode }) {
  return <th className="px-2 py-2 text-right font-normal">{children}</th>;
}

function Td({ children, strong, warn }: { children: React.ReactNode; strong?: boolean; warn?: boolean }) {
  return (
    <td className={clsx('data px-2 py-2.5 text-right', strong && 'font-semibold', warn && 'text-oxide')}>
      {children}
    </td>
  );
}
