import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';
import { DeviceName, SOURCE_LABEL, fmtDate } from './parts';

const DAY_OPTIONS = [7, 14, 30, 60, 90];

export default function FleetOffline() {
  const [days, setDays] = useState(30);
  const { data: devices = [], isLoading, error } = useQuery({
    queryKey: ['fleet-offline', days],
    queryFn:  () => api.get(`/fleet/offline?days=${days}`),
    staleTime: 60_000,
  });
  // Longest away first
  const sorted = [...devices].sort((a, b) => (b.daysSince || 0) - (a.daysSince || 0));

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Offline Devices">
        {sorted.length > 0
          ? `${sorted.length.toLocaleString()} device${sorted.length !== 1 ? 's' : ''} not seen in the last ${days} days`
          : `Devices not seen in the last ${days} days`}
      </PageHeader>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mb-4">
        <span className="text-sm text-slate-600">Days Not Seen</span>
        <Choice label="Days not seen" options={DAY_OPTIONS.map(d => [d, String(d)])} value={days} onChange={setDays} />
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Device</th><th>Model</th><th>Assigned</th><th>Last Seen</th><th>Days Offline</th><th>Sources</th></tr>
          </thead>
          <tbody>
            {(isLoading || sorted.length === 0) && !error && <EmptyRow columns={6} loading={isLoading}>No devices offline for more than {days} days.</EmptyRow>}
            {sorted.map(d => (
              <tr key={d.serialNumber}>
                <td><DeviceName device={d} /></td>
                <td>{d.deviceModel || '—'}{d.osType && <span className="block text-xs text-slate-500">{d.osType}</span>}</td>
                <td data-label="Assigned" className="break-all">{d.assignedEmail || '—'}</td>
                <td data-label="Last Seen">{fmtDate(d.lastSeen)}</td>
                <td data-label="Days Offline">
                  {d.daysSince > 30 ? <Status kind={d.daysSince > 60 ? 'bad' : 'warn'}>{d.daysSince}</Status> : d.daysSince ?? '—'}
                </td>
                <td className="max-md:hidden!">{(d.sources || []).map(s => SOURCE_LABEL[s] || s).join(', ')}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
