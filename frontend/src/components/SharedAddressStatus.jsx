import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import Status from './page/Status';

const ALERT = {
  critical: 'bg-red-50 border-red-300 text-red-900',
  warning:  'bg-amber-50 border-amber-300 text-amber-900',
};

// Why a server has no current report
const NO_REPORT = {
  unreachable:  "Couldn't reach this server",
  refused:      "Refused the check. Its database copy may be out of date",
  needs_update: 'Needs a ClassGuard update to report this',
  no_report:    'Waiting for its first report',
  stale:        'Stopped Reporting',
};

const SETTINGS = {
  match:    { text: 'Match',              color: 'text-green-700' },
  updating: { text: 'Change on its way',  color: 'text-slate-500' },
  differ:   { text: 'Different',          color: 'text-amber-700 font-medium' },
};

const ago = (s) => (s < 60 ? 'Just now' : `${Math.round(s / 60)} min ago`);

// Who holds the shared (VRRP) address right now, for any number of servers.
// See backend/src/services/vipStatus.js.
export default function SharedAddressStatus() {
  const { data, error } = useQuery({
    queryKey: ['ha-vip-status'],
    queryFn:  () => api.get('/ha/vip-status'),
    refetchInterval: 15_000,
  });

  if (error) return <p className="text-sm text-red-700">Couldn't load the shared address status: {error.message}</p>;
  if (!data?.configured) return null;

  const nodes = [...data.nodes].sort((a, b) => Number(!!b.holds) - Number(!!a.holds));

  return (
    <div>
      {data.alerts.map(a => (
        <div key={a.message} role="alert" className={`border rounded-xl px-4 py-3 mb-3 text-sm ${ALERT[a.level]}`}>{a.message}</div>
      ))}
      {data.holders.length === 1 && (
        <p className="text-sm text-slate-600 mb-3">
          <strong className="text-slate-900">{data.holders[0]}</strong> holds {data.vip_address} and answers for the cluster.
        </p>
      )}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th>Server</th>
              <th>Shared Address</th>
              <th>Settings and Password</th>
              <th>Last Report</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map(n => (
              <tr key={n.node_id}>
                <td className="font-medium text-slate-800">{n.name}</td>
                {n.status !== 'ok' ? (
                  <td colSpan={2} className="text-amber-700">{NO_REPORT[n.status]}</td>
                ) : (
                  <>
                    <td data-label="Shared Address">
                      {n.holds ? <Status kind="good">Holds it</Status> : n.running ? <Status kind="wait">Standing by</Status> : <Status kind="bad">Can't take over</Status>}
                    </td>
                    <td data-label="Settings and Password" className={`${SETTINGS[n.settings].color}`}>
                      {SETTINGS[n.settings].text}
                      {n.differences.length > 0 && <span className="font-normal"> ({n.differences.join(', ')})</span>}
                    </td>
                  </>
                )}
                <td data-label="Last Report" className="text-slate-500 whitespace-nowrap">{n.age_seconds == null ? '—' : ago(n.age_seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
