import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import api from '../../../lib/api';
import EmptyRow from '../../../components/page/EmptyRow';
import PageHeader from '../../../components/page/PageHeader';
import { CampaignStatus, ClickRate, fmtDate, percent } from './parts';

// Also on the Infosec IQ dashboard, with the newest few.
export function CampaignTable({ campaigns, loading }) {
  const navigate = useNavigate();
  return (
    <div className="table-card table-stack">
      <table>
        <thead>
          <tr><th>Campaign Name</th><th>Status</th><th>Start Date</th><th>End Date</th><th>Recipients</th><th>Sent</th><th>Opens</th><th>Click Rate</th><th>Report Rate</th></tr>
        </thead>
        <tbody>
          {!campaigns.length && <EmptyRow loading={loading} columns={9}>No campaigns found.</EmptyRow>}
          {campaigns.map(c => (
            <tr key={c.id} className="cursor-pointer" onClick={() => navigate(`/admin/infoseciq/campaigns/${c.id}`)}>
              <td><Link className="font-semibold text-primary-700 hover:underline" to={`/admin/infoseciq/campaigns/${c.id}`} onClick={e => e.stopPropagation()}>{c.name}</Link></td>
              <td><CampaignStatus status={c.status} /></td>
              <td data-label="Start Date">{fmtDate(c.start_date)}</td>
              <td data-label="End Date">{fmtDate(c.end_date)}</td>
              <td data-label="Recipients">{c.recipients_total ?? '—'}</td>
              <td data-label="Sent">{c.emails_sent ?? '—'}</td>
              <td data-label="Opens">{c.opens ?? '—'}</td>
              <td data-label="Click Rate"><ClickRate rate={c.click_rate} /></td>
              <td data-label="Report Rate">{percent(c.report_rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function InfosecIqCampaigns() {
  const { data, isLoading, error } = useQuery({ queryKey: ['infoseciq-campaigns'], queryFn: () => api.get('/infoseciq/campaigns') });
  const campaigns = Array.isArray(data) ? data : data?.campaigns || [];
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Infosec IQ: Campaigns">Phishing simulation campaigns and results.</PageHeader>
      {error ? <p role="alert" className="text-sm text-red-600">{error.message}</p> : <CampaignTable campaigns={campaigns} loading={isLoading} />}
    </div>
  );
}
