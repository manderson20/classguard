import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';
import { AupStatus, DeviceName, fmtDate } from './parts';

const WARRANTY = { ok: ['good', 'Covered'], expired: ['bad', 'Expired'], none: ['off', 'No Data'] };

// Sort: expired warranty+AUP first, then expiring, then ok/unknown
function urgencyScore(d) {
  let score = 0;
  if (d.warrantyStatus === 'expired') score += 10;
  if (d.aupStatus     === 'expired') score += 5;
  if (d.warrantyStatus === 'ok')     score -= 2;
  if (d.aupStatus     === 'expiring') score += 3;
  return score;
}

export default function FleetLifecycle() {
  const { data: devices = [], isLoading, error } = useQuery({
    queryKey: ['fleet-lifecycle'],
    queryFn:  () => api.get('/fleet/lifecycle'),
    staleTime: 60_000,
  });
  const sorted = [...devices].sort((a, b) => urgencyScore(b) - urgencyScore(a));

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Lifecycle & Warranty">
        {sorted.length > 0
          ? `${sorted.length.toLocaleString()} device${sorted.length !== 1 ? 's' : ''}, sorted by urgency`
          : 'AUP and warranty status for all devices'}
      </PageHeader>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Device</th><th>Model</th><th>Assigned</th><th>AUP Status</th><th>Warranty</th><th>Purchase Date</th></tr>
          </thead>
          <tbody>
            {(isLoading || sorted.length === 0) && !error && <EmptyRow columns={6} loading={isLoading}>No lifecycle data available. Run a sync to populate.</EmptyRow>}
            {sorted.map(d => {
              const [kind, text] = WARRANTY[d.warrantyStatus] || WARRANTY.none;
              return (
                <tr key={d.serialNumber}>
                  <td><DeviceName device={d} /></td>
                  <td>{d.deviceModel || '—'}{d.osType && <span className="block text-xs text-slate-500">{d.osType}</span>}</td>
                  <td data-label="Assigned" className="break-all">{d.assignedEmail || '—'}</td>
                  <td data-label="AUP">
                    <AupStatus status={d.aupStatus} />
                    {d.aupDate && <span className="text-xs text-slate-500 md:block max-md:ml-2">{fmtDate(d.aupDate)}</span>}
                  </td>
                  <td data-label="Warranty">
                    <Status kind={kind}>{text}</Status>
                    {d.warrantyExpires && <span className="text-xs text-slate-500 md:block max-md:ml-2">{fmtDate(d.warrantyExpires)}</span>}
                  </td>
                  <td data-label="Purchased">{fmtDate(d.purchaseDate)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
