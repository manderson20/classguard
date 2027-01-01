import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams, Link } from 'react-router';
import api from '../../../lib/api';
import EmptyRow from '../../../components/page/EmptyRow';
import Numbers from '../../../components/page/Numbers';
import PageHeader from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';
import Tabs from '../../../components/page/Tabs';
import { CampaignStatus, fmtDate, percent } from './parts';

const time = iso => iso && new Date(iso).toLocaleString();
const LISTS = [['clickers', 'Clicked'], ['reporters', 'Reported'], ['results', 'All Recipients']];

export default function InfosecIqCampaignDetail() {
  const { id } = useParams();
  const [list, setList] = useState('results');
  const { data: c, error } = useQuery({ queryKey: ['infoseciq-campaign', id], queryFn: () => api.get(`/infoseciq/campaigns/${id}`) });
  const rows = c?.[list] || [];
  const rate = c?.click_rate;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <Link to="/admin/infoseciq/campaigns" className="inline-flex items-center text-sm text-primary-700 hover:underline pointer-coarse:min-h-11 mb-2">Back to Campaigns</Link>
      {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
      {!c && !error && <p className="text-sm text-slate-500">Loading…</p>}
      {c && (
        <>
          <PageHeader title={c.name}>{fmtDate(c.start_date)}{c.end_date && ` – ${fmtDate(c.end_date)}`}</PageHeader>
          <p className="text-sm -mt-3 mb-4"><CampaignStatus status={c.status} /></p>
          <Numbers items={[
            ['Recipients', c.recipients_total],
            ['Emails Sent', c.emails_sent],
            ['Click Rate', rate == null ? null : percent(rate), { note: `${c.clicks ?? 0} clicks`, tone: rate > 25 ? 'text-red-700' : rate > 10 ? 'text-amber-700' : 'text-green-700' }],
            ['Report Rate', c.report_rate == null ? null : percent(c.report_rate), { note: `${c.reports ?? 0} reports` }],
          ]} />
          <Tabs tabs={LISTS.map(([key, text]) => [key, `${text} (${(c[key] || []).length})`])} value={list} onChange={setList} />
          <div className="table-card table-stack">
            <table>
              <thead><tr><th>Name</th><th>Department</th><th>Sent</th><th>Opened</th><th>Clicked</th><th>Reported</th></tr></thead>
              <tbody>
                {!rows.length && <EmptyRow columns={6}>No recipients in this view.</EmptyRow>}
                {rows.map((r, i) => (
                  <tr key={r.email || i}>
                    <td>
                      <span className="font-semibold text-slate-900">{r.first_name} {r.last_name}</span>
                      <span className="block text-xs text-slate-500 break-all">{r.email}</span>
                    </td>
                    <td>{r.department}</td>
                    <td data-label="Sent">{time(r.sent_at)}</td>
                    <td data-label="Opened">{time(r.opened_at)}</td>
                    <td data-label="Clicked">{r.clicked_at && <Status kind="bad">{time(r.clicked_at)}</Status>}</td>
                    <td data-label="Reported">{r.reported_at && <Status kind="good">{time(r.reported_at)}</Status>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
