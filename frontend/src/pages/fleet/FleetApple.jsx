import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import PushCertificate from './PushCertificate';
import EmptyRow from '../../components/page/EmptyRow';
import { DeviceName, fmtDate } from './parts';

const UPDATE = { upToDate: ['good', 'Up to Date'], behind: ['warn', 'Update Available'], unknown: ['off', 'Unknown'] };

function VersionRow({ row }) {
  const qc = useQueryClient();
  const [latest, setLatest] = useState(row.latest_version || '');
  const [oldest, setOldest] = useState(row.min_supported_version || '');
  const save = useMutation({
    mutationFn: () => api.put(`/fleet/apple/os-reference/${encodeURIComponent(row.os_family)}`, { latest_version: latest, min_supported_version: oldest }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fleet-apple-os-ref'] });
      qc.invalidateQueries({ queryKey: ['fleet-apple'] });
    },
  });
  const field = (label, value, set, example) => (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" value={value} placeholder={example} onChange={e => { save.reset(); set(e.target.value); }} />
    </label>
  );
  return (
    <form className="py-4 first:pt-0 last:pb-0" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <h3 className="font-semibold text-slate-900">{row.os_family}</h3>
      {row.notes && <p className="text-xs text-slate-500">{row.notes}</p>}
      <div className="grid sm:grid-cols-2 gap-3 mt-2">
        {field('Latest Version', latest, setLatest, 'e.g. 14.5')}
        {field('Minimum Supported Version', oldest, setOldest, 'e.g. 12.0')}
      </div>
      <div className="flex items-center gap-3 mt-3">
        <button className="btn-secondary btn-sm" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        {save.isSuccess && <span className="text-sm text-green-700" role="status">Saved</span>}
        {save.isError && <span className="text-sm text-red-600" role="alert">{save.error.message}</span>}
      </div>
    </form>
  );
}

function VersionsModal({ onClose }) {
  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['fleet-apple-os-ref'],
    queryFn:  () => api.get('/fleet/apple/os-reference'),
    staleTime: 60_000,
  });
  return (
    <Modal wide title="Override OS Reference Versions" onClose={onClose} footer={<button type="button" className="btn-primary" onClick={onClose}>Done</button>}>
      {rows.length ? <div className="divide-y divide-slate-200">{rows.map(r => <VersionRow key={r.os_family} row={r} />)}</div>
        : <p className="text-sm text-slate-500">{isLoading ? 'Loading…' : 'No OS reference data available.'}</p>}
    </Modal>
  );
}

function Devices() {
  const [os, setOs]         = useState('');
  const [update, setUpdate] = useState('');
  const params = new URLSearchParams({ ...(os && { os }), ...(update && { updateStatus: update }) });
  const { data: devices = [], isLoading, error } = useQuery({
    queryKey: ['fleet-apple', os, update],
    queryFn:  () => api.get(`/fleet/apple?${params}`),
    staleTime: 30_000,
  });
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <Choice label="OS" options={[['', 'All'], ['macOS', 'macOS'], ['iOS', 'iOS'], ['iPadOS', 'iPadOS']]} value={os} onChange={setOs} />
        <select className="input w-full! sm:w-52!" aria-label="Update status" value={update} onChange={e => setUpdate(e.target.value)}>
          <option value="">All Update Statuses</option>
          {Object.entries(UPDATE).map(([key, [, text]]) => <option key={key} value={key}>{text}</option>)}
        </select>
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Device</th><th>Model</th><th>Version</th><th>Status</th><th>Assigned</th><th>Asset Tag</th><th>Last Sync</th></tr>
          </thead>
          <tbody>
            {(isLoading || devices.length === 0) && !error && <EmptyRow columns={7} loading={isLoading}>No Apple devices match your filters.</EmptyRow>}
            {devices.map(d => {
              const [kind, text] = UPDATE[d.updateStatus] || UPDATE.unknown;
              return (
                <tr key={d.serialNumber}>
                  <td><DeviceName device={d} /></td>
                  <td>{d.deviceModel || '—'}</td>
                  <td className="whitespace-nowrap">{[d.osType, d.osVersion].filter(Boolean).join(' ') || '—'}</td>
                  <td>
                    <Status kind={kind}>{text}</Status>
                    {d.updateStatus === 'behind' && <span className="block text-xs text-slate-500">Latest: {d.latestVersion}</span>}
                  </td>
                  <td data-label="Assigned" className="break-all">{d.assignedEmail || '—'}</td>
                  <td data-label="Asset Tag">{d.assetTag || '—'}</td>
                  <td data-label="Last Sync">{fmtDate(d.lastSync)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function FleetApple() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('device_fleet.edit');
  const [tab, setTab]           = useState('devices');
  const [versions, setVersions] = useState(false);
  const sync = useMutation({
    mutationFn: () => api.post('/fleet/apple/os-reference/sync'),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fleet-apple'] });
      qc.invalidateQueries({ queryKey: ['fleet-apple-os-ref'] });
    },
  });
  const found = sync.data && [sync.data.ios && `iOS and iPadOS ${sync.data.ios}`, sync.data.macos && `macOS ${sync.data.macos}`].filter(Boolean).join(', ');

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Apple Devices" actions={tab === 'devices' && mayEdit && (
        <>
          <button type="button" className="btn-secondary" onClick={() => setVersions(true)}>Override Versions</button>
          <button type="button" className="btn-primary" disabled={sync.isPending} onClick={() => sync.mutate()}
            title="Gets the latest iOS, iPadOS and macOS versions from the SOFA feed (Mac Admins community)">
            {sync.isPending ? 'Syncing…' : 'Sync from Apple'}
          </button>
        </>
      )}>
        macOS, iOS, and iPadOS devices from Mosyle
      </PageHeader>

      <Tabs tabs={[['devices', 'All Devices'], ['cert', 'Push Certificate Status']]} value={tab} onChange={setTab} />
      {sync.isSuccess && <p role="status" className="text-sm text-green-700 mb-4">{found ? `Latest versions: ${found}.` : 'The feed had no versions.'}</p>}
      {sync.isError && <p role="alert" className="text-sm text-red-600 mb-4">Sync failed: {sync.error.message}</p>}

      {tab === 'cert' ? <PushCertificate mayEdit={mayEdit} /> : <Devices />}
      {versions && <VersionsModal onClose={() => setVersions(false)} />}
    </div>
  );
}
