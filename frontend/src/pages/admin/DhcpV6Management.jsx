import { useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiChevronDown, mdiRouterNetwork } from '@mdi/js';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import Modal from '../../components/Modal';
import PageActions from '../../components/page/PageActions';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Tabs from '../../components/page/Tabs';
import { Duration, InUse, OptionsTab, SubnetStatus, TimeLeft, askDelete } from './dhcp/parts';

// ---------------------------------------------------------------------------
// Router setup checklist — collapsible, remembers dismissed state
// ---------------------------------------------------------------------------
const STEPS = [
  {
    title: 'Enable IPv6 on your router/LAN',
    detail: `In your router's IPv6 settings, choose "DHCPv6" or "Stateful DHCPv6" mode for the LAN (not SLAAC-only). The router handles routing and RA; ClassGuard handles address assignment and DNS.`,
  },
  {
    title: 'Set the Managed flag (M-flag) in Router Advertisements',
    detail: 'This is the critical step. The M-flag tells IPv6 clients "use DHCPv6 to get your address" instead of self-assigning via SLAAC. Without it, devices will pick their own addresses and ignore ClassGuard\'s DHCPv6 server entirely. In UniFi: IPv6 → LAN → RA → Mode: Managed.',
  },
  {
    title: 'Point the DHCPv6 DNS server to ClassGuard\'s IPv6 address',
    detail: 'In each subnet you create below, set DNS Servers to ClassGuard\'s own IPv6 address (the address this server is reachable on over IPv6). This is what routes clients\' DNS queries through ClassGuard\'s filter. Without this, clients will use a different DNS server and bypass filtering for IPv6 traffic.',
  },
  {
    title: 'Verify with a client device',
    detail: 'After saving a subnet and syncing to Kea, connect a device and check its IPv6 configuration. It should show a DHCPv6-assigned address (not a privacy/SLAAC address) and ClassGuard\'s IPv6 address as its DNS server. The Active Leases tab will show the device\'s lease once it connects.',
  },
];

function RouterSetupNotice() {
  const storageKey = 'dhcpv6-setup-notice-dismissed';
  return (
    <details open={localStorage.getItem(storageKey) !== '1'} className="group mb-5 bg-amber-50 border border-amber-200 rounded-xl text-amber-900"
      onToggle={e => (e.currentTarget.open ? localStorage.removeItem(storageKey) : localStorage.setItem(storageKey, '1'))}>
      <summary className="flex items-center gap-2 px-4 py-3 text-sm font-semibold cursor-pointer list-none">
        <Icon path={mdiRouterNetwork} size={0.8} />Router Setup Required
        <Icon path={mdiChevronDown} size={0.8} className="ml-auto transition-transform group-open:rotate-180" />
      </summary>
      <div className="px-4 pb-4 text-sm">
        <p className="mb-3">
          ClassGuard handles address assignment and DNS — your router stays in charge of routing.
          Complete these steps before DHCPv6 will work on client devices.
        </p>
        <ol className="list-decimal pl-5 space-y-2">
          {STEPS.map(s => <li key={s.title}><b className="font-medium">{s.title}.</b> {s.detail}</li>)}
        </ol>
      </div>
    </details>
  );
}

// ---------------------------------------------------------------------------
// Subnets tab
// ---------------------------------------------------------------------------
const EMPTY_SUBNET = {
  kea_subnet_id: '', subnet: '', label: '', pool_start: '', pool_end: '',
  dns_servers: '', domain_name: '', preferred_lifetime_seconds: 43200, valid_lifetime_seconds: 86400,
};

