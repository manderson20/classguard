import { useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';
import { SectionHeader } from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';
import { Failed, formatBytes } from './parts';

const BEHIND = 8 * 1024 * 1024;
const seconds = n => (n == null ? '—' : n < 1 ? 'Under 1 s' : `${Math.round(n)} s`);

export default function Replication() {
  const { data, error } = useQuery({
    queryKey: ['ha-db-replication'],
    queryFn:  () => api.get('/ha/db-replication'),
    refetchInterval: 20_000,
  });
  const replicas = data?.replicas || [];

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="Database Replication">Standby servers keep a live copy of the primary&apos;s database.</SectionHeader>
      <Failed error={error} />
      {!data && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {data?.role === 'standby' && data.standby && (
        <div className="card p-5 text-sm">
          <Status kind="good">This server copies the primary</Status>
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-6 gap-y-1">
            <dt className="text-slate-500">Behind</dt><dd>{seconds(data.standby.replay_lag_seconds)}</dd>
            <dt className="text-slate-500">Last change copied</dt><dd>{data.standby.last_replay_at ? new Date(data.standby.last_replay_at).toLocaleTimeString() : '—'}</dd>
          </dl>
        </div>
      )}

      {data?.role === 'primary' && !replicas.length && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-5 text-sm text-amber-900">
          <p className="font-semibold mb-1">No Standby Is Copying the Database</p>
          <p>
            If this server stops, filtering keeps working from what each server remembers, but nobody can change
            policies, block lists, users or groups until it is back. Add a second server on the <strong>Servers</strong> page.
            It copies this database by itself.
          </p>
        </div>
      )}

      {replicas.length > 0 && (
        <div className="table-card table-stack">
          <table>
            <thead><tr><th>Server</th><th>Status</th><th>Mode</th><th>Behind</th><th>Delay</th></tr></thead>
            <tbody>
              {replicas.map(r => (
                <tr key={`${r.application_name} ${r.client_addr}`}>
                  <td>
                    <div className="font-medium text-slate-900">{r.application_name || r.client_addr}</div>
                    <div className="text-xs text-slate-500">{r.client_addr}</div>
                  </td>
                  <td data-label="Status">{(r.replay_lag_bytes || 0) < BEHIND ? <Status kind="good">Up to date</Status> : <Status kind="warn">Behind</Status>}</td>
                  <td data-label="Mode">{r.state}, {r.sync_state}</td>
                  <td data-label="Behind">{formatBytes(r.replay_lag_bytes || 0)}</td>
                  <td data-label="Delay">{seconds(r.replay_lag_seconds)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
