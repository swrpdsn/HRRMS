'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useSession } from '../../providers';
import { Button, Empty, ErrorNote, Field, Loading, Panel, Tag } from '@/components/ui';

interface Invite {
  id: string;
  name: string;
  mobile: string;
  status: 'SENT' | 'VERIFIED' | 'SUBMITTED' | 'RETURNED' | 'APPROVED' | 'REVOKED';
  expired: boolean;
  siteName: string | null;
  expectedJoining: string | null;
  submittedAt: string | null;
  createdAt: string;
}
interface Shared {
  link: string;
  code: string | null;
  delivery: string;
  whatsappUrl: string;
  message: string;
}
interface Detail extends Invite {
  monthlyCtc: number | null;
  reviewNote: string | null;
  data: Record<string, string>;
  documents: Array<{ id: string; kind: string; fileName: string; mimeType: string; url: string | null }>;
}
interface Site {
  locationId: string;
  name: string;
}

const STATUS: Record<Invite['status'], { label: string; tone: 'neutral' | 'good' | 'warn' | 'stop' }> = {
  SENT: { label: 'Link sent', tone: 'neutral' },
  VERIFIED: { label: 'Filling in', tone: 'neutral' },
  SUBMITTED: { label: 'To review', tone: 'warn' },
  RETURNED: { label: 'Sent back', tone: 'neutral' },
  APPROVED: { label: 'Approved', tone: 'good' },
  REVOKED: { label: 'Revoked', tone: 'neutral' },
};

const LABELS: Record<string, string> = {
  fullName: 'Full name', fatherName: "Father's name", dateOfBirth: 'Date of birth', gender: 'Gender', email: 'Email',
  altMobile: 'Other mobile', qualification: 'Education', currentAddress: 'Current address', permanentAddress: 'Permanent address',
  emergencyName: 'Emergency contact', emergencyRelation: 'Relation', emergencyMobile: 'Emergency mobile',
  aadhaarLast4: 'Aadhaar (last 4)', pan: 'PAN', uan: 'UAN', esicNumber: 'ESIC', bankHolderName: 'Account holder',
  bankName: 'Bank', ifsc: 'IFSC', accountLast4: 'Account (last 4)',
};

