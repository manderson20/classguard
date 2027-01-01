import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';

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

  if (error) return <p className="text-sm text-red-600 mb-8">Couldn't load the shared address status: {error.message}</p>;
  if (!data?.configured) return null;

  const nodes = [...data.nodes].sort((a, b) => Number(!!b.holds) - Number(!!a.holds));

  return (
    <div className="mb-8">
      <h2 className="font-semibold text-slate-800 mb-3">
        Shared Address <span className="font-mono text-sm font-normal text-slate-500">{data.vip_address}</span>
      </h2>

      {data.alerts.map(a => (
        <div key={a.message} role="alert" className={`border rounded-xl px-4 py-3 mb-3 text-sm ${ALERT[a.level]}`}>{a.message}</div>
      ))}
      {data.holders.length === 1 && (
        <p className="text-sm text-slate-600 mb-3">
          <strong className="text-slate-900">{data.holders[0]}</strong> holds the address and answers for the cluster.
        </p>
      )}

      <div className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead>
            <tr className="text-xs text-slate-500 border-b border-slate-200">
              <th className="px-4 py-2 font-medium">Server</th>
              <th className="px-4 py-2 font-medium">Shared Address</th>
              <th className="px-4 py-2 font-medium">Settings and Password</th>
              <th className="px-4 py-2 font-medium">Last Report</th>
            </tr>
          </thead>
          <tbody>
            {nodes.map(n => (
              <tr key={n.node_id} className="border-b border-slate-100 last:border-0">
                <td className="px-4 py-2.5 font-medium text-slate-800">{n.name}</td>
                {n.status !== 'ok' ? (
                  <td colSpan={2} className="px-4 py-2.5 text-amber-700">{NO_REPORT[n.status]}</td>
                ) : (
                  <>
                    <td className="px-4 py-2.5">
                      {n.holds
                        ? <span className="px-2 py-0.5 rounded text-xs font-semibold bg-green-100 text-green-700">Holds it</span>
                        : <span className="text-slate-500">{n.running ? 'Standing by' : "Can't take over"}</span>}
                    </td>
                    <td className={`px-4 py-2.5 ${SETTINGS[n.settings].color}`}>
                      {SETTINGS[n.settings].text}
                      {n.differences.length > 0 && <span className="font-normal"> ({n.differences.join(', ')})</span>}
                    </td>
                  </>
                )}
                <td className="px-4 py-2.5 text-slate-500 whitespace-nowrap">{n.age_seconds == null ? '—' : ago(n.age_seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
