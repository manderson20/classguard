import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import Modal from '../../components/Modal';
import PageActions from '../../components/page/PageActions';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import { Duration, InUse, OptionsTab, SubnetStatus, TimeLeft, askDelete } from './dhcp/parts';
import { useAuth } from '../../contexts/AuthContext';

// ---------------------------------------------------------------------------
// The two servers that give out addresses, when there are two
// ---------------------------------------------------------------------------
function DhcpServers({ inUse }) {
  const { data } = useQuery({
    queryKey: ['dhcp-ha'],
    queryFn:  () => api.get('/dhcp/ha-status'),
    refetchInterval: 15_000,
  });
  if (!data?.servers || !inUse) return null;

  const { pair, servers } = data;
  const [kind, text] = pair?.state === 'ready'
    ? ['good', `${pair.active || servers[0].hostname} gives out addresses. ${servers.find(s => s.hostname !== (pair.active || servers[0].hostname)).hostname} has the same list and takes over if it stops.`]
    : pair?.state === 'alone'
      ? ['warn', `${pair.this_server} gives out addresses alone, because it can’t reach ${pair.partner}. Devices notice nothing, but no other server can take over now.`]
      : pair
        ? ['warn', 'The two servers are comparing their lists. This takes a few seconds after a change.']
        : ['bad', 'The DHCP server on this server doesn’t answer yet.'];

  return (
    <div className="mb-4 card px-4 py-3 text-sm">
      <p className="flex items-start gap-2 text-slate-800"><Status kind={kind} /><span>{text}</span></p>
      <p className="mt-1 ml-6 text-xs text-slate-500">
        Your router has to send DHCP requests to both: {servers.map(s => `${s.address} (${s.hostname})`).join(' and ')}.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Subnets tab
// ---------------------------------------------------------------------------
const EMPTY_SUBNET = {
  kea_subnet_id: '', subnet: '', label: '', pool_start: '', pool_end: '',
  gateway: '', dns_servers: '', domain_name: '', lease_time_seconds: 86400, excluded_ranges: '',
};

function SubnetsTab() {
  const qc = useQueryClient();
  const [modal, setModal]   = useState(null); // null | 'add' | { ...editRow }
  const [form, setForm]     = useState(EMPTY_SUBNET);
  const [powerTarget, setPower] = useState(null);
  const [keaError, setErr]  = useState(null);

  const { data: subnets = [], isLoading } = useQuery({
    queryKey: ['dhcp-subnets'],
    queryFn:  () => api.get('/dhcp/subnets'),
    refetchInterval: 30_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['dhcp-subnets'] });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        ...form,
        kea_subnet_id: parseInt(form.kea_subnet_id, 10),
        lease_time_seconds: parseInt(form.lease_time_seconds, 10),
        dns_servers: form.dns_servers.split(',').map(s => s.trim()).filter(Boolean),
      };
      return modal === 'add'
        ? api.post('/dhcp/subnets', payload)
        : api.put(`/dhcp/subnets/${modal.id}`, payload);
    },
    onSuccess: () => { invalidate(); setModal(null); setErr(null); },
    onError:   err => setErr(err.message),
  });

  const power = useMutation({
    mutationFn: row => api.put(`/dhcp/subnets/${row.id}`, { is_active: !row.is_active }),
    onSuccess:  () => { invalidate(); setPower(null); },
    onError:    invalidate,
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/dhcp/subnets/${id}`),
    onSuccess:  invalidate,
  });

  function openEdit(row) {
    setForm({
      kea_subnet_id: row.kea_subnet_id,
      subnet: row.subnet,
      label:  row.label ?? '',
      pool_start: row.pool_start,
      pool_end:   row.pool_end,
      gateway:    row.gateway ?? '',
      dns_servers: Array.isArray(row.dns_servers) ? row.dns_servers.join(', ') : (row.dns_servers ?? ''),
      domain_name: row.domain_name ?? '',
      lease_time_seconds: row.lease_time_seconds,
      excluded_ranges: row.excluded_ranges?.join(', ') ?? '',
    });
    setModal(row);
  }

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <PageActions>
        <button className="btn-primary" onClick={() => { setForm(EMPTY_SUBNET); setModal('add'); }}>Add Subnet</button>
      </PageActions>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {['Name','Addresses Handed Out','Gateway','DNS','Lease Time','In Use','IP Address Management','Status',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {subnets.map(s => (
              <tr key={s.id}>
                <td>
                  <div className="font-medium text-slate-900">{s.label || s.subnet}</div>
                  {s.label && <div className="font-mono text-xs text-slate-500">{s.subnet}</div>}
                </td>
                <td data-label="Addresses Handed Out" className="font-mono text-xs">
                  {s.pool_start} – {s.pool_end}
                  {s.excluded_ranges?.length > 0 && <div className="text-slate-500 font-sans">except {s.excluded_ranges.join(', ')}</div>}
                </td>
                <td data-label="Gateway" className="font-mono text-xs">{s.gateway || '—'}</td>
                <td data-label="DNS">
                  {s.dns_servers?.length
                    ? s.dns_servers.join(', ')
                    : <span title={s.default_dns_servers?.join(', ')}>Automatic</span>}
                </td>
                <td data-label="Lease Time" className="whitespace-nowrap"><Duration seconds={s.lease_time_seconds} /></td>
                <td data-label="In Use"><InUse stats={s.kea_stats} /></td>
                <td data-label="IP Address Management">
                  {s.ipam_subnet_name
                    ? <Link to="/admin/ipam" className="text-primary-700 hover:underline">{s.ipam_subnet_name}</Link>
                    : '—'}
                </td>
                <td data-label="Status"><SubnetStatus off={!s.is_active} stats={s.kea_stats} /></td>
                <td className="text-right">
                  <RowMenu label={s.label || s.subnet} items={[
                    { label: 'Edit', onClick: () => openEdit(s) },
                    { label: s.is_active ? 'Turn Off' : 'Turn On', onClick: () => setPower(s) },
                    { label: 'Delete', danger: true, onClick: async () => { if (await askDelete(s)) del.mutate(s.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!subnets.length && (
              <tr><td colSpan={9} className="text-center text-slate-500">No subnets configured</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Add / Edit modal */}
      {modal && (
        <Modal title={modal === 'add' ? 'Add Subnet' : 'Edit Subnet'} onClose={() => setModal(null)}>
          <div className="grid grid-cols-2 gap-3">
            {[
              ['Kea Subnet ID', 'kea_subnet_id', 'number'],
              ['Subnet CIDR',   'subnet',        'text'],
              ['Label',         'label',         'text'],
              ['Pool Start',    'pool_start',    'text'],
              ['Pool End',      'pool_end',      'text'],
              ['Excluded Addresses', 'excluded_ranges', 'text', 'Such as 10.0.0.5-10.0.0.9, 10.0.0.20'],
              ['Gateway',       'gateway',       'text'],
              ['DNS Servers',   'dns_servers',   'text', 'Empty: Your ClassGuard Servers'],
              ['Domain Name',   'domain_name',   'text'],
              ['Lease Time (s)','lease_time_seconds','number'],
            ].map(([label, key, type, placeholder]) => (
              <label key={key} className="col-span-1 flex flex-col gap-1 text-xs font-medium text-slate-600">
                {label}
                <input type={type} value={form[key] ?? ''}
                  placeholder={placeholder}
                  onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                  className="input" />
              </label>
            ))}
          </div>
          {keaError && <p className="text-red-500 text-xs mt-2">{keaError}</p>}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}

      {/* Turn on / off */}
      {powerTarget && (
        <Modal title={`Turn ${powerTarget.is_active ? 'off' : 'on'} ${powerTarget.label || powerTarget.subnet}?`} onClose={() => { setPower(null); power.reset(); }}>
          {powerTarget.is_active ? (
            <p className="text-slate-600 text-sm">
              ClassGuard stops giving out addresses on {powerTarget.subnet}. Devices there need another DHCP server before their address expires.
            </p>
          ) : (
            <div className="text-slate-600 text-sm space-y-2">
              <p>ClassGuard starts giving out addresses on {powerTarget.subnet}. Turn off any other DHCP server for it first.</p>
              {powerTarget.windows_import && (
                <p>
                  ClassGuard doesn’t know which addresses Windows has given out since. To bring them along, save a new file in Windows
                  and choose “Import and turn on” under <Link className="text-primary-700 underline" to="/admin/windows-import">Windows Import</Link> instead.
                </p>
              )}
            </div>
          )}
          {power.error && <p className="text-red-600 text-sm mt-2">{power.error.message}</p>}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => { setPower(null); power.reset(); }} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => power.mutate(powerTarget)} disabled={power.isPending} className="btn-primary text-sm">
              {power.isPending ? 'Saving…' : powerTarget.is_active ? 'Turn Off' : 'Turn On'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Reservations tab
// ---------------------------------------------------------------------------
const EMPTY_RES = { subnet_id: '', mac_address: '', ip_address: '', hostname: '' };

function ReservationsTab({ subnets }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [modal, setModal]   = useState(false);
  const [form, setForm]     = useState(EMPTY_RES);
  const [csvError, setCsvError] = useState(null);

  const { data: reservations = [], isLoading } = useQuery({
    queryKey: ['dhcp-reservations'],
    queryFn:  async () => {
      const rows = await Promise.all(
        subnets.map(s => api.get(`/dhcp/subnets/${s.id}/reservations`)
          .then(r => r.map(res => ({ ...res, subnet_cidr: s.subnet, subnet_label: s.label })))
          .catch(() => []))
      );
      return rows.flat();
    },
    enabled: subnets.length > 0,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['dhcp-reservations'] });

  const add = useMutation({
    mutationFn: () => api.post('/dhcp/reservations', form),
    onSuccess:  () => { invalidate(); setModal(false); setForm(EMPTY_RES); },
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/dhcp/reservations/${id}`),
    onSuccess:  invalidate,
  });

  const filtered = search
    ? reservations.filter(r =>
        r.mac_address?.includes(search) ||
        r.ip_address?.includes(search)  ||
        r.hostname?.toLowerCase().includes(search.toLowerCase()) ||
        r.student_name?.toLowerCase().includes(search.toLowerCase()))
    : reservations;

  function importCsv(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async (ev) => {
      setCsvError(null);
      const lines = ev.target.result.split('\n').filter(Boolean);
      const errors = [];
      for (const line of lines) {
        const [mac, ip, hostname, subnet_id] = line.split(',').map(s => s.trim());
        if (!mac || !ip || !subnet_id) { errors.push(line); continue; }
        await api.post('/dhcp/reservations', { mac_address: mac, ip_address: ip, hostname, subnet_id })
          .catch(() => errors.push(line));
      }
      if (errors.length) setCsvError(`Failed rows: ${errors.slice(0, 3).join('; ')}`);
      invalidate();
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <PageActions><button className="btn-primary" onClick={() => setModal(true)}>Add Reservation</button></PageActions>
      <div className="flex items-center gap-2 mb-4">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} className="input bg-white"
          placeholder="Search MAC, IP, hostname, student…" aria-label="Search MAC, IP, hostname, student…" />
        <label className="btn-secondary text-sm cursor-pointer whitespace-nowrap">
          Import CSV
          <input type="file" accept=".csv,.txt" className="hidden" onChange={importCsv} />
        </label>
      </div>
      {csvError && <p className="text-amber-600 text-xs mb-2">{csvError}</p>}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {['MAC Address','IP Address','Hostname','Subnet','Student',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-slate-700">{r.mac_address}</td>
                <td data-label="IP Address" className="font-mono text-slate-700">{r.ip_address}</td>
                <td data-label="Hostname">{r.hostname || '—'}</td>
                <td data-label="Subnet">{r.subnet_label || r.subnet_cidr}</td>
                <td data-label="Student">{r.student_name || '—'}</td>
                <td className="text-right">
                  <button className="font-medium text-red-700 hover:underline" onClick={async () => {
                    if (await ask({ title: `Remove the reservation for ${r.ip_address}?`, action: 'Remove' })) del.mutate(r.id);
                  }}>Remove</button>
                </td>
              </tr>
            ))}
            {!filtered.length && (
              <tr><td colSpan={6} className="text-center text-slate-500">No reservations</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title="Add Reservation" onClose={() => setModal(false)}>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Subnet
              <select value={form.subnet_id} onChange={e => setForm(f => ({ ...f, subnet_id: e.target.value }))}
                className="input bg-white">
                <option value="">Select Subnet…</option>
                {subnets.map(s => (
                  <option key={s.id} value={s.id}>{s.label || s.subnet}</option>
                ))}
              </select>
            </label>
            {[
              ['MAC Address (aa:bb:cc:dd:ee:ff)', 'mac_address'],
              ['IP Address', 'ip_address'],
              ['Hostname (Optional)', 'hostname'],
            ].map(([label, key]) => (
              <label key={key} className="flex flex-col gap-1 text-xs font-medium text-slate-600">
                {label}
                <input value={form[key]} onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                  className="input" />
              </label>
            ))}
          </div>
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => setModal(false)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => add.mutate()} disabled={add.isPending} className="btn-primary text-sm">
              {add.isPending ? 'Adding…' : 'Add'}
            </button>
          </div>
          {add.isError && <p className="text-red-500 text-xs mt-2">{add.error?.message}</p>}
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Active Leases tab
// ---------------------------------------------------------------------------
function LeasesTab() {
  const qc = useQueryClient();

  const { data: leases = [], isLoading, dataUpdatedAt } = useQuery({
    queryKey: ['dhcp-leases'],
    queryFn:  () => api.get('/dhcp/leases'),
    refetchInterval: 30_000,
  });

  const expire = useMutation({
    mutationFn: ip => api.delete(`/dhcp/leases/${ip}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['dhcp-leases'] }),
  });

  function exportCsv() {
    const header = 'IP,MAC,Hostname,Expiry,Student\n';
    const rows = leases.map(l =>
      // A device picks its own hostname, and a spreadsheet would run "=...".
      [l['ip-address'], l['hw-addr'], l.hostname ?? '', l['expire'] ? new Date(l['expire'] * 1000).toISOString() : '', l.student?.full_name ?? '']
        .map(v => `"${String(v ?? '').replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`).join(',')
    ).join('\n');
    const blob = new Blob([header + rows], { type: 'text/csv' });
    const a    = document.createElement('a');
    a.href     = URL.createObjectURL(blob);
    a.download = 'leases.csv';
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm text-slate-500">
          {leases.length} active lease{leases.length !== 1 ? 's' : ''} ·
          auto-refreshes every 30s
          {dataUpdatedAt ? ` · updated ${new Date(dataUpdatedAt).toLocaleTimeString()}` : ''}
        </span>
        <button onClick={exportCsv} className="btn-secondary text-sm">Export CSV</button>
      </div>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {['IP Address','MAC Address','Hostname','Expires','Student',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {leases.map(l => (
              <tr key={l['ip-address']}>
                <td className="font-mono text-slate-800">{l['ip-address']}</td>
                <td data-label="MAC Address" className="font-mono text-xs">{l['hw-addr']}</td>
                <td data-label="Hostname">{l.hostname || '—'}</td>
                <td data-label="Expires"><TimeLeft until={l.expire} /></td>
                <td data-label="Student">
                  {l.student ? (
                    <span>{l.student.full_name} <span className="text-slate-400">({l.student.email})</span></span>
                  ) : '—'}
                </td>
                <td>
                  <button className="font-medium text-red-700 hover:underline whitespace-nowrap" onClick={async () => {
                    if (await ask({ title: `Force-expire the lease for ${l['ip-address']}?`, action: 'Force Expire' })) expire.mutate(l['ip-address']);
                  }}>Force Expire</button>
                </td>
              </tr>
            ))}
            {!leases.length && (
              <tr><td colSpan={6} className="text-center text-slate-500">No active leases</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Options people add most
// ---------------------------------------------------------------------------
const COMMON_OPTIONS = [
  { label: 'DNS Servers',  option_name: 'domain-name-servers', option_code: 6,  placeholder: '8.8.8.8, 8.8.4.4' },
  { label: 'NTP Server',   option_name: 'ntp-servers',         option_code: 42, placeholder: '192.168.1.1' },
  { label: 'Domain Name',  option_name: 'domain-name',         option_code: 15, placeholder: 'school.local' },
  { label: 'TFTP Server',  option_name: 'tftp-server-name',    option_code: 66, placeholder: '192.168.1.10' },
  { label: 'Boot File',    option_name: 'boot-file-name',      option_code: 67, placeholder: 'pxelinux.0' },
];

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
const TABS = ['Subnets', 'Reservations', 'Active Leases', 'Options'];

export default function DhcpManagement() {
  const [tab, setTab] = useState('Subnets');
  const { can } = useAuth();
  const qc = useQueryClient();

  const { data: subnets = [] } = useQuery({
    queryKey: ['dhcp-subnets'],
    queryFn:  () => api.get('/dhcp/subnets'),
  });

  const syncKea = useMutation({
    mutationFn: () => api.post('/dhcp/sync-kea'),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['dhcp-subnets'] }),
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="DHCP Management" actions={<>
        <button onClick={() => syncKea.mutate()} disabled={syncKea.isPending} className="btn-secondary">{syncKea.isPending ? 'Syncing…' : 'Sync to Kea'}</button>
        {can('dhcp.edit') && <Link to="/admin/windows-import" className="btn-secondary">Import from Windows</Link>}
      </>}>Hands out network addresses to devices.</PageHeader>

      <DhcpServers inUse={subnets.some(s => s.is_active)} />

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'Subnets'       && <SubnetsTab />}
      {tab === 'Reservations'  && <ReservationsTab subnets={subnets} />}
      {tab === 'Active Leases' && <LeasesTab />}
      {tab === 'Options'       && <OptionsTab subnets={subnets} path="/dhcp" common={COMMON_OPTIONS} />}
    </div>
  );
}