export default function OnboardingPage() {
  const { can } = useSession();
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', mobile: '', locationId: '', expectedJoining: '', monthlyCtc: '' });
  const [shared, setShared] = useState<(Shared & { name: string }) | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const invites = useQuery({ queryKey: ['invites'], queryFn: () => api<Invite[]>('/onboarding/invites') });
  const sites = useQuery({
    queryKey: ['staffing'],
    queryFn: () => api<{ sites: Site[] }>('/staffing/dashboard'),
  });

  const create = useMutation({
    mutationFn: () =>
      api<Shared & { invite: Invite }>('/onboarding/invites', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          mobile: form.mobile,
          ...(form.locationId ? { locationId: form.locationId } : {}),
          ...(form.expectedJoining ? { expectedJoining: form.expectedJoining } : {}),
          ...(form.monthlyCtc ? { monthlyCtc: Number(form.monthlyCtc) } : {}),
        }),
      }),
    onSuccess: (r) => {
      setShared({ ...r, name: form.name });
      setForm({ name: '', mobile: '', locationId: '', expectedJoining: '', monthlyCtc: '' });
      qc.invalidateQueries({ queryKey: ['invites'] });
    },
  });

  if (!can('onboarding.manage')) return <ErrorNote message="Only HR can send joining links." />;

  const list = invites.data ?? [];
  const toReview = list.filter((i) => i.status === 'SUBMITTED');

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-lg font-semibold">Joining</h1>
        <p className="mt-1 text-sm text-muted">
          Send a new joiner a link. They fill in their details and upload documents on their phone; you check and approve.
        </p>
      </header>

      <Panel title="New joiner">
        <form
          className="grid gap-3 px-4 py-4 sm:grid-cols-5"
          onSubmit={(e) => {
            e.preventDefault();
            create.mutate();
          }}
        >
          <Field label="Name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <Field
            label="Mobile (WhatsApp)"
            required
            inputMode="numeric"
            value={form.mobile}
            onChange={(e) => setForm({ ...form, mobile: e.target.value })}
          />
          <label className="block">
            <span className="mb-1 block text-sm text-muted">Site</span>
            <select
              value={form.locationId}
              onChange={(e) => setForm({ ...form, locationId: e.target.value })}
              className="w-full rounded border border-line bg-surface px-3 py-2 text-sm"
            >
              <option value="">—</option>
              {(sites.data?.sites ?? []).map((s) => (
                <option key={s.locationId} value={s.locationId}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <Field
            label="Joining date"
            type="date"
            value={form.expectedJoining}
            onChange={(e) => setForm({ ...form, expectedJoining: e.target.value })}
          />
          <Field
            label="Monthly CTC (₹)"
            inputMode="numeric"
            value={form.monthlyCtc}
            onChange={(e) => setForm({ ...form, monthlyCtc: e.target.value.replace(/\D/g, '') })}
          />
          <div className="sm:col-span-5">
            <Button type="submit" disabled={create.isPending || !form.name || !form.mobile}>
              Create joining link
            </Button>
          </div>
        </form>
        {create.error ? (
          <div className="px-4 pb-4">
            <ErrorNote message={(create.error as Error).message} />
          </div>
        ) : null}
      </Panel>

      {shared ? <ShareBox shared={shared} onClose={() => setShared(null)} /> : null}

      <Panel title={`Joiners${toReview.length ? ` — ${toReview.length} to review` : ''}`}>
        {invites.isLoading ? (
          <Loading />
        ) : list.length === 0 ? (
          <Empty title="No joining links yet." />
        ) : (
          <table className="w-full text-sm">
            <thead className="border-b border-line text-left text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-normal">Name</th>
                <th className="px-2 py-2 font-normal">Mobile</th>
                <th className="px-2 py-2 font-normal">Site</th>
                <th className="px-2 py-2 font-normal">Joining</th>
                <th className="px-2 py-2 font-normal">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {list.map((i) => (
                <tr key={i.id} className="cursor-pointer hover:bg-ground" onClick={() => setOpenId(i.id === openId ? null : i.id)}>
                  <td className="px-4 py-2.5 font-medium">{i.name}</td>
                  <td className="data px-2 py-2.5">{i.mobile}</td>
                  <td className="px-2 py-2.5 text-muted">{i.siteName ?? '—'}</td>
                  <td className="data px-2 py-2.5 text-muted">{i.expectedJoining?.slice(0, 10) ?? '—'}</td>
                  <td className="px-2 py-2.5">
                    <Tag tone={i.expired ? 'neutral' : STATUS[i.status].tone}>{i.expired ? 'Expired' : STATUS[i.status].label}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      {openId ? <Review id={openId} onShare={setShared} /> : null}
    </div>
  );
}

function ShareBox({ shared, onClose }: { shared: Shared & { name: string }; onClose: () => void }) {
  return (
    <div className="space-y-3 rounded border border-deepsea/40 bg-surface p-4 text-sm">
      <p className="font-medium">Link for {shared.name} — send it now. It is shown only once.</p>
      <p className="data break-all text-xs">{shared.link}</p>
      {shared.code ? (
        <p>
          Code: <span className="data text-lg font-semibold tracking-widest">{shared.code}</span>
        </p>
      ) : (
        <p className="text-muted">They will get their code by {shared.delivery === 'msg91' ? 'SMS' : 'WhatsApp'} when they open it.</p>
      )}
      <div className="flex flex-wrap gap-2">
        <a href={shared.whatsappUrl} target="_blank" rel="noreferrer" className="rounded bg-deepsea px-3 py-1.5 font-medium text-white">
          Send on WhatsApp
        </a>
        <Button variant="quiet" onClick={() => navigator.clipboard.writeText(shared.message)}>
          Copy message
        </Button>
        <Button variant="quiet" onClick={onClose}>
          Done
        </Button>
      </div>
    </div>
  );
}

function Review({ id, onShare }: { id: string; onShare: (s: Shared & { name: string }) => void }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ['invite', id], queryFn: () => api<Detail>(`/onboarding/invites/${id}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['invites'] });
    qc.invalidateQueries({ queryKey: ['invite', id] });
  };
  const act = useMutation({
    mutationFn: (v: { path: string; body?: object }) =>
      api<any>(`/onboarding/invites/${id}/${v.path}`, { method: 'POST', body: JSON.stringify(v.body ?? {}) }),
    onSuccess: (r, v) => {
      if (v.path === 'reissue' && d.data) onShare({ ...(r as Shared), name: d.data.name });
      refresh();
    },
  });

  if (d.isLoading || !d.data) return <Loading />;
  const x = d.data;
  const open = ['SENT', 'VERIFIED', 'RETURNED', 'SUBMITTED'].includes(x.status);

  return (
    <Panel title={`${x.name} — ${STATUS[x.status].label}`}>
      <div className="grid gap-6 px-4 py-4 md:grid-cols-2">
        <dl className="grid grid-cols-[10rem_1fr] gap-x-3 gap-y-1.5 text-sm">
          {Object.entries(LABELS).map(([k, label]) =>
            x.data[k] ? (
              <div key={k} className="contents">
                <dt className="text-muted">{label}</dt>
                <dd className={k.endsWith('Last4') ? 'data' : ''}>{k.endsWith('Last4') ? `•••• ${x.data[k]}` : x.data[k]}</dd>
              </div>
            ) : null,
          )}
          {x.monthlyCtc ? (
            <>
              <dt className="text-muted">Monthly CTC</dt>
              <dd className="data">₹{x.monthlyCtc.toLocaleString('en-IN')}</dd>
            </>
          ) : null}
        </dl>
        <div>
          <p className="mb-2 text-sm text-muted">Documents</p>
          {x.documents.length === 0 ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="grid grid-cols-2 gap-3">
              {x.documents.map((doc) => (
                <li key={doc.id} className="text-xs">
                  <a href={doc.url ?? '#'} target="_blank" rel="noreferrer" className="block rounded border border-line p-1 hover:border-harbour">
                    {doc.mimeType.startsWith('image/') && doc.url ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={doc.url} alt={doc.kind} className="h-28 w-full rounded object-cover" />
                    ) : (
                      <span className="flex h-28 items-center justify-center bg-ground">PDF</span>
                    )}
                    <span className="mt-1 block">{doc.kind.replace(/_/g, ' ').toLowerCase()}</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      {act.error ? (
        <div className="px-4 pb-3">
          <ErrorNote message={(act.error as Error).message} />
        </div>
      ) : null}
      {open ? (
        <div className="flex flex-wrap gap-2 border-t border-line px-4 py-3">
          {x.status === 'SUBMITTED' ? (
            <>
              <Button disabled={act.isPending} onClick={() => act.mutate({ path: 'approve' })}>
                Approve into records
              </Button>
              <Button
                variant="quiet"
                disabled={act.isPending}
                onClick={() => {
                  const note = window.prompt('What should they fix?');
                  if (note) act.mutate({ path: 'return', body: { note } });
                }}
              >
                Send back
              </Button>
            </>
          ) : (
            <Button variant="quiet" disabled={act.isPending} onClick={() => act.mutate({ path: 'reissue' })}>
              New link and code
            </Button>
          )}
          <Button
            variant="danger"
            disabled={act.isPending}
            onClick={() => window.confirm(`Revoke ${x.name}'s link?`) && act.mutate({ path: 'revoke' })}
          >
            Revoke
          </Button>
        </div>
      ) : null}
    </Panel>
  );
}
