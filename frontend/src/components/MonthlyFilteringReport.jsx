import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

async function download(month) {
  const res = await fetch(`/api/v1/reports/filtering/${month}`, { headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}` } });
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  const url = URL.createObjectURL(await res.blob());
  Object.assign(document.createElement('a'), { href: url, download: `filtering-report-${month}.pdf` }).click();
  URL.revokeObjectURL(url);
}

const split = text => text.split(/[\s,;]+/).filter(Boolean);
const when  = at => new Date(at).toLocaleString();

// Proof for E-Rate audits that the filter was working, sent every month.
export default function MonthlyFilteringReport() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canEdit = can('reports.edit');
  const [typed, setTyped] = useState(null);
  const { data, error: loadError } = useQuery({ queryKey: ['filtering-reports'], queryFn: () => api.get('/reports/filtering') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['filtering-reports'] });

  const save = useMutation({
    mutationFn: () => api.put('/reports/filtering', { emails: split(typed) }),
    onSuccess: async () => { await refresh(); setTyped(null); },
  });
  const send = useMutation({ mutationFn: () => api.post('/reports/filtering/send'), onSettled: refresh });
  const get = useMutation({ mutationFn: download });

  if (loadError) return <p className="text-sm text-red-600 mb-6">The monthly filtering report couldn’t be loaded: {loadError.message}</p>;
  if (!data) return null;
  const { emails, reports } = data;
  const changed = typed !== null && split(typed).join() !== emails.join();
  const error = save.error || send.error || get.error;

  return (
    <section className="mb-6">
      <h2 className="text-sm font-semibold text-slate-700 mb-3">Monthly Filtering Report</h2>
      <div className="card p-4 space-y-3">
        <p className="text-sm text-slate-600">
          Emails last month's filtering report on the 1st, as proof for E-Rate audits. It holds no student names and is never deleted.
        </p>
        <div>
          <label htmlFor="filtering-emails" className="block text-xs font-medium text-slate-600 mb-1">Send To (Separate Addresses with Commas)</label>
          <input id="filtering-emails" className="input w-full text-sm" disabled={!canEdit} placeholder="Nobody: the monthly report is off"
            value={typed ?? emails.join(', ')} onChange={e => setTyped(e.target.value)} />
        </div>
        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <button className="btn-primary text-sm" disabled={!changed || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            <button className="btn-secondary text-sm" disabled={changed || !emails.length || send.isPending} onClick={() => send.mutate()}>
              {send.isPending ? 'Sending…' : 'Send Last Month’s Now'}
            </button>
            {send.data?.sent && !send.isPending && <span className="text-xs text-green-700">Sent.</span>}
          </div>
        )}
        {error && <p role="alert" className="text-xs text-red-600">{error.message}</p>}

        {reports.length > 0 && (
          <div className="table-stack">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-semibold text-slate-500 uppercase border-b border-slate-100">
                <th className="py-2 pr-4">Month</th><th className="py-2 pr-4">Filter Activity</th><th className="py-2 pr-4">Email</th><th />
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {reports.map(r => (
                <tr key={r.month}>
                  <td className="py-2 pr-4 text-slate-700 whitespace-nowrap">{r.title}</td>
                  <td data-label="Filter Activity" className="py-2 pr-4 text-xs text-slate-500">{r.summary?.active_days} of {r.summary?.days} days</td>
                  <td data-label="Email" className="py-2 pr-4 text-xs">
                    {r.emailed_at && <div className="text-slate-500">Sent {when(r.emailed_at)} to {r.emailed_to}</div>}
                    {r.email_error && (
                      <div className="text-red-600">
                        Not sent {when(r.email_tried_at)}: {r.email_error}
                        {!r.emailed_at && emails.length > 0 && ' ClassGuard tries again every morning.'}
                      </div>
                    )}
                    {!r.emailed_at && !r.email_error && <span className="text-slate-400">Not sent yet</span>}
                  </td>
                  <td className="py-2 text-right">
                    <button className="text-xs text-primary-600 hover:underline" aria-label={`Download the report for ${r.title}`} onClick={() => get.mutate(r.month)}>Download</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </div>
    </section>
  );
}
