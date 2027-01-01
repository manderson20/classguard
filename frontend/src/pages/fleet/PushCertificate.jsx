import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { csvCell } from '../../lib/spreadsheet';
import InstructionsLink from '../../components/InstructionsLink';
import Choice from '../../components/page/Choice';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';
import Numbers from '../../components/page/Numbers';
import { DeviceName, fmtDate } from './parts';

const KINDS = [['iOS', 'iPhone'], ['iPadOS', 'iPad'], ['macOS', 'Mac'], ['tvOS', 'Apple TV']];
const breakdown = group => KINDS.filter(([key]) => group[key]).map(([key, name]) => `${group[key]} ${name}`).join(', ');
const things = n => `${n.toLocaleString()} device${n === 1 ? '' : 's'}`;

function exportCsv(devices, certDate) {
  const day = iso => (iso ? new Date(iso).toLocaleDateString() : '');
  const rows = [
    ['Serial Number', 'Device Name', 'Model', 'OS Type', 'Assigned To', 'Asset Tag', 'Enrolled Date', 'Last Sync'],
    ...devices.map(d => [d.serialNumber || '', d.deviceName || '', d.deviceModel || '', d.osType || '', d.assignedEmail || '', d.assetTag || '', day(d.enrolledAt), day(d.lastSync)]),
  ];
  const url = URL.createObjectURL(new Blob([rows.map(r => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = `old-cert-devices-before-${certDate}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function Devices({ devices, certDate }) {
  const [os, setOs]         = useState('');
  const [search, setSearch] = useState('');
  const words = search.trim().toLowerCase();
  const shown = devices.filter(d => (!os || d.osType === os)
    && (!words || [d.deviceName, d.serialNumber, d.assignedEmail, d.assetTag].some(v => v?.toLowerCase().includes(words))));
  return (
    <section>
      <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900">Devices Needing Re-Enrollment</h2>
          <p className="text-sm text-slate-500">Mosyle can&apos;t send these commands, such as lock, wipe or profile installs, until they are wiped and enrolled again.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => exportCsv(devices, certDate)}>Export CSV</button>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <input type="search" className="input sm:w-72!" placeholder="Search Name, Serial or Email" aria-label="Search name, serial or email"
          value={search} onChange={e => setSearch(e.target.value)} />
        <Choice label="OS" options={[['', 'All'], ...KINDS.map(([key]) => [key, key])]} value={os} onChange={setOs} />
      </div>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Device</th><th>OS</th><th>Assigned To</th><th>Asset Tag</th><th>Last Enrolled</th><th>Last Seen</th></tr></thead>
          <tbody>
            {shown.length === 0 && <EmptyRow columns={6}>No devices match your filters.</EmptyRow>}
            {shown.map(d => (
              <tr key={d.serialNumber || d.deviceName}>
                <td><DeviceName device={d} /></td>
                <td>{d.osType || '—'}</td>
                <td data-label="Assigned To" className="break-all">{d.assignedEmail || '—'}</td>
                <td data-label="Asset Tag">{d.assetTag || '—'}</td>
                <td data-label="Last Enrolled">{fmtDate(d.enrolledAt)}</td>
                <td data-label="Last Seen">{fmtDate(d.lastSync)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Details({ data, save, mayEdit }) {
  const saved = { certDate: data.certDate || '', appleId: data.appleId || '', certExpiry: data.certExpiry || '' };
  const [form, setForm] = useState(saved);
  const changed = Object.keys(saved).some(key => saved[key] !== form[key]);
  const send = values => save.mutate(Object.fromEntries(Object.entries(values).map(([key, v]) => [key, v || null])));
  const clear = () => { const none = { certDate: '', appleId: '', certExpiry: '' }; setForm(none); send(none); };
  const field = (key, label, type, hint) => (
    <label className="block">
      <span className="label">{label}</span>
      <input type={type} className="input" disabled={!mayEdit} value={form[key]} placeholder={type === 'email' ? 'e.g. mdm-admin@district.org' : undefined}
        onChange={e => { save.reset(); setForm({ ...form, [key]: e.target.value }); }} />
      <span className="block text-xs text-slate-500 mt-1">{hint}</span>
    </label>
  );

  return (
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); send(form); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Certificate Details</h2>
        <p className="text-sm text-slate-500">In Mosyle: <strong>Settings &gt; MDM Settings &gt; Push Certificate</strong>. <InstructionsLink to="device-fleet" /></p>
      </div>
      {data.certDate && (data.autoDetected ? <Status kind="warn">Estimated: Check This Date</Status> : <Status kind="good">Manually Set</Status>)}
      {field('certDate', 'Certificate Created On', 'date', data.autoDetected ? 'Estimated from the day many devices enrolled. Check it in the Apple Push Certificates Portal.' : 'The day it was created, not renewed.')}
      {field('appleId', 'Apple ID Used to Create Certificate', 'email', 'The Apple ID shown in Mosyle MDM Settings or the Push Certificates Portal.')}
      {field('certExpiry', 'Old Certificate Expires On', 'date', 'After that, ClassGuard can find devices that stopped responding.')}
      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      {mayEdit && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={!changed || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
          {data.certDate && <button type="button" className="btn-secondary" disabled={save.isPending} onClick={clear}>Clear</button>}
          {save.isSuccess && !changed && <span className="text-sm text-green-700" role="status">Saved</span>}
        </div>
      )}
    </form>
  );
}

function Import() {
  const qc = useQueryClient();
  const upload = useMutation({
    mutationFn: file => { const form = new FormData(); form.append('file', file); return api.post('/fleet/apple/cert-status/import-csv', form); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fleet-apple-cert'] }),
  });
  const r = upload.data;
  return (
    <section className="card p-5 space-y-3">
      <div>
        <h2 className="font-semibold text-slate-900">Reconcile from Mosyle Export</h2>
        <p className="text-sm text-slate-500">
          Upload the list of converted devices. All other devices are marked as needing enrollment. In Mosyle: <strong>Devices &gt; Filter by push cert status &gt; Export CSV</strong>.
        </p>
      </div>
      <label className={`btn-secondary cursor-pointer focus-within:ring-2 focus-within:ring-primary-500 ${upload.isPending ? 'opacity-60 pointer-events-none' : ''}`}>
        {upload.isPending ? 'Importing…' : 'Upload Converted List'}
        <input type="file" accept=".csv,.txt" className="sr-only" disabled={upload.isPending}
          onChange={e => { const file = e.target.files?.[0]; e.target.value = ''; if (file) upload.mutate(file); }} />
      </label>
      {r && (
        <p className="text-sm text-slate-700" role="status">
          Matched {r.matchedInDb} of {r.convertedInFile} devices in the file. {r.newCert} on the new certificate, {r.oldCert} needing re-enrollment.
          {r.unblocked > 0 && ` ${things(r.unblocked)} can use the main Wi-Fi network again.`}
        </p>
      )}
      {upload.isError && <p className="text-sm text-red-600" role="alert">Import failed: {upload.error.message}</p>}
    </section>
  );
}

const WIFI_DONE = {
  'detect-stale': r => `Found ${things(r.detected)} that stopped responding. ${r.oldCert} now need re-enrollment.`,
  'block-wifi':   r => `${things(r.blocked)} blocked at the next Wi-Fi sign-in.${r.skipped > 0 ? ` ${r.skipped} skipped, because their Wi-Fi address isn't known.` : ''}`,
  'unblock-wifi': r => `${things(r.unblocked)} can use the main network again.`,
};

function Wifi({ data }) {
  const qc = useQueryClient();
  const act = useMutation({
    mutationFn: action => api.post(`/fleet/apple/cert-status/${action}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fleet-apple-cert'] }),
  });
  const old = data.summary?.oldCert.total || 0;
  const block = async () => {
    if (await ask({ title: `Block ${things(old)} from the main Wi-Fi network?`, text: 'They are turned away the next time they connect, until they are enrolled again.', action: 'Block' })) act.mutate('block-wifi');
  };
  const doing = act.isPending && act.variables;
  return (
    <section className="card p-5 space-y-3">
      <div>
        <h2 className="font-semibold text-slate-900">802.1X WiFi Enforcement</h2>
        <p className="text-sm text-slate-500">Blocks devices with the old certificate from the main Wi-Fi network.</p>
      </div>
      {data.wifiBlockedCount > 0 && <Status kind="bad">{things(data.wifiBlockedCount)} blocked</Status>}
      <div className="flex flex-wrap gap-2">
        {data.certExpiry && <button type="button" className="btn-secondary" disabled={act.isPending} onClick={() => act.mutate('detect-stale')}>{doing === 'detect-stale' ? 'Detecting…' : 'Detect Stale Devices'}</button>}
        {data.wifiBlockedCount > 0 && <button type="button" className="btn-secondary" disabled={act.isPending} onClick={() => act.mutate('unblock-wifi')}>{doing === 'unblock-wifi' ? 'Unblocking…' : 'Unblock Re-Enrolled Devices'}</button>}
        <button type="button" className="btn-danger" disabled={act.isPending || !old} onClick={block}>{doing === 'block-wifi' ? 'Blocking…' : `Block Old-Cert Devices (${old})`}</button>
      </div>
      {!data.certExpiry && <p className="text-xs text-slate-500">Set when the old certificate expires to find devices that stopped responding after it.</p>}
      {act.isSuccess && <p className="text-sm text-slate-700" role="status">{WIFI_DONE[act.variables](act.data)}</p>}
      {act.isError && <p className="text-sm text-red-600" role="alert">{act.error.message}</p>}
    </section>
  );
}

// Which Apple devices still trust a push certificate that was replaced.
export default function PushCertificate({ mayEdit }) {
  const qc = useQueryClient();
  // Here, because the form starts over with what the server has after each save.
  const save = useMutation({
    mutationFn: values => api.put('/fleet/apple/cert-status/threshold', values),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['fleet-apple-cert'] }),
  });
  const { data, isLoading, error } = useQuery({
    queryKey: ['fleet-apple-cert'],
    queryFn:  () => api.get('/fleet/apple/cert-status'),
    staleTime: 30_000,
  });
  if (isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  if (error) return <p role="alert" className="text-sm text-red-600">{error.message}</p>;

  const { summary, certDate, oldCertDevices } = data;
  const total = summary ? summary.newCert.total + summary.oldCert.total : 0;
  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        Only a <strong>replaced</strong> certificate means wiping every device. If you <strong>renewed</strong> it, the push topic stays the same and devices keep working.
      </p>
      {total > 0 && (
        <div className="[&>*]:mb-0">
          <Numbers items={[
            ['On New Certificate', summary.newCert.total, { note: breakdown(summary.newCert) }],
            ['Needs Re-Enrollment', summary.oldCert.total, { note: breakdown(summary.oldCert), tone: summary.oldCert.total ? 'text-amber-700' : undefined }],
            ['Re-Enrollment Progress', `${Math.round((summary.newCert.total / total) * 100)}%`, { note: `${summary.newCert.total} of ${total} completed` }],
          ]} />
        </div>
      )}
      {total > 0 && (summary.oldCert.total > 0
        ? <Devices devices={oldCertDevices} certDate={certDate} />
        : <p><Status kind="good">All devices are on the new certificate</Status></p>)}
      <div className="grid lg:grid-cols-2 gap-4 items-start">
        <Details key={`${certDate} ${data.appleId} ${data.certExpiry}`} data={data} save={save} mayEdit={mayEdit} />
        {mayEdit && <div className="space-y-4"><Import /><Wifi data={data} /></div>}
      </div>
    </div>
  );
}
