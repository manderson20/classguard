import { useQuery, useMutation } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../../../lib/api';
import { useAuth } from '../../../contexts/AuthContext';
import EmptyRow from '../../../components/page/EmptyRow';
import Numbers from '../../../components/page/Numbers';
import PageHeader, { SectionHeader } from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';
import { CampaignTable } from './InfosecIqCampaigns';
import { Risk } from './parts';

const tone = (value, some, many) => (value > many ? 'text-red-700' : value > some ? 'text-amber-700' : 'text-green-700');

export default function InfosecIqDashboard() {
  const { can } = useAuth();
  const { data, error } = useQuery({ queryKey: ['infoseciq-summary'], queryFn: () => api.get('/infoseciq/summary') });
  const sync = useMutation({ mutationFn: () => api.post('/infoseciq/sync') });

  const learners = data?.learners || {};
  const total    = Number(learners.total_learners) || 0; // counts arrive as text
  const atRisk   = Number(learners.high_risk_count) || 0;
  const highRisk = data?.highRisk || [];
  const risk     = Math.round(learners.avg_risk_score ?? 0);
  const clicks   = Math.round(learners.avg_susceptibility ?? 0);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Infosec IQ" actions={can('infoseciq.edit') && (
        <button type="button" className="btn-primary" disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? 'Starting…' : 'Sync Now'}</button>
      )}>
        Staff security training and phishing tests.{data?.lastSync && ` Last synced ${new Date(data.lastSync).toLocaleString()}.`}
      </PageHeader>

      {sync.isSuccess && <p role="status" className="text-sm mb-4"><Status kind="good">Sync Started</Status></p>}
      {sync.isError && <p role="alert" className="text-sm text-red-600 mb-4">Sync failed: {sync.error.message}</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {data && !total && (
        <div className="card p-10 text-center text-sm text-slate-600">
          <h2 className="text-lg font-semibold text-slate-900 mb-2">No Data Yet</h2>
          Configure your Infosec IQ credentials in{' '}
          <Link to="/admin/integrations/infosec-iq" className="text-primary-700 hover:underline">Integrations</Link>,
          then click Sync Now to pull in your learners and campaigns.
        </div>
      )}

      {data && total > 0 && (
        <>
          <Numbers items={[
            ['Staff Trained', `${learners.fully_trained ?? 0} / ${total}`, { note: `${Math.round((learners.fully_trained || 0) / total * 100)}% complete` }],
            ['Average Completion', `${Math.round(learners.avg_completion_pct ?? 0)}%`, { note: 'across all learners' }],
            ['Average Risk Score', risk, { note: '0 = low risk, 100 = high', tone: tone(risk, 30, 60) }],
            ['Average Phish Click Rate', `${clicks}%`, { note: 'phishing simulation', tone: tone(clicks, 10, 25) }],
          ]} />

          <SectionHeader title="Recent Campaigns" actions={<Link to="/admin/infoseciq/campaigns" className="btn-secondary">View All</Link>} />
          <div className="mb-8"><CampaignTable campaigns={data.recentCampaigns || []} /></div>

          <SectionHeader title={`High Risk Staff${atRisk ? ` (${atRisk})` : ''}`} actions={<Link to="/admin/infoseciq/learners" className="btn-secondary">View All Learners</Link>} />
          <div className="table-card table-stack">
            <table>
              <thead><tr><th>Name</th><th>Department</th><th>Risk Score</th></tr></thead>
              <tbody>
                {!highRisk.length && <EmptyRow columns={3}>No learners with risk score above 70.</EmptyRow>}
                {highRisk.map(l => (
                  <tr key={l.id}>
                    <td>
                      <span className="font-semibold text-slate-900">{l.first_name} {l.last_name}</span>
                      <span className="block text-xs text-slate-500 break-all">{l.email}</span>
                    </td>
                    <td>{l.department}</td>
                    <td data-label="Risk Score"><Risk score={l.risk_score} /></td>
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
