'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '../../../providers';
import { Button, ErrorNote, Panel, Tag } from '@/components/ui';

interface Plan {
  dryRun: boolean;
  counts: Record<'sitesNew' | 'sitesUpdated' | 'headcountChanges' | 'peopleNew' | 'peopleUpdated' | 'transfers' | 'peopleUnchanged' | 'skipped', number>;
  problems: Array<{ severity: 'error' | 'warning'; row?: number; sheet: string; message: string }>;
  unresolved: string[];
  siteNames: string[];
  designationMerges: Array<{ from: string; to: string }>;
  people: Array<{ row: number; code: string; name: string; site: string | null; status: string; action: string }>;
}

const LABELS: Array<[keyof Plan['counts'], string]> = [
  ['peopleNew', 'New people'],
  ['peopleUpdated', 'Updated'],
  ['transfers', 'Site changes'],
  ['peopleUnchanged', 'Unchanged'],
  ['skipped', 'Rows skipped'],
  ['sitesNew', 'New sites'],
  ['headcountChanges', 'Headcount changes'],
];

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(new Error('Could not read the file.'));
    r.readAsDataURL(file);
  });
}

export default function ImportPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [file, setFile] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [plan, setPlan] = useState<Plan | null>(null);
  const [done, setDone] = useState(false);

  const run = useMutation({
    mutationFn: (dryRun: boolean) =>
      api<Plan>('/staffing/import/mastersheet', {
        method: 'POST',
        body: JSON.stringify({ fileBase64: file, aliases, dryRun }),
      }),
    onSuccess: (p) => {
      setPlan(p);
      if (!p.dryRun) {
        setDone(true);
        qc.invalidateQueries();
      }
    },
  });

  if (!can('deployment.manage')) return <ErrorNote message="Only HR can import the mastersheet." />;

  const errors = plan?.problems.filter((p) => p.severity === 'error') ?? [];
  const warnings = plan?.problems.filter((p) => p.severity === 'warning') ?? [];
  const unresolvedLeft = (plan?.unresolved ?? []).filter((u) => !aliases[u]);

  return (
    <div className="max-w-4xl space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Import mastersheet</h1>
        <p className="mt-1 text-sm text-muted">
          In Google Sheets: File → Download → Microsoft Excel (.xlsx), then choose it here. You will see what changes before
          anything is saved. Importing again later updates people by Emp Code and never creates duplicates.
        </p>
      </header>

      <Panel title="1. Choose the file">
        <div className="flex flex-wrap items-center gap-3 px-4 py-4">
          <input
            type="file"
            accept=".xlsx"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (!f) return;
              setFileName(f.name);
              setFile(await toBase64(f));
              setPlan(null);
              setDone(false);
              setAliases({});
            }}
            className="text-sm"
          />
          <Button disabled={!file || run.isPending} onClick={() => run.mutate(true)}>
            {run.isPending ? 'Checking…' : plan ? 'Check again' : 'Check the file'}
          </Button>
          {fileName ? <span className="text-xs text-muted">{fileName}</span> : null}
        </div>
      </Panel>

      {run.error ? <ErrorNote message={(run.error as Error).message} /> : null}

      {plan ? (
        <>
          {done ? (
            <div className="rounded border border-deepsea/40 bg-surface px-4 py-3 text-sm">
              Imported. <Link href="/staffing" className="underline">Open the staffing dashboard</Link>.
            </div>
          ) : null}

          <Panel title={plan.dryRun ? '2. What will change' : 'What changed'}>
            <dl className="grid grid-cols-2 gap-3 px-4 py-4 sm:grid-cols-4">
              {LABELS.map(([k, label]) => (
                <div key={k}>
                  <dt className="text-xs text-muted">{label}</dt>
                  <dd className="data text-xl">{plan.counts[k]}</dd>
                </div>
              ))}
            </dl>
          </Panel>

          {plan.unresolved.length > 0 && !done ? (
            <Panel title="3. Which site do these mean?">
              <ul className="divide-y divide-line">
                {plan.unresolved.map((raw) => (
                  <li key={raw} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                    <span className="min-w-[10rem] font-medium">&ldquo;{raw}&rdquo;</span>
                    <span className="text-muted">→</span>
                    <select
                      value={aliases[raw] ?? ''}
                      onChange={(e) => setAliases((a) => ({ ...a, [raw]: e.target.value }))}
                      className="rounded border border-line bg-surface px-2 py-1 text-sm"
                    >
                      <option value="">Pick a site…</option>
                      {plan.siteNames.map((n) => (
                        <option key={n}>{n}</option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
              <p className="border-t border-line px-4 py-2 text-xs text-muted">
                People at an unmatched site are still imported, without a site. Pick one and press Check again.
              </p>
            </Panel>
          ) : null}

          {errors.length + warnings.length > 0 ? (
            <Panel title={`Problems in the sheet (${errors.length} to fix, ${warnings.length} to check)`}>
              <ul className="max-h-96 divide-y divide-line overflow-y-auto text-sm">
                {[...errors, ...warnings].map((p, i) => (
                  <li key={i} className="flex gap-3 px-4 py-2">
                    <Tag tone={p.severity === 'error' ? 'stop' : 'warn'}>{p.severity === 'error' ? 'Fix' : 'Check'}</Tag>
                    <span className="data w-16 shrink-0 text-xs text-muted">{p.row ? `row ${p.row}` : p.sheet}</span>
                    <span>{p.message}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}

          {plan.designationMerges.length > 0 ? (
            <p className="text-xs text-muted">
              Spellings merged: {plan.designationMerges.map((m) => `"${m.from}" → "${m.to}"`).join(', ')}
            </p>
          ) : null}

          {!done ? (
            <div className="flex items-center gap-3">
              <Button disabled={run.isPending} onClick={() => run.mutate(false)}>
                Import {plan.counts.peopleNew + plan.counts.peopleUpdated + plan.counts.transfers} changes
              </Button>
              {unresolvedLeft.length > 0 ? (
                <span className="text-xs text-oxide">{unresolvedLeft.length} site name(s) still unmatched.</span>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