function SubnetsTab() {
  const qc = useQueryClient();
  const [modal, setModal]   = useState(null);
  const [form, setForm]     = useState(EMPTY_SUBNET);
  const [keaError, setErr]  = useState(null);

  const { data: subnets = [], isLoading } = useQuery({
    queryKey: ['dhcpv6-subnets'],
    queryFn:  () => api.get('/dhcpv6/subnets'),
    refetchInterval: 30_000,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['dhcpv6-subnets'] });

  const save = useMutation({
    mutationFn: () => {
      const payload = {
        ...form,
        kea_subnet_id: parseInt(form.kea_subnet_id, 10),
        preferred_lifetime_seconds: parseInt(form.preferred_lifetime_seconds, 10),
        valid_lifetime_seconds:     parseInt(form.valid_lifetime_seconds, 10),
        dns_servers: form.dns_servers ? form.dns_servers.split(',').map(s => s.trim()).filter(Boolean) : null,
      };
      return modal === 'add'
        ? api.post('/dhcpv6/subnets', payload)
        : api.put(`/dhcpv6/subnets/${modal.id}`, payload);
    },
    onSuccess: () => { invalidate(); setModal(null); setErr(null); },
    onError:   err => setErr(err.message),
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/dhcpv6/subnets/${id}`),
    onSuccess:  invalidate,
  });

  function openEdit(row) {
    setForm({
      kea_subnet_id: row.kea_subnet_id,
      subnet:        row.subnet,
      label:         row.label ?? '',
      pool_start:    row.pool_start,
      pool_end:      row.pool_end,
      dns_servers:   Array.isArray(row.dns_servers) ? row.dns_servers.join(', ') : (row.dns_servers ?? ''),
      domain_name:   row.domain_name ?? '',
      preferred_lifetime_seconds: row.preferred_lifetime_seconds,
      valid_lifetime_seconds:     row.valid_lifetime_seconds,
    });
    setModal(row);
  }

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <PageActions>
        <button className="btn-primary" onClick={() => { setForm(EMPTY_SUBNET); setModal('add'); }}>Add Subnet</button>
      </PageActions>

      <div className="table-card">
        <table>
          <thead>
            <tr>
              {['Name','Addresses Handed Out','DNS Servers','Preferred / Valid Lifetime','In Use','Status',''].map(h => (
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
                <td className="font-mono text-xs">{s.pool_start} – {s.pool_end}</td>
                <td>{Array.isArray(s.dns_servers) ? s.dns_servers.join(', ') : (s.dns_servers || '—')}</td>
                <td><Duration seconds={s.preferred_lifetime_seconds} /> / <Duration seconds={s.valid_lifetime_seconds} /></td>
                <td><InUse stats={s.kea_stats} /></td>
                <td><SubnetStatus off={s.is_active === false} stats={s.kea_stats} /></td>
                <td className="text-right">
                  <RowMenu label={s.label || s.subnet} items={[
                    { label: 'Edit', onClick: () => openEdit(s) },
                    { label: 'Delete', danger: true, onClick: async () => { if (await askDelete(s)) del.mutate(s.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!subnets.length && (
              <tr><td colSpan={7} className="text-center text-slate-500">No subnets configured</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title={modal === 'add' ? 'Add IPv6 Subnet' : 'Edit IPv6 Subnet'} onClose={() => setModal(null)}>
          <div className="grid grid-cols-2 gap-3">
            {[
              ['Kea Subnet ID',        'kea_subnet_id',              'number'],
              ['Subnet CIDR',          'subnet',                     'text'],
              ['Label',                'label',                      'text'],
              ['Pool Start',           'pool_start',                 'text'],
              ['Pool End',             'pool_end',                   'text'],
              ['DNS Servers (IPv6)',   'dns_servers',                'text'],
              ['Domain Name',          'domain_name',                'text'],
              ['Preferred Lifetime (s)','preferred_lifetime_seconds','number'],
              ['Valid Lifetime (s)',   'valid_lifetime_seconds',     'number'],
            ].map(([label, key, type]) => (
              <label key={key} className="col-span-1 flex flex-col gap-1 text-xs font-medium text-slate-600">
                {label}
                <input type={type} value={form[key] ?? ''}
                  onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
                  className="input" />
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-400 mt-2">DNS Servers: comma-separated IPv6 addresses (e.g. 2001:db8::1)</p>
          {keaError && <p className="text-red-500 text-xs mt-2">{keaError}</p>}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Reservations tab — DUID-based (not MAC)
// ---------------------------------------------------------------------------
const EMPTY_RES = { subnet_id: '', duid: '', ip_address: '', hostname: '' };

function ReservationsTab({ subnets }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [modal, setModal]   = useState(false);
  const [form, setForm]     = useState(EMPTY_RES);

  const { data: reservations = [], isLoading } = useQuery({
    queryKey: ['dhcpv6-reservations'],
    queryFn:  async () => {
      const rows = await Promise.all(
        subnets.map(s => api.get(`/dhcpv6/subnets/${s.id}/reservations`)
          .then(r => r.map(res => ({ ...res, subnet_cidr: s.subnet, subnet_label: s.label })))
          .catch(() => []))
      );
      return rows.flat();
    },
    enabled: subnets.length > 0,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ['dhcpv6-reservations'] });

  const add = useMutation({
    mutationFn: () => api.post('/dhcpv6/reservations', form),
    onSuccess:  () => { invalidate(); setModal(false); setForm(EMPTY_RES); },
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/dhcpv6/reservations/${id}`),
    onSuccess:  invalidate,
  });

  const filtered = search
    ? reservations.filter(r =>
        r.duid?.includes(search) ||
        r.ip_address?.includes(search) ||
        r.hostname?.toLowerCase().includes(search.toLowerCase()))
    : reservations;

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <PageActions><button className="btn-primary" onClick={() => setModal(true)}>Add Reservation</button></PageActions>
      <div className="flex items-center gap-2 mb-4">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} className="input bg-white"
          placeholder="Search DUID, IP, hostname…" aria-label="Search DUID, IP, hostname…" />
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 mb-3">
        <p className="text-xs text-amber-800">
          <strong>DHCPv6 reservations use DUIDs, not MAC addresses.</strong> Find a device's DUID in the Active Leases tab once it has received an address, or from the device itself (<code>ip -6 addr</code> / system DHCPv6 client logs). Format example: <code className="font-mono">00:03:00:01:aa:bb:cc:dd:ee:ff</code>
        </p>
      </div>

      <div className="table-card">
        <table>
          <thead>
            <tr>
              {['DUID','IP Address','Hostname','Subnet','Student',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map(r => (
              <tr key={r.id}>
                <td className="font-mono text-xs text-slate-700">{r.duid}</td>
                <td className="font-mono text-slate-700">{r.ip_address}</td>
                <td>{r.hostname || '—'}</td>
                <td>{r.subnet_label || r.subnet_cidr}</td>
                <td>{r.student_name || '—'}</td>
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
        <Modal title="Add DHCPv6 Reservation" onClose={() => setModal(false)}>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Subnet
              <select value={form.subnet_id} onChange={e => setForm(f => ({ ...f, subnet_id: e.target.value }))}
                className="input bg-white">
                <option value="">Select subnet…</option>
                {subnets.map(s => (
                  <option key={s.id} value={s.id}>{s.label || s.subnet}</option>
                ))}
              </select>
            </label>
            {[
              ['DUID (e.g. 00:03:00:01:aa:bb:cc:dd:ee:ff)', 'duid'],
              ['IPv6 Address', 'ip_address'],
              ['Hostname (optional)', 'hostname'],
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
    queryKey: ['dhcpv6-leases'],
    queryFn:  () => api.get('/dhcpv6/leases'),
    refetchInterval: 30_000,
  });

  const expire = useMutation({
    mutationFn: ip => api.delete(`/dhcpv6/leases/${ip}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['dhcpv6-leases'] }),
  });

  if (isLoading) return <p className="text-slate-400 text-sm py-8 text-center">Loading…</p>;

  return (
    <>
      <div className="flex items-center justify-between mb-3">
        <span className="text-sm text-slate-500">
          {leases.length} active lease{leases.length !== 1 ? 's' : ''} ·
          auto-refreshes every 30s
          {dataUpdatedAt ? ` · updated ${new Date(dataUpdatedAt).toLocaleTimeString()}` : ''}
        </span>
      </div>

      <div className="table-card">
        <table>
          <thead>
            <tr>
              {['IPv6 Address','DUID','Type','Hostname','Expires',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {leases.map(l => (
              <tr key={l['ip-address']}>
                <td className="font-mono text-slate-800">{l['ip-address']}</td>
                <td className="font-mono text-xs">{l.duid || '—'}</td>
                <td className="text-slate-500">
                  {l.type === 0 ? 'IA_NA' : l.type === 2 ? 'IA_PD' : l.type ?? '—'}
                </td>
                <td>{l.hostname || '—'}</td>
                <td><TimeLeft until={l.expire} /></td>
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
const COMMON_OPTIONS_V6 = [
  { label: 'DNS Servers',    option_name: 'dns-servers',    option_code: 23, placeholder: '2001:db8::1' },
  { label: 'Domain Search',  option_name: 'domain-search',  option_code: 24, placeholder: 'school.local' },
  { label: 'NTP Servers',    option_name: 'sntp-servers',   option_code: 31, placeholder: '2001:db8::1' },
];

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
const TABS = ['Subnets', 'Reservations', 'Active Leases', 'Options'];

export default function DhcpV6Management() {
  const [tab, setTab] = useState('Subnets');
  const qc = useQueryClient();

  const { data: subnets = [] } = useQuery({
    queryKey: ['dhcpv6-subnets'],
    queryFn:  () => api.get('/dhcpv6/subnets'),
  });

  const syncKea = useMutation({
    mutationFn: () => api.post('/dhcpv6/sync-kea'),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['dhcpv6-subnets'] }),
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="DHCPv6 Management" actions={
        <button onClick={() => syncKea.mutate()} disabled={syncKea.isPending} className="btn-secondary">{syncKea.isPending ? 'Syncing…' : 'Sync to Kea'}</button>
      }>Hands out IPv6 addresses to devices.</PageHeader>

      <RouterSetupNotice />

      <Tabs tabs={TABS} value={tab} onChange={setTab} />

      {tab === 'Subnets'      && <SubnetsTab />}
      {tab === 'Reservations' && <ReservationsTab subnets={subnets} />}
      {tab === 'Active Leases'&& <LeasesTab />}
      {tab === 'Options'      && <OptionsTab subnets={subnets} path="/dhcpv6" common={COMMON_OPTIONS_V6} />}
    </div>
  );
}
