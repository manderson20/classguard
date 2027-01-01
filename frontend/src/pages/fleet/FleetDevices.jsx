import { useState, useEffect } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '../../lib/api';
import { downloadFile } from '../../lib/download';
import { tell } from '../../lib/ask';
import PageHeader from '../../components/page/PageHeader';
import Pager from '../../components/page/Pager';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';
import { DeviceName, SOURCE_LABEL, fmtDate } from './parts';

const OS_OPTIONS = ['ChromeOS', 'macOS', 'iOS', 'iPadOS'];

function useDebounced(value, delay = 300) {
  const [d, setD] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setD(value), delay);
    return () => clearTimeout(t);
  }, [value, delay]);
  return d;
}

const exportCsv = () => downloadFile('/fleet/export.csv', 'Fleet Devices.csv').catch(err => tell('The export didn\'t work', err.message));

// Google sends its statuses in capitals, such as ACTIVE.
const statusText = text => (text && text === text.toUpperCase() ? text[0] + text.slice(1).toLowerCase() : text);

const LIMIT = 100;

export default function FleetDevices() {
  const [os,     setOs]     = useState('');
  const [source, setSource] = useState('');
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const q = useDebounced(search);

  // Reset offset when filters change
  useEffect(() => setOffset(0), [os, source, q]);

  const params = new URLSearchParams();
  if (os)     params.set('os', os);
  if (source) params.set('source', source);
  if (q)      params.set('q', q);
  params.set('limit',  String(LIMIT));
  params.set('offset', String(offset));

  const { data, isLoading, error } = useQuery({
    queryKey: ['fleet-devices', os, source, q, offset],
    queryFn:  () => api.get(`/fleet/devices?${params.toString()}`),
    staleTime: 30_000,
    placeholderData: keepPreviousData,
  });

  const devices = data?.devices || [];
  const total   = data?.total   || 0;
  const pages   = Math.ceil(total / LIMIT);
  const page    = Math.floor(offset / LIMIT) + 1;

  const some = os || source || q;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="All Devices" actions={<button className="btn-secondary" onClick={exportCsv}>Export CSV</button>}>
        {total > 0 ? `${total.toLocaleString()} ${total === 1 ? 'device' : 'devices'}${some ? ' found' : ''}` : 'All managed devices across integrations'}
      </PageHeader>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3 mb-4">
        <input type="search" className="input col-span-2 sm:w-72" placeholder="Search Name, Serial or Email" aria-label="Search name, serial or email"
          value={search} onChange={e => setSearch(e.target.value)} />
        <select className="input sm:w-44" aria-label="OS" value={os} onChange={e => setOs(e.target.value)}>
          <option value="">All OS</option>
          {OS_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
        </select>
        <select className="input sm:w-44" aria-label="Source" value={source} onChange={e => setSource(e.target.value)}>
          <option value="">All Sources</option>
          <option value="mosyle">Mosyle</option>
          <option value="snipeit">Snipe-IT</option>
          <option value="google_admin">Google Admin</option>
        </select>
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Device</th><th>Model</th><th>OS</th><th>Assigned</th><th>Status</th><th>Sources</th><th>Network</th></tr>
          </thead>
          <tbody>
            {(isLoading || devices.length === 0) && !error && <EmptyRow columns={7} loading={isLoading}>No devices match your filters.</EmptyRow>}
            {devices.map(d => (
              <tr key={d.serialNumber}>
                <td><DeviceName device={d} /></td>
                <td className="max-md:hidden!">{d.deviceModel || '—'}</td>
                <td className="whitespace-nowrap">{[d.osType, d.osVersion].filter(Boolean).join(' ') || '—'}</td>
                <td data-label="Assigned">
                  {d.assignedUser || d.assignedEmail || '—'}
                  {d.assignedUser && d.assignedEmail && <span className="block text-xs text-slate-500 break-all">{d.assignedEmail}</span>}
                </td>
                <td data-label="Status">{statusText(d.status) || '—'}</td>
                <td className="max-md:hidden!">{(d.sources || []).map(s => SOURCE_LABEL[s.source] || s.source).join(', ')}</td>
                <td className="whitespace-nowrap">
                  {d.network?.status === 'online' ? <Status kind="good">Online</Status> : <Status kind="off">Offline</Status>}
                  {(d.network?.apName || d.network?.lastSeen) && (
                    <span className="block text-xs text-slate-500">{[d.network.apName, d.network.lastSeen && fmtDate(d.network.lastSeen)].filter(Boolean).join(' · ')}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pager page={page} pages={pages} onChange={n => setOffset((n - 1) * LIMIT)} />
    </div>
  );
}
