import { useCallback, useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiChevronDown, mdiChevronRight, mdiMagnify } from '@mdi/js';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import Modal from '../../components/Modal';
import InstructionsLink from '../../components/InstructionsLink';
import Choice from '../../components/page/Choice';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import SideMenu from '../../components/page/SideMenu';
import Status from '../../components/page/Status';

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------
function Badge({ label, color = 'slate' }) {
  const colors = {
    slate:  'bg-slate-100 text-slate-600',
    blue:   'bg-blue-100 text-blue-700',
    green:  'bg-green-100 text-green-700',
    red:    'bg-red-100 text-red-700',
    yellow: 'bg-yellow-100 text-yellow-700',
    purple: 'bg-purple-100 text-purple-700',
    orange: 'bg-orange-100 text-orange-700',
    amber:  'bg-amber-100 text-amber-700',
    cyan:   'bg-cyan-100 text-cyan-700',
  };
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-medium ${colors[color] ?? colors.slate}`}>
      {label}
    </span>
  );
}

function Field({ label, children, hint }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="ml-1 font-normal text-slate-400">({hint})</span>}</span>
      {children}
    </label>
  );
}

const INPUT  = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';
const SELECT = INPUT + ' bg-white';

function hostsInCidr(cidr, version = 4) {
  if (!cidr || version === 6) return null;
  try {
    const prefix = parseInt(cidr.split('/')[1], 10);
    if (prefix >= 31) return Math.pow(2, 32 - prefix);
    return Math.pow(2, 32 - prefix) - 2;
  } catch { return 0; }
}

function prefixToMask(cidr) {
  if (!cidr) return '';
  const n = parseInt(cidr.split('/')[1], 10);
  if (isNaN(n) || n < 0 || n > 32) return '';
  const mask = n === 0 ? 0 : (~0 << (32 - n)) >>> 0;
  return [(mask >>> 24) & 0xff, (mask >>> 16) & 0xff, (mask >>> 8) & 0xff, mask & 0xff].join('.');
}

function UtilBar({ used, total, compact = false, threshold = 90 }) {
  if (!total) return <span className="text-xs text-slate-400">{used || 0}</span>;
  const pct      = Math.min(100, Math.round((used / total) * 100));
  const overAlert = pct >= threshold;
  const barColor = overAlert ? 'bg-red-500' : pct >= threshold - 20 ? 'bg-amber-500' : 'bg-primary-500';
  if (compact) {
    return (
      <div className="flex items-center gap-2 min-w-[100px]" title={overAlert ? `Over ${threshold}% alert threshold` : undefined}>
        <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
          <div className={`h-full ${barColor} rounded-full`} style={{ width: `${pct}%` }} />
        </div>
        <span className="text-xs text-slate-500 tabular-nums">{used}/{total}</span>
        {overAlert && <span className="text-amber-700" title={`Over ${threshold}% alert threshold`}><Icon path={mdiAlertOutline} size={0.65} /></span>}
      </div>
    );
  }
  return (
    <div>
      <div className="flex justify-between text-xs text-slate-500 mb-1">
        <span>{used} used / {total} hosts</span>
        <span className={overAlert ? 'text-red-600 font-semibold' : ''}>{pct}%{overAlert ? `, over ${threshold}% threshold` : ''}</span>
      </div>
      <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full ${barColor} rounded-full transition-all`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const capital = s => (s ? s[0].toUpperCase() + s.slice(1) : '—');

function AddressStatus({ status = 'used' }) {
  const [kind, label] = {
    used: ['good', 'Used'], reserved: ['info', 'Reserved'], offline: ['warn', 'Offline'], dhcp: ['info', 'DHCP'], free: ['off', 'Free'],
  }[status] || ['off', capital(status)];
  return <Status kind={kind}>{label}</Status>;
}

// address_status — distinct from the presence/inventory `status` above:
// where the address's assignment comes from (admin-documented, a fixed
// DHCP reservation, or a currently-active dynamic lease).
const ADDRESS_STATUS_LABEL = { static: 'Static', reserved: 'Reserved', leased: 'Leased' };

function leaseRelativeTime(expiresAt) {
  if (!expiresAt) return null;
  const ms = new Date(expiresAt) - Date.now();
  if (ms <= 0) return 'expired';
  const m = Math.floor(ms / 60_000);
  if (m < 60) return `${m}m left`;
  return `${Math.floor(m / 60)}h ${m % 60}m left`;
}

// ---------------------------------------------------------------------------
// Tag chip input
// ---------------------------------------------------------------------------
function TagInput({ value = [], onChange }) {
  const [draft, setDraft] = useState('');
  function commit() {
    const t = draft.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setDraft('');
  }
  function remove(tag) { onChange(value.filter(t => t !== tag)); }
  return (
    <div className="border border-slate-300 rounded-md px-2 py-1.5 flex flex-wrap gap-1.5 focus-within:ring-1 focus-within:ring-primary-500 min-h-[36px]">
      {value.map(t => (
        <span key={t} className="inline-flex items-center gap-1 bg-primary-100 text-primary-800 text-xs px-2 py-0.5 rounded-full">
          {t}
          <button type="button" onClick={() => remove(t)} className="text-primary-500 hover:text-primary-900 leading-none">×</button>
        </span>
      ))}
      <input
        className="flex-1 min-w-[100px] text-sm outline-none bg-transparent"
        placeholder="Type tag + Enter"
        value={draft}
        onChange={e => setDraft(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); commit(); } }}
        onBlur={commit}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// CIDR Calculator tab
// ---------------------------------------------------------------------------
function cidrInfo(cidr) {
  try {
    const [ipStr, prefixStr] = cidr.split('/');
    const prefix = parseInt(prefixStr, 10);
    if (isNaN(prefix) || prefix < 0 || prefix > 32) return null;
    const parts = ipStr.split('.').map(Number);
    if (parts.length !== 4 || parts.some(p => isNaN(p) || p < 0 || p > 255)) return null;
    const ipInt   = (parts[0] << 24 | parts[1] << 16 | parts[2] << 8 | parts[3]) >>> 0;
    const mask    = prefix === 0 ? 0 : (0xFFFFFFFF << (32 - prefix)) >>> 0;
    const netInt  = (ipInt & mask) >>> 0;
    const bcInt   = (netInt | (~mask >>> 0)) >>> 0;
    const first   = prefix < 31 ? netInt + 1 : netInt;
    const last    = prefix < 31 ? bcInt  - 1 : bcInt;
    const hosts   = prefix >= 31 ? Math.pow(2, 32 - prefix) : Math.pow(2, 32 - prefix) - 2;
    const int2ip  = n => [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255].join('.');
    const int2mask= n => int2ip(n);
    const wildcard= int2ip(~mask>>>0);
    return { network: int2ip(netInt), broadcast: int2ip(bcInt), first: int2ip(first),
             last: int2ip(last), mask: int2mask(mask), wildcard, hosts, prefix };
  } catch { return null; }
}

function CidrCalculator() {
  const [cidr, setCidr] = useState('');
  const info = cidr.includes('/') ? cidrInfo(cidr) : null;

  const splitOptions = info ? Array.from({ length: Math.min(10, 30 - info.prefix) }, (_, i) => {
    const p = info.prefix + i + 1;
    const count = Math.pow(2, p - info.prefix);
    const h = p >= 31 ? Math.pow(2, 32-p) : Math.pow(2, 32-p) - 2;
    return { prefix: p, count, hosts: h };
  }) : [];

  return (
    <div className="max-w-3xl flex flex-col gap-5">
      <SectionHeader title="Calculator">Works out what a network holds and how it can be split.</SectionHeader>
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">Enter CIDR Block</label>
        <input className={`${INPUT} font-mono text-base`} value={cidr} onChange={e => setCidr(e.target.value)}
          placeholder="10.10.0.0/24" />
      </div>

      {info && (
        <>
          <div className="grid grid-cols-2 gap-3">
            {[
              ['Network Address', info.network],
              ['Broadcast Address', info.broadcast],
              ['First Usable Host', info.first],
              ['Last Usable Host', info.last],
              ['Subnet Mask', info.mask],
              ['Wildcard Mask', info.wildcard],
              ['Usable Hosts', info.hosts.toLocaleString()],
              ['Prefix Length', `/${info.prefix}`],
            ].map(([label, val]) => (
              <div key={label} className="bg-slate-50 border border-slate-200 rounded-lg p-3">
                <div className="text-xs text-slate-500 mb-0.5">{label}</div>
                <div className="font-mono font-semibold text-slate-800">{val}</div>
              </div>
            ))}
          </div>

          {splitOptions.length > 0 && (
            <div>
              <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Split Options</h3>
              <div className="table-card table-stack">
                <table>
                  <thead>
                    <tr>{['Prefix','Subnets','Hosts/subnet','Total Hosts'].map(h =>
                      <th key={h}>{h}</th>)}</tr>
                  </thead>
                  <tbody>
                    {splitOptions.map(o => (
                      <tr key={o.prefix}>
                        <td className="font-mono font-semibold text-primary-700">/{o.prefix}</td>
                        <td data-label="Subnets" className="text-slate-700">{o.count.toLocaleString()}</td>
                        <td data-label="Hosts/subnet" className="text-slate-700">{o.hosts.toLocaleString()}</td>
                        <td data-label="Total Hosts" className="text-slate-500">{(o.count * o.hosts).toLocaleString()}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
      {cidr && !info && <p className="text-sm text-red-500">Enter a valid CIDR (e.g. 192.168.1.0/24)</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Locations tab
// ---------------------------------------------------------------------------
function LocationsTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState({ name: '', address: '', description: '' });
  const { data: locations = [] } = useQuery({ queryKey: ['ipam-locations'], queryFn: () => api.get('/ipam/locations') });
  const save = useMutation({
    mutationFn: () => modal === 'add'
      ? api.post('/ipam/locations', form)
      : api.put(`/ipam/locations/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ipam-locations'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/locations/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ipam-locations'] }),
  });
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));
  return (
    <>
      <SectionHeader title="Locations" actions={<button className="btn-primary" onClick={() => { setForm({ name:'',address:'',description:'' }); setModal('add'); }}>Add Location</button>}>Buildings and rooms that subnets belong to.</SectionHeader>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Name','Address','Description',''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {locations.map(l => (
              <tr key={l.id}>
                <td className="font-semibold text-slate-800">{l.name}</td>
                <td data-label="Address">{l.address || '—'}</td>
                <td data-label="Description" className="text-slate-500">{l.description || '—'}</td>
                <td className="text-right">
                  <RowMenu label={l.name} items={[
                    { label: 'Edit', onClick: () => { setForm(l); setModal(l); } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${l.name}?` })) del.mutate(l.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!locations.length && <tr><td colSpan={4} className="text-center text-slate-500">No locations yet</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add Location' : 'Edit Location'} onClose={() => setModal(null)}>
          <div className="flex flex-col gap-3">
            <Field label="Name"><input className={INPUT} value={form.name || ''} onChange={e => setF('name', e.target.value)} /></Field>
            <Field label="Address"><input className={INPUT} value={form.address || ''} onChange={e => setF('address', e.target.value)} placeholder="123 Main St"/></Field>
            <Field label="Description"><input className={INPUT} value={form.description || ''} onChange={e => setF('description', e.target.value)} /></Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">{save.isPending ? 'Saving…' : 'Save'}</button>
          </div>
        </Modal>
      )}
    </>
  );
}

const DEVICE_TYPES = ['server','workstation','laptop','printer','ap','switch','router','camera','voip','student','staff','tv','other'];
const EMPTY_IP = { ip: '', hostname: '', mac_address: '', owner: '', device_type: 'other', status: 'used', description: '', notes: '', is_gateway: false, tags: [], nat_public_ip: '' };

// ---------------------------------------------------------------------------
// IP form (shared between add + edit)
// ---------------------------------------------------------------------------
function IpForm({ form, setForm, isNew, subnetId, subnetIsPublic, error }) {
  const f = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const { data: publicIps = [] } = useQuery({
    queryKey: ['ipam-public-ips'],
    queryFn:  () => api.get('/ipam/public-ips'),
    enabled:  !isNew && !subnetIsPublic,
  });

  const getNextFree = useCallback(async () => {
    try {
      const r = await api.get(`/ipam/ipam-subnets/${subnetId}/next-free`);
      if (r.ip) f('ip', r.ip);
    } catch {}
  }, [subnetId]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2 items-end">
        <div className="flex-1">
          <Field label="IP Address">
            <input
              className={INPUT}
              value={form.ip}
              onChange={e => f('ip', e.target.value)}
              placeholder="192.168.1.100"
              disabled={!isNew}
            />
          </Field>
        </div>
        {isNew && (
          <button
            type="button"
            onClick={getNextFree}
            className="btn-secondary text-xs h-[34px] whitespace-nowrap flex-shrink-0"
          >
            Next Free
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Hostname">
          <input className={INPUT} value={form.hostname} onChange={e => f('hostname', e.target.value)} placeholder="server01.school.edu"/>
        </Field>
        <Field label="MAC Address">
          <input className={INPUT} value={form.mac_address} onChange={e => f('mac_address', e.target.value)} placeholder="AA:BB:CC:DD:EE:FF"/>
        </Field>
        <Field label="Owner">
          <input className={INPUT} value={form.owner} onChange={e => f('owner', e.target.value)} placeholder="IT Department"/>
        </Field>
        <Field label="Device Type">
          <select className={SELECT} value={form.device_type} onChange={e => f('device_type', e.target.value)}>
            {DEVICE_TYPES.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        </Field>
        <Field label="Status">
          <select className={SELECT} value={form.status} onChange={e => f('status', e.target.value)}>
            <option value="used">Used: In Service</option>
            <option value="reserved">Reserved: Held for Future Use</option>
            <option value="offline">Offline: Device Down</option>
            <option value="free">Free: Available</option>
          </select>
        </Field>
        <div className="flex items-end pb-1">
          <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
            <input type="checkbox" checked={form.is_gateway} onChange={e => f('is_gateway', e.target.checked)} className="rounded"/>
            Mark as Gateway
          </label>
        </div>
      </div>

      <Field label="Description">
        <input className={INPUT} value={form.description} onChange={e => f('description', e.target.value)} placeholder="Main file server"/>
      </Field>
      <Field label="Notes">
        <textarea className={INPUT + ' resize-none'} rows={2} value={form.notes} onChange={e => f('notes', e.target.value)}/>
      </Field>
      <Field label="Tags">
        <TagInput value={form.tags || []} onChange={v => f('tags', v)} />
      </Field>

      {!isNew && !subnetIsPublic && (
        <div className="border-t border-slate-200 pt-3 mt-1">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">NAT Mapping</div>
          {publicIps.length === 0 ? (
            <p className="text-xs text-slate-400">
              No public IP addresses yet. Turn on "Public IP Space" in a subnet's settings first.
            </p>
          ) : (
            <Field label="Paired Public IP" hint="auto-creates a static NAT rule in the NAT tab">
              <select
                className={SELECT}
                value={form.nat_public_ip || ''}
                onChange={e => f('nat_public_ip', e.target.value)}
              >
                <option value="">None</option>
                {publicIps.map(ip => (
                  <option key={ip.id} value={ip.ip}>
                    {ip.ip}{ip.hostname ? `: ${ip.hostname}` : ''}{ip.subnet_name ? ` (${ip.subnet_name})` : ''}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {form.nat_public_ip && (
            <p className="text-xs text-slate-400 mt-1">
              A static NAT rule for <span className="font-mono">{form.ip} → {form.nat_public_ip}</span> will be saved automatically.
            </p>
          )}
        </div>
      )}

      {error && (
        <p className="text-red-500 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">
          {error.message || 'Error saving IP'}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Subnet IP view — drill-down into a subnet's addresses
// ---------------------------------------------------------------------------
function SubnetIpView({ subnet: subnetProp, onBack }) {
  const qc = useQueryClient();
  const [subnet, setSubnet]             = useState(subnetProp);
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch]             = useState('');
  const [page, setPage]                 = useState(1);
  const [modal, setModal]               = useState(null); // null | 'add' | {ip record}
  const [form, setForm]                 = useState(EMPTY_IP);
  const [subnetEditOpen, setSubnetEditOpen] = useState(false);
  const [subnetForm, setSubnetForm]     = useState({});
  const setSF = (k, v) => setSubnetForm(p => ({ ...p, [k]: v }));

  // These are already cached by SubnetsTab — zero extra network requests
  const { data: sections  = [] } = useQuery({ queryKey: ['ipam-sections'],  queryFn: () => api.get('/ipam/sections') });
  const { data: vrfs      = [] } = useQuery({ queryKey: ['vrfs'],           queryFn: () => api.get('/ipam/vrfs') });
  const { data: vlans     = [] } = useQuery({ queryKey: ['vlans'],          queryFn: () => api.get('/ipam/vlans') });
  const { data: locations = [] } = useQuery({ queryKey: ['ipam-locations'], queryFn: () => api.get('/ipam/locations') });

  const saveSubnet = useMutation({
    mutationFn: () => api.put(`/ipam/ipam-subnets/${subnet.id}`, subnetForm),
    onSuccess: async () => {
      qc.invalidateQueries({ queryKey: ['ipam-subnets'] });
      // Refresh local subnet data so the header updates immediately
      const fresh = await api.get(`/ipam/ipam-subnets/${subnet.id}`);
      setSubnet(fresh);
      setSubnetEditOpen(false);
    },
  });

  function openSubnetEdit() {
    setSubnetForm({
      ...subnet,
      tags:        subnet.tags        || [],
      parent_id:   subnet.parent_id   ?? null,
      location_id: subnet.location_id ?? null,
    });
    setSubnetEditOpen(true);
  }

  // Reset to page 1 whenever the filter or search changes
  useEffect(() => { setPage(1); }, [statusFilter, search]);

  const { data = { addresses: [], utilization: {}, pagination: {} }, isLoading } = useQuery({
    queryKey: ['ipam-addresses', subnet.id, statusFilter, search, page],
    queryFn: () => {
      const p = new URLSearchParams({ page, page_size: 50 });
      if (statusFilter) p.set('status', statusFilter);
      if (search)       p.set('search', search);
      return api.get(`/ipam/ipam-subnets/${subnet.id}/addresses?${p}`);
    },
    refetchInterval: 30_000,
    keepPreviousData: true,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ['ipam-addresses', subnet.id] });
    qc.invalidateQueries({ queryKey: ['ipam-subnets'] });
  };

  const addIp = useMutation({
    mutationFn: () => api.post(`/ipam/ipam-subnets/${subnet.id}/addresses`, {
      ...form,
      mac_address: form.mac_address || null,
    }),
    onSuccess: () => { invalidate(); setModal(null); },
  });

  const editIp = useMutation({
    mutationFn: () => api.put(`/ipam/ipam-subnets/${subnet.id}/addresses/${modal.id}`, {
      hostname:      form.hostname    || null,
      mac_address:   form.mac_address || null,
      owner:         form.owner       || null,
      device_type:   form.device_type || null,
      status:        form.status,
      description:   form.description || null,
      notes:         form.notes       || null,
      is_gateway:    form.is_gateway,
      tags:          form.tags        || [],
      nat_public_ip: form.nat_public_ip || null,
    }),
    onSuccess: () => { invalidate(); setModal(null); },
  });

  const delIp = useMutation({
    mutationFn: id => api.delete(`/ipam/ipam-subnets/${subnet.id}/addresses/${id}`),
    onSuccess: invalidate,
  });

  const scanNow = useMutation({
    mutationFn: () => api.post(`/ipam/ipam-subnets/${subnet.id}/scan`),
    onSuccess: (r) => { invalidate(); tell('Scan finished', r.skipped || `Scanned ${r.scanned} address(es), ${r.alive} responded.`); },
    onError: (e) => tell('Scan failed', e.message),
  });

  const reserveDhcp = useMutation({
    mutationFn: addr => api.post(`/ipam/ipam-subnets/${subnet.id}/addresses/${addr.id}/reserve-dhcp`, {}),
    onSuccess: invalidate,
    onError: (e) => tell('Reserve failed', e.message),
  });

  const unreserveDhcp = useMutation({
    mutationFn: addr => api.delete(`/ipam/ipam-subnets/${subnet.id}/addresses/${addr.id}/reserve-dhcp`),
    onSuccess: invalidate,
    onError: (e) => tell('Remove reservation failed', e.message),
  });

  const dhcpLinked = subnet.dhcp_enabled && subnet.dhcp_subnet_id;

  const util    = data.utilization || {};
  const pag     = data.pagination  || {};
  const total   = hostsInCidr(subnet.subnet, subnet.ip_version);

  const openAdd  = (prefillIp) => { setForm({ ...EMPTY_IP, ip: prefillIp || '' }); setModal('add'); };
  const openEdit = row => { setForm({ ...row, mac_address: row.mac_address || '', hostname: row.hostname || '', owner: row.owner || '', description: row.description || '', notes: row.notes || '', nat_public_ip: row.nat_public_ip ? String(row.nat_public_ip).split('/')[0] : '' }); setModal(row); };

  return (
    <div className="space-y-5">
      {/* Breadcrumb */}
      <div className="flex items-center gap-2 text-sm">
        <button onClick={onBack} className="text-primary-700 hover:underline font-medium">Subnets</button>
        <Icon path={mdiChevronRight} size={0.6} className="text-slate-400" />
        <span className="font-mono text-slate-700">{subnet.subnet}</span>
        {subnet.name && <span className="text-slate-500">{subnet.name}</span>}
      </div>

      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            <span className="font-mono">{subnet.subnet}</span>
            {subnet.ip_version !== 6 && (
              <span className="ml-2 max-md:inline-block font-mono font-normal text-base text-slate-400" title="Subnet mask">
                ({prefixToMask(subnet.subnet)})
              </span>
            )}
            {subnet.name && <span className="ml-2 max-md:inline-block font-normal text-lg text-slate-500">{subnet.name}</span>}
          </h2>
          <div className="flex flex-wrap gap-3 text-xs text-slate-500 mt-1">
            {subnet.section_name && <span>Section: <strong className="text-slate-700">{subnet.section_name}</strong></span>}
            {subnet.vrf_name     && <span>VRF: <strong className="text-slate-700">{subnet.vrf_name}</strong></span>}
            {subnet.vlan_name    && <span>VLAN <strong className="text-slate-700">{subnet.vlan_id}: {subnet.vlan_name}</strong></span>}
            {subnet.gateway      && <span>GW: <span className="font-mono text-slate-700">{subnet.gateway}</span></span>}
            {dhcpLinked && (
              <span className="bg-cyan-100 text-cyan-800 px-2 py-0.5 rounded-full font-medium">
                DHCP subnet linked, pool {subnet.dhcp_pool_start} – {subnet.dhcp_pool_end}
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={openSubnetEdit} className="btn-secondary text-sm">Edit Subnet</button>
          <button
            onClick={() => {
              const token = localStorage.getItem('cg_token');
              fetch(`/api/v1/ipam/export/addresses?subnet_id=${subnet.id}`, { headers: { Authorization: `Bearer ${token}` } })
                .then(r => r.blob()).then(blob => {
                  const a = document.createElement('a');
                  a.href = URL.createObjectURL(blob);
                  a.download = `addresses_${subnet.subnet.replace('/', '_')}.csv`;
                  a.click();
                });
            }}
            className="btn-secondary text-sm">
            Export CSV
          </button>
          <button onClick={() => scanNow.mutate()} disabled={scanNow.isPending} className="btn-secondary text-sm">
            {scanNow.isPending ? 'Scanning…' : 'Scan Now'}
          </button>
          <button onClick={() => openAdd()} className="btn-primary text-sm">Add IP</button>
        </div>
      </div>

      {/* Utilization bar */}
      {total && (
        <div className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <UtilBar used={util.used || 0} total={util.total || total} threshold={subnet.alert_threshold_pct || 90} />
          <div className="flex gap-5 mt-3 text-xs">
            {[
              { label: 'Used',     value: util.used     ?? 0,        color: 'text-green-700'  },
              { label: 'Reserved', value: util.reserved ?? 0,        color: 'text-blue-700'   },
              { label: 'Offline',  value: util.offline  ?? 0,        color: 'text-amber-700'  },
              { label: 'Free',     value: util.free     ?? 0,        color: 'text-emerald-600' },
              { label: 'Total',    value: util.total    ?? total,    color: 'text-slate-700'  },
            ].map(s => (
              <div key={s.label} className="text-center">
                <div className={`font-bold text-base ${s.color}`}>{s.value}</div>
                <div className="text-slate-400">{s.label}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {util.dhcp_conflicts > 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-800">
          <strong>{util.dhcp_conflicts} documented {util.dhcp_conflicts === 1 ? 'address is' : 'addresses are'} inside the DHCP pool without a reservation.</strong>{' '}
          DHCP could give {util.dhcp_conflicts === 1 ? 'it' : 'them'} to another device. Find the <strong>Could be given away</strong> label below, then click <strong>Reserve</strong>, or change the pool.
        </div>
      )}

      {/* Status filters + search */}
      <div className="flex gap-3 flex-wrap items-center">
        <Choice label="Status" value={statusFilter} onChange={setStatusFilter} options={[
          ['', `All ${util.total ?? total ?? 0}`],
          ['used',     `Used ${util.used     ?? 0}`],
          ['reserved', `Reserved ${util.reserved ?? 0}`],
          ['offline',  `Offline ${util.offline  ?? 0}`],
          ['free',     `Free ${util.free     ?? 0}`],
        ]}/>
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} className="input !w-auto flex-1 min-w-56"
          placeholder="Search IP, hostname, MAC, owner, tag…" aria-label="Search IP, hostname, MAC, owner, tag" />
      </div>

      {/* IP table */}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {['IP Address','Hostname','MAC','Owner','Device','Tags','Status','Assignment','Last Seen',''].map(h =>
                <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr><td colSpan={10} className="text-center text-slate-500">Loading…</td></tr>
            )}
            {!isLoading && data.addresses.map(addr => addr._synthetic ? (
              // Free / available IP — not yet documented
              <tr key={addr.ip} className="hover:bg-emerald-50/40">
                <td>
                  <span className="font-mono text-slate-400">{addr.ip}</span>
                </td>
                <td data-label="Hostname" className="text-slate-300">—</td>
                <td data-label="MAC" className="text-slate-300">—</td>
                <td data-label="Owner" className="text-slate-300">—</td>
                <td data-label="Device" className="text-slate-300">—</td>
                <td data-label="Tags" className="text-slate-300">—</td>
                <td data-label="Status">
                  <Status kind="off">Available</Status>
                </td>
                <td data-label="Assignment" className="text-slate-300">—</td>
                <td data-label="Last Seen" className="text-slate-300">—</td>
                <td className="text-right whitespace-nowrap">
                  <button onClick={() => openAdd(addr.ip)} className="font-medium text-primary-700 hover:underline">Add</button>
                </td>
              </tr>
            ) : (
              // Documented IP
              <tr key={addr.id}
                className={`hover:bg-slate-50 ${addr.is_gateway ? 'bg-blue-50/30' : ''}`}>
                <td>
                  <span className="font-mono text-slate-800">{addr.ip}</span>
                  {addr.is_gateway && <span className="ml-1 text-[10px] text-blue-600 font-semibold">GW</span>}
                </td>
                <td data-label="Hostname" className="text-slate-700">{addr.hostname || '—'}</td>
                <td data-label="MAC" className="font-mono text-xs text-slate-500">
                  {addr.mac_address || '—'}
                  {addr.mac_vendor && <div className="text-[10px] text-slate-400 font-sans">{addr.mac_vendor}</div>}
                </td>
                <td data-label="Owner" className="max-w-[140px] truncate">{addr.owner || '—'}</td>
                <td data-label="Device" className="text-slate-500 capitalize">{addr.device_type || '—'}</td>
                <td data-label="Tags">
                  <div className="flex flex-wrap gap-1 max-w-[140px]">
                    {(addr.tags || []).map(t => (
                      <span key={t} className="text-[10px] bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded-full">{t}</span>
                    ))}
                    {!addr.tags?.length && '—'}
                  </div>
                </td>
                <td data-label="Status">
                  <AddressStatus status={addr.status}/>
                </td>
                <td data-label="Assignment">
                  {ADDRESS_STATUS_LABEL[addr.address_status] || addr.address_status}
                  {addr.dhcp_conflict && (
                    <Status kind="warn">Could be given away</Status>
                  )}
                  {addr.address_status === 'leased' && (
                    <div className="text-[10px] text-slate-400 mt-0.5">{leaseRelativeTime(addr.lease_expires_at)}</div>
                  )}
                </td>
                <td data-label="Last Seen" className="text-slate-500 whitespace-nowrap">
                  <span
                    className={`inline-block w-1.5 h-1.5 rounded-full mr-1 ${
                      addr.ping_status === 'online' ? 'bg-green-500' : addr.ping_status === 'offline' ? 'bg-slate-300' : 'bg-slate-200'
                    }`}
                    title={addr.ping_status ? `Last presence scan: ${addr.ping_status}` : 'Not yet scanned'}
                  />
                  {addr.last_seen ? new Date(addr.last_seen).toLocaleDateString() : '—'}
                </td>
                <td className="text-right">
                  <RowMenu label={addr.ip} items={[
                    { label: 'Edit', onClick: () => openEdit(addr) },
                    dhcpLinked && addr.address_status === 'reserved' && { label: 'Unreserve', onClick: async () => {
                      if (await ask({ title: `Remove the DHCP reservation for ${addr.ip}?`, text: 'It will become a regular DHCP-assignable address again.', action: 'Unreserve', danger: false })) unreserveDhcp.mutate(addr);
                    } },
                    dhcpLinked && addr.address_status !== 'reserved' && { label: 'Reserve', onClick: () => {
                      if (!addr.mac_address) tell('Add a MAC address first', 'DHCP needs the MAC address of the device to reserve this IP for it.');
                      else reserveDhcp.mutate(addr);
                    } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${addr.ip}?` })) delIp.mutate(addr.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!isLoading && !data.addresses.length && (
              <tr><td colSpan={10} className="text-center text-slate-500">
                No addresses documented in this subnet yet. Click <strong>Add IP</strong> to start.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {pag.total_pages > 1 && (
        <div className="flex items-center justify-between text-xs text-slate-500 px-1">
          <span>
            Showing {((pag.page - 1) * pag.page_size + 1).toLocaleString()}–{Math.min(pag.page * pag.page_size, pag.total_rows).toLocaleString()} of {pag.total_rows.toLocaleString()}
            {pag.showing_free_ips && !statusFilter && ' (all IPs including available)'}
          </span>
          <div className="flex items-center gap-1">
            <button onClick={() => setPage(p => p - 1)} disabled={page <= 1}
              className="btn btn-secondary btn-sm disabled:opacity-40">← Prev</button>
            <span className="px-3 py-1 text-slate-500">Page {pag.page} of {pag.total_pages}</span>
            <button onClick={() => setPage(p => p + 1)} disabled={page >= pag.total_pages}
              className="btn btn-secondary btn-sm disabled:opacity-40">Next →</button>
          </div>
        </div>
      )}
      {pag.showing_free_ips === false && !search && (
        <p className="text-xs text-slate-400 text-center">
          This subnet is too large for automatic free-IP enumeration. Use the <strong>Free ({util.free ?? 0})</strong> count above as a reference.
        </p>
      )}

      {/* Add / Edit IP modal */}
      {modal !== null && (
        <Modal
          title={modal === 'add' ? 'Add IP Address' : `Edit ${modal.ip}`}
          onClose={() => setModal(null)}
          wide
        >
          <IpForm
            form={form}
            setForm={setForm}
            isNew={modal === 'add'}
            subnetId={subnet.id}
            subnetIsPublic={!!subnet.is_public}
            error={addIp.error || editIp.error}
          />
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button
              onClick={() => modal === 'add' ? addIp.mutate() : editIp.mutate()}
              disabled={addIp.isPending || editIp.isPending}
              className="btn-primary text-sm">
              {addIp.isPending || editIp.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}

      {/* Edit Subnet modal */}
      {subnetEditOpen && (
        <Modal title={`Edit Subnet ${subnet.subnet}`} onClose={() => setSubnetEditOpen(false)} wide>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subnet CIDR">
              <input className={INPUT} value={subnetForm.subnet || ''} disabled
                style={{ opacity: 0.6, cursor: 'not-allowed' }} />
            </Field>
            <Field label="IP Version">
              <select className={SELECT} value={subnetForm.ip_version || 4} onChange={e => setSF('ip_version', e.target.value)}>
                <option value={4}>IPv4</option>
                <option value={6}>IPv6</option>
              </select>
            </Field>
            <Field label="Name">
              <input className={INPUT} value={subnetForm.name || ''} onChange={e => setSF('name', e.target.value)} placeholder="Student VLAN" />
            </Field>
            <Field label="Gateway">
              <input className={INPUT} value={subnetForm.gateway || ''} onChange={e => setSF('gateway', e.target.value)} placeholder="10.10.0.1" />
            </Field>
            <Field label="Section">
              <select className={SELECT} value={subnetForm.section_id || ''} onChange={e => setSF('section_id', e.target.value || null)}>
                <option value="">None</option>
                {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="VRF">
              <select className={SELECT} value={subnetForm.vrf_id || ''} onChange={e => setSF('vrf_id', e.target.value || null)}>
                <option value="">None</option>
                {vrfs.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </Field>
            <Field label="VLAN">
              <select className={SELECT} value={subnetForm.vlan_id || ''} onChange={e => setSF('vlan_id', e.target.value || null)}>
                <option value="">None</option>
                {vlans.map(v => <option key={v.id} value={v.id}>{v.vlan_id}: {v.name}</option>)}
              </select>
            </Field>
            <Field label="Location">
              <select className={SELECT} value={subnetForm.location_id || ''} onChange={e => setSF('location_id', e.target.value || null)}>
                <option value="">None</option>
                {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Description">
              <input className={INPUT} value={subnetForm.description || ''} onChange={e => setSF('description', e.target.value)} />
            </Field>
            <Field label="Alert Threshold %" hint="Warn when utilization reaches this %">
              <input type="number" min="1" max="100" className={INPUT}
                value={subnetForm.alert_threshold_pct ?? 90}
                onChange={e => setSF('alert_threshold_pct', e.target.value ? parseInt(e.target.value, 10) : 90)} />
            </Field>
          </div>
          <Field label="Tags">
            <TagInput value={subnetForm.tags || []} onChange={v => setSF('tags', v)} />
          </Field>
          <Field label="Notes">
            <textarea className={INPUT + ' resize-none mt-3'} rows={2} value={subnetForm.notes || ''} onChange={e => setSF('notes', e.target.value)} />
          </Field>
          <div className="mt-4 pt-4 border-t border-slate-200">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-primary-600"
                checked={!!subnetForm.is_public} onChange={e => setSF('is_public', e.target.checked)} />
              <span className="text-sm font-semibold text-slate-700">Public IP Space</span>
            </label>
          </div>
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setSubnetEditOpen(false)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => saveSubnet.mutate()} disabled={saveSubnet.isPending} className="btn-primary text-sm">
              {saveSubnet.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
          {saveSubnet.isError && (
            <div className="mt-2 px-3 py-2 rounded-lg text-xs border bg-red-50 border-red-200 text-red-600">
              {saveSubnet.error?.message || 'Failed to save'}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// CSV Import helpers + modal
// ---------------------------------------------------------------------------
const SUBNET_SAMPLE = `subnet,name,gateway,ip_version,description,notes
10.10.0.0/24,Student LAN,10.10.0.1,4,Student devices on VLAN 10,
192.168.1.0/24,Staff Network,192.168.1.1,4,Staff and admin devices,
10.20.0.0/22,Wireless Guest,10.20.0.1,4,,Guest isolation`;

const ADDRESS_SAMPLE = `subnet,ip,hostname,mac_address,owner,description,status,device_type
10.10.0.0/24,10.10.0.10,student-pc-01,aa:bb:cc:dd:ee:ff,John Smith,,used,desktop
10.10.0.0/24,10.10.0.20,lab-printer-01,,,HP LaserJet,reserved,printer
10.10.0.0/24,10.10.0.1,gw-core,,,Core router,reserved,router`;

function parseCSV(text) {
  const lines = text.trim().split('\n').filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(',').map(h => h.trim().toLowerCase().replace(/\s+/g, '_'));
  return lines.slice(1).map(line => {
    const vals = line.split(',').map(v => v.trim());
    return Object.fromEntries(headers.map((h, i) => [h, vals[i] ?? '']));
  });
}

function downloadSample(filename, content) {
  const blob = new Blob([content], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  URL.revokeObjectURL(a.href);
}

function ImportModal({ onClose, onDone }) {
  const [type, setType]     = useState('subnets');
  const [rows, setRows]     = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy]     = useState(false);

  const sample   = type === 'subnets' ? SUBNET_SAMPLE : ADDRESS_SAMPLE;
  const filename = type === 'subnets' ? 'classguard_subnets_sample.csv' : 'classguard_addresses_sample.csv';
  const hint = type === 'subnets'
    ? 'Required: subnet (CIDR). Optional: name, gateway, ip_version (default 4), description, notes, section (name), vlan_id (numeric).'
    : 'Required: subnet (CIDR matching a subnet that is already here), ip. Optional: hostname, mac_address, owner, description, status (used|free|reserved|offline|dhcp), device_type.';

  function onFile(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => { setRows(parseCSV(ev.target.result)); setResult(null); };
    reader.readAsText(file);
    e.target.value = '';
  }

  async function doImport() {
    if (!rows?.length) return;
    setBusy(true);
    try {
      const endpoint = type === 'subnets' ? '/ipam/import/subnets' : '/ipam/import/addresses';
      const res = await api.post(endpoint, rows);
      setResult(res);
      onDone();
    } catch (e) {
      setResult({ imported: 0, skipped: 0, errors: [e.message] });
    } finally {
      setBusy(false);
    }
  }

  const INP_FILE = 'flex flex-col items-center justify-center border-2 border-dashed border-slate-300 rounded-xl p-8 cursor-pointer hover:border-primary-400 transition-colors';

  return (
    <Modal title="Import CSV" onClose={onClose} wide>
      {/* Type selector */}
      <div className="flex gap-2 mb-4">
        {[['subnets', 'Subnets'], ['addresses', 'IP Addresses']].map(([v, l]) => (
          <button key={v} onClick={() => { setType(v); setRows(null); setResult(null); }}
            className={`px-3 py-1.5 rounded-lg text-sm font-medium border transition-colors
              ${type === v ? 'bg-primary-600 text-white border-primary-600' : 'border-slate-300 text-slate-600 hover:border-primary-400'}`}>
            {l}
          </button>
        ))}
      </div>

      {/* Sample format */}
      <div className="mb-4">
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">CSV Format</span>
          <button onClick={() => downloadSample(filename, sample)}
            className="text-xs text-primary-600 hover:underline font-medium">
            Download Sample File
          </button>
        </div>
        <pre className="bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs font-mono text-slate-700 overflow-x-auto">
{sample}
        </pre>
        <p className="text-xs text-slate-400 mt-1.5">{hint}</p>
        {type === 'addresses' && (
          <p className="text-xs text-amber-600 mt-1">
            The subnet column has to look like 10.10.0.0/24. <InstructionsLink to="ipam" />
          </p>
        )}
      </div>

      {/* File upload */}
      {!result && !rows && (
        <label className={INP_FILE}>
          <svg className="w-8 h-8 text-slate-300 mb-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
          <span className="text-sm font-medium text-slate-600">Click to Upload CSV</span>
          <span className="text-xs text-slate-400 mt-1">Header row required · comma-separated</span>
          <input type="file" accept=".csv,.txt" className="hidden" onChange={onFile} />
        </label>
      )}

      {/* Preview */}
      {rows && !result && (
        <div className="mb-4">
          <div className="flex items-center justify-between mb-1.5">
            <p className="text-xs font-medium text-slate-600">{rows.length} row{rows.length !== 1 ? 's' : ''} read. The first 5:</p>
            <label className="text-xs text-primary-600 hover:underline cursor-pointer">
              Change File
              <input type="file" accept=".csv,.txt" className="hidden" onChange={onFile} />
            </label>
          </div>
          <div className="table-card table-stack">
            <table>
              <thead>
                <tr>{rows[0] && Object.keys(rows[0]).map(h => (
                  <th key={h}>{h}</th>
                ))}</tr>
              </thead>
              <tbody>
                {rows.slice(0, 5).map((r, i) => (
                  <tr key={i}>
                    {Object.entries(r).map(([h, v]) => (
                      <td key={h} data-label={h} className="text-slate-700 max-w-[140px] truncate font-mono">{v || <span className="text-slate-300">—</span>}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Result */}
      {result && (
        <div className={`rounded-lg p-4 mb-4 ${result.errors?.length ? 'bg-amber-50 border border-amber-200' : 'bg-green-50 border border-green-200'}`}>
          <p className="text-sm font-semibold text-slate-800 mb-1">Import complete</p>
          <p className="text-sm text-slate-600">
            <span className="text-green-700 font-medium">{result.imported} imported</span>
            {result.skipped > 0 && <span className="text-slate-500"> · {result.skipped} skipped (already exist)</span>}
          </p>
          {result.errors?.length > 0 && (
            <div className="mt-2">
              <p className="text-xs font-semibold text-amber-700 mb-1">{result.errors.length} error(s):</p>
              <ul className="space-y-0.5">
                {result.errors.slice(0, 6).map((e, i) => (
                  <li key={i} className="text-xs text-amber-600 font-mono">{e}</li>
                ))}
                {result.errors.length > 6 && (
                  <li className="text-xs text-amber-400">…and {result.errors.length - 6} more</li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2 mt-2">
        <button onClick={onClose} className="btn-secondary text-sm">
          {result ? 'Close' : 'Cancel'}
        </button>
        {rows && !result && (
          <button onClick={doImport} disabled={busy} className="btn-primary text-sm">
            {busy ? `Importing ${rows.length} rows…` : `Import ${rows.length} row${rows.length !== 1 ? 's' : ''}`}
          </button>
        )}
        {result && (
          <button onClick={() => { setRows(null); setResult(null); }} className="btn-primary text-sm">
            Import Another File
          </button>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Tree building helpers
// ---------------------------------------------------------------------------
function buildTree(flat) {
  const byId = {};
  flat.forEach(s => { byId[s.id] = { ...s, _children: [] }; });
  const roots = [];
  flat.forEach(s => {
    if (s.parent_id && byId[s.parent_id]) byId[s.parent_id]._children.push(byId[s.id]);
    else roots.push(byId[s.id]);
  });
  const sort = arr => { arr.sort((a, b) => a.subnet < b.subnet ? -1 : 1); arr.forEach(n => sort(n._children)); };
  sort(roots);
  return roots;
}

function flattenTree(nodes, collapsed, ipvFilter, depth = 0) {
  const result = [];
  for (const node of nodes) {
    const visible = !ipvFilter || String(node.ip_version) === ipvFilter;
    if (visible) result.push({ ...node, _depth: depth });
    if (!collapsed.has(node.id) && node._children.length) {
      result.push(...flattenTree(node._children, collapsed, ipvFilter, visible ? depth + 1 : depth));
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Split modal
// ---------------------------------------------------------------------------
function SplitModal({ subnet, onClose, onDone }) {
  const [prefix, setPrefix] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy]     = useState(false);
  const qc = useQueryClient();

  const parentPre = parseInt(subnet.subnet.split('/')[1], 10);
  const maxPre    = Math.min(30, parentPre + 10);
  const options   = Array.from({ length: maxPre - parentPre }, (_, i) => parentPre + i + 1);
  const numSubs   = prefix ? Math.pow(2, parseInt(prefix) - parentPre) : 0;
  const tooMany   = numSubs > 1024;

  async function doSplit() {
    setBusy(true);
    try {
      const res = await api.post(`/ipam/ipam-subnets/${subnet.id}/split`, { prefix: parseInt(prefix) });
      setResult(res);
      qc.invalidateQueries({ queryKey: ['ipam-subnets'] });
      onDone();
    } catch (e) {
      setResult({ error: e.message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal title={`Split ${subnet.subnet}`} onClose={onClose}>
      {!result ? (
        <>
          <p className="text-sm text-slate-600 mb-4">
            Create equal-sized child subnets inside{' '}
            <span className="font-mono font-semibold">{subnet.subnet}</span>
            {subnet.name && <span className="text-slate-400"> ({subnet.name})</span>}.
          </p>
          <Field label="Split into Prefix Length">
            <select className={SELECT} value={prefix} onChange={e => setPrefix(e.target.value)}>
              <option value="">Select…</option>
              {options.map(p => (
                <option key={p} value={p}>
                  /{p}: {Math.pow(2, p - parentPre).toLocaleString()} subnets × {hostsInCidr(`0.0.0.0/${p}`, 4).toLocaleString()} hosts each
                </option>
              ))}
            </select>
          </Field>
          {prefix && (
            <div className={`mt-3 p-3 rounded-lg text-sm ${tooMany ? 'bg-red-50 border border-red-200 text-red-700' : 'bg-blue-50 border border-blue-200 text-blue-700'}`}>
              {tooMany
                ? `${numSubs.toLocaleString()} subnets is over the limit of 1,024. Choose a smaller split.`
                : `Will create ${numSubs.toLocaleString()} × /${prefix} subnets as children of ${subnet.subnet}. Already-existing subnets are skipped.`}
            </div>
          )}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={onClose} className="btn-secondary text-sm">Cancel</button>
            <button onClick={doSplit} disabled={!prefix || tooMany || busy} className="btn-primary text-sm">
              {busy ? 'Splitting…' : `Split into /${prefix || '?'}`}
            </button>
          </div>
        </>
      ) : result.error ? (
        <>
          <p className="text-red-600 text-sm py-2">{result.error}</p>
          <div className="flex justify-end mt-4">
            <button onClick={onClose} className="btn-secondary text-sm">Close</button>
          </div>
        </>
      ) : (
        <>
          <div className="bg-green-50 border border-green-200 rounded-lg p-4">
            <p className="text-sm font-semibold text-slate-800">Split complete</p>
            <p className="text-sm text-slate-600 mt-1">
              <span className="text-green-700 font-medium">{result.created} subnet{result.created !== 1 ? 's' : ''} created</span>
              {result.skipped > 0 && <span className="text-slate-400"> · {result.skipped} already existed and were skipped</span>}
            </p>
          </div>
          <div className="flex justify-end mt-4">
            <button onClick={onClose} className="btn-primary text-sm">Done</button>
          </div>
        </>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Subnets tab
// ---------------------------------------------------------------------------
const EMPTY_SUBNET = { subnet: '', ip_version: 4, name: '', description: '', gateway: '', notes: '', parent_id: null, is_public: false, dhcp_enabled: false, dhcp_pool_start: '', dhcp_pool_end: '', tags: [], location_id: null };

// ---------------------------------------------------------------------------
// Audit history modal (per subnet)
// ---------------------------------------------------------------------------
function AuditModal({ subnet, onClose }) {
  const { data: logs = [], isLoading } = useQuery({
    queryKey: ['ipam-audit', subnet.id],
    queryFn: () => api.get(`/ipam/audit?table_name=ipam_subnets&record_id=${subnet.id}&limit=30`),
  });
  const actionColor = { INSERT: 'bg-green-100 text-green-700', UPDATE: 'bg-blue-100 text-blue-700', DELETE: 'bg-red-100 text-red-700' };
  return (
    <Modal title={`Change History: ${subnet.subnet}${subnet.name ? ` (${subnet.name})` : ''}`} onClose={onClose} wide>
      {isLoading ? (
        <p className="text-sm text-slate-400 py-4 text-center">Loading…</p>
      ) : !logs.length ? (
        <p className="text-sm text-slate-400 py-4 text-center">No audit history yet for this subnet.</p>
      ) : (
        <div className="table-card table-stack">
          <table>
            <thead>
              <tr>{['When','Action','By','Summary'].map(h => <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {logs.map(l => (
                <tr key={l.id}>
                  <td className="text-slate-500 whitespace-nowrap">
                    {new Date(l.changed_at).toLocaleString()}
                  </td>
                  <td data-label="Action">
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${actionColor[l.action] || 'bg-slate-100 text-slate-600'}`}>
                      {l.action}
                    </span>
                  </td>
                  <td data-label="By">{l.changed_by_name || '—'}</td>
                  <td data-label="Summary">{l.summary || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex justify-end mt-4">
        <button onClick={onClose} className="btn-secondary text-sm">Close</button>
      </div>
    </Modal>
  );
}

function SubnetsTab({ sections, vrfs, vlans, onSelect }) {
  const qc = useQueryClient();
  const [modal, setModal]           = useState(null);
  const [form, setForm]             = useState(EMPTY_SUBNET);
  const [ipvFilter, setIpv]         = useState('');
  const [subnetSearch, setSubnetSearch] = useState('');
  const [importOpen, setImport]     = useState(false);
  const [splitTarget, setSplit]     = useState(null);
  const [collapsed, setCollapsed]   = useState(new Set()); // nodes NOT in set are expanded
  const [syncResult, setSyncResult] = useState(null);
  const [auditTarget, setAuditTarget] = useState(null);

  const { data: subnets = [] } = useQuery({
    queryKey: ['ipam-subnets'],
    queryFn:  () => api.get('/ipam/ipam-subnets'),
  });

  const { data: locations = [] } = useQuery({
    queryKey: ['ipam-locations'],
    queryFn:  () => api.get('/ipam/locations'),
  });

  const save = useMutation({
    mutationFn: () => modal === 'add'
      ? api.post('/ipam/ipam-subnets', { ...form, ip_version: parseInt(form.ip_version, 10) })
      : api.put(`/ipam/ipam-subnets/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ipam-subnets'] }); setModal(null); },
  });

  const syncControllers = useMutation({
    mutationFn: () => api.post('/ipam/sync-from-controllers', {}),
    onSuccess:  data => setSyncResult(data),
    onError:    e    => setSyncResult({ error: e.message }),
  });

  function exportSubnets() {
    const token = localStorage.getItem('cg_token');
    fetch('/api/v1/ipam/export/subnets', { headers: { Authorization: `Bearer ${token}` } })
      .then(r => r.blob()).then(blob => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'classguard_subnets.csv';
        a.click();
      });
  }

  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/ipam-subnets/${id}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ipam-subnets'] }),
  });

  function toggleCollapse(id) {
    setCollapsed(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  }

  const ipvColor = v => v === 6 ? 'purple' : 'blue';
  const setF = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const tree = buildTree(subnets);
  // When a search term is active, flatten ALL nodes (ignore collapse state) and
  // filter in-place so the user sees every match regardless of tree depth.
  const flatRows = (() => {
    const all = flattenTree(tree, subnetSearch ? new Set() : collapsed, ipvFilter);
    if (!subnetSearch) return all;
    const s = subnetSearch.toLowerCase();
    return all.filter(n =>
      (n.subnet      && n.subnet.toLowerCase().includes(s)) ||
      (n.name        && n.name.toLowerCase().includes(s))   ||
      (n.description && n.description.toLowerCase().includes(s))
    );
  })();

  // Parent picker: subnets with shorter prefix than what's typed, excluding self
  const currentPrefix = (() => { const m = (form.subnet || '').match(/\/(\d+)$/); return m ? parseInt(m[1], 10) : null; })();
  const parentOptions = subnets.filter(s => {
    if (modal !== 'add' && s.id === modal?.id) return false;
    const p = parseInt((s.subnet || '').split('/')[1], 10);
    return !isNaN(p) && (currentPrefix === null || p < currentPrefix);
  });

  const parentIds = new Set(subnets.filter(s => s.parent_id).map(s => s.parent_id));
  const allCollapsed = parentIds.size > 0 && [...parentIds].every(id => collapsed.has(id));

  return (
    <>
      <SectionHeader title="Subnets" actions={<>
        <RowMenu label="Subnets" text="Import & Export" items={[
          { label: 'Import CSV', onClick: () => setImport(true) },
          { label: 'Export CSV', onClick: exportSubnets },
          { label: syncControllers.isPending ? 'Syncing…' : 'Sync from Controllers', disabled: syncControllers.isPending, onClick: () => syncControllers.mutate() },
        ]}/>
        <button className="btn-primary" onClick={() => { setForm(EMPTY_SUBNET); setModal('add'); }}>Add Subnet</button>
      </>}>Your networks and how full they are. Click one to see its addresses.</SectionHeader>

      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <input type="search" value={subnetSearch} onChange={e => setSubnetSearch(e.target.value)} className="input !w-auto flex-1 min-w-52"
          placeholder="Filter subnets by name or CIDR…" aria-label="Filter subnets by name or CIDR" />
        <select aria-label="IP version" value={ipvFilter} onChange={e => setIpv(e.target.value)} className="input !w-auto bg-white">
          <option value="">All Versions</option>
          <option value="4">IPv4 Only</option>
          <option value="6">IPv6 Only</option>
        </select>
        {parentIds.size > 0 && (
          <button
            className="btn-secondary"
            onClick={() => setCollapsed(allCollapsed ? new Set() : new Set(parentIds))}>
            {allCollapsed ? 'Expand All' : 'Collapse All'}
          </button>
        )}
      </div>

      {syncResult && (
        <div className={`mb-3 flex items-center justify-between px-4 py-2.5 rounded-lg text-sm border ${
          syncResult.error
            ? 'bg-red-50 border-red-200 text-red-700'
            : 'bg-green-50 border-green-200 text-green-700'}`}>
          <span>
            {syncResult.error
              ? `Sync error: ${syncResult.error}`
              : `Sync complete: ${syncResult.created} created, ${syncResult.updated} updated${syncResult.errors ? `, ${syncResult.errors} errors` : ''} (${syncResult.total} clients scanned)`}
          </span>
          <button onClick={() => setSyncResult(null)} className="ml-4 opacity-60 hover:opacity-100 text-lg leading-none">×</button>
        </div>
      )}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Subnet','Version','Name','VRF','VLAN','Gateway','Utilization',''].map(h =>
              <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {(() => {
              let lastSection = null;
              return flatRows.flatMap(s => {
                const rows       = [];
                const total      = hostsInCidr(s.subnet, s.ip_version);
                const hasKids    = s._children.length > 0;
                const isExpanded = !collapsed.has(s.id);
                const indent     = s._depth * 20;

                // Section header row whenever the root-level section changes
                if (s._depth === 0 && s.section_name !== lastSection) {
                  lastSection = s.section_name;
                  rows.push(
                    <tr key={`sec-${s.section_name}`} className="bg-slate-100">
                      <td colSpan={8}>
                        <span className="text-xs font-semibold text-slate-700">
                          {s.section_name || 'No Section'}
                        </span>
                      </td>
                    </tr>
                  );
                }

                rows.push(
                  <tr key={s.id}>
                    <td style={{ paddingLeft: `${12 + indent}px` }}>
                      <div className="flex items-center gap-1">
                        {hasKids ? (
                          <button onClick={() => toggleCollapse(s.id)}
                            aria-label={isExpanded ? 'Collapse' : 'Expand'} aria-expanded={isExpanded}
                            className="text-slate-500 hover:text-slate-800 w-4 flex-shrink-0">
                            <Icon path={isExpanded ? mdiChevronDown : mdiChevronRight} size={0.7} />
                          </button>
                        ) : (
                          <span className="w-4 flex-shrink-0" />
                        )}
                        <button onClick={() => onSelect(s)}
                          className="font-mono font-semibold text-primary-700 hover:underline text-left">
                          {s.subnet}
                        </button>
                        {s.is_public && (
                          <span className="text-[10px] bg-emerald-100 text-emerald-700 px-1.5 py-0.5 rounded-full font-semibold ml-1">Public</span>
                        )}
                        {hasKids && (
                          <span className="text-xs text-slate-400 ml-1 font-normal">({s._children.length})</span>
                        )}
                      </div>
                    </td>
                    <td data-label="Version"><Badge label={`IPv${s.ip_version}`} color={ipvColor(s.ip_version)} /></td>
                    <td data-label="Name" className="text-slate-700">{s.name || '—'}</td>
                    <td data-label="VRF" className="text-slate-500">{s.vrf_name || '—'}</td>
                    <td data-label="VLAN" className="text-slate-500">{s.vlan_name ? `${s.vlan_id} ${s.vlan_name}` : '—'}</td>
                    <td data-label="Gateway" className="font-mono text-xs">{s.gateway || '—'}</td>
                    <td data-label="Utilization" className="min-w-[120px]">
                      <UtilBar used={parseInt(s.ip_count) || 0} total={total} compact threshold={s.alert_threshold_pct || 90} />
                    </td>
                    <td className="text-right">
                      <RowMenu label={s.subnet} items={[
                        { label: 'View IPs', onClick: () => onSelect(s) },
                        { label: 'Edit', onClick: () => { setForm({ ...s, parent_id: s.parent_id ?? null, tags: s.tags || [], location_id: s.location_id ?? null }); setModal(s); } },
                        { label: 'Split', onClick: () => setSplit(s) },
                        { label: 'History', onClick: () => setAuditTarget(s) },
                        { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${s.subnet}?` })) del.mutate(s.id); } },
                      ]}/>
                    </td>
                  </tr>
                );
                return rows;
              });
            })()}
            {!flatRows.length && (
              <tr><td colSpan={8} className="text-center text-slate-500">
                No subnets yet. Click <strong>Add Subnet</strong> to get started.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title={modal === 'add' ? 'Add Subnet' : 'Edit Subnet'} onClose={() => setModal(null)} wide>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Subnet CIDR" hint="e.g. 10.10.0.0/24">
              <input className={INPUT} value={form.subnet} onChange={e => setF('subnet', e.target.value)} placeholder="10.10.0.0/24" disabled={modal !== 'add'}/>
            </Field>
            <Field label="IP Version">
              <select className={SELECT} value={form.ip_version} onChange={e => setF('ip_version', e.target.value)}>
                <option value={4}>IPv4</option>
                <option value={6}>IPv6</option>
              </select>
            </Field>
            <Field label="Name">
              <input className={INPUT} value={form.name || ''} onChange={e => setF('name', e.target.value)} placeholder="Student VLAN"/>
            </Field>
            <Field label="Gateway">
              <input className={INPUT} value={form.gateway || ''} onChange={e => setF('gateway', e.target.value)} placeholder="10.10.0.1"/>
            </Field>
            <Field label="Section">
              <select className={SELECT} value={form.section_id || ''} onChange={e => setF('section_id', e.target.value || null)}>
                <option value="">None</option>
                {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="VRF">
              <select className={SELECT} value={form.vrf_id || ''} onChange={e => setF('vrf_id', e.target.value || null)}>
                <option value="">None</option>
                {vrfs.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </Field>
            <Field label="VLAN">
              <select className={SELECT} value={form.vlan_id || ''} onChange={e => setF('vlan_id', e.target.value || null)}>
                <option value="">None</option>
                {vlans.map(v => <option key={v.id} value={v.id}>{v.vlan_id}: {v.name}</option>)}
              </select>
            </Field>
            <div className="col-span-2">
              <Field label="Parent Subnet" hint="the larger network it belongs to, such as 10.0.0.0/8 for 10.10.0.0/16">
                <select className={SELECT} value={form.parent_id || ''} onChange={e => setF('parent_id', e.target.value || null)}>
                  <option value="">None (Top-Level)</option>
                  {parentOptions.map(s => (
                    <option key={s.id} value={s.id}>{s.subnet}{s.name ? `: ${s.name}` : ''}</option>
                  ))}
                </select>
              </Field>
            </div>
            <Field label="Location">
              <select className={SELECT} value={form.location_id || ''} onChange={e => setF('location_id', e.target.value || null)}>
                <option value="">None</option>
                {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Description">
              <input className={INPUT} value={form.description || ''} onChange={e => setF('description', e.target.value)}/>
            </Field>
          </div>
          <Field label="Tags">
            <TagInput value={form.tags || []} onChange={v => setF('tags', v)} />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Alert Threshold" hint="Warn when utilization reaches this %">
              <input type="number" min="1" max="100" className={INPUT}
                value={form.alert_threshold_pct ?? 90}
                onChange={e => setF('alert_threshold_pct', e.target.value ? parseInt(e.target.value, 10) : 90)} />
            </Field>
            <Field label="Presence Scanning" hint="Periodic ping sweep for this subnet">
              <label className="flex items-center gap-2 mt-1.5 cursor-pointer select-none">
                <input type="checkbox" checked={form.scan_enabled !== false} onChange={e => setF('scan_enabled', e.target.checked)} />
                <span className="text-sm text-slate-600">Enabled</span>
              </label>
            </Field>
          </div>
          <Field label="Notes">
            <textarea className={INPUT + ' resize-none mt-3'} rows={2} value={form.notes || ''} onChange={e => setF('notes', e.target.value)}/>
          </Field>

          {/* Public IP space flag */}
          <div className="mt-4 pt-4 border-t border-slate-200">
            <label className="flex items-center gap-2 cursor-pointer select-none mb-3">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                checked={!!form.is_public} onChange={e => setF('is_public', e.target.checked)}/>
              <span className="text-sm font-semibold text-slate-700">Public IP Space</span>
              <span className="text-xs text-slate-400">IPs in this subnet appear in the NAT pairing picker for private IPs</span>
            </label>
          </div>

          {/* DHCP Scope */}
          <div className="mt-4 pt-4 border-t border-slate-200">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                checked={!!form.dhcp_enabled} onChange={e => setF('dhcp_enabled', e.target.checked)}/>
              <span className="text-sm font-semibold text-slate-700">Enable DHCP Scope</span>
              {form.dhcp_subnet_id && (
                <span className="ml-2 text-xs bg-cyan-100 text-cyan-800 px-2 py-0.5 rounded-full font-medium">Linked to DHCP</span>
              )}
            </label>
            {form.dhcp_enabled && (
              <div className="grid grid-cols-2 gap-3 mt-3">
                <Field label="Pool Start IP" hint="First IP handed out by DHCP">
                  <input className={INPUT} value={form.dhcp_pool_start || ''} onChange={e => setF('dhcp_pool_start', e.target.value)} placeholder="10.10.0.100"/>
                </Field>
                <Field label="Pool End IP" hint="Last IP handed out by DHCP">
                  <input className={INPUT} value={form.dhcp_pool_end || ''} onChange={e => setF('dhcp_pool_end', e.target.value)} placeholder="10.10.0.200"/>
                </Field>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
          {save.isError && (
            <div className={`mt-2 px-3 py-2 rounded-lg text-xs border ${
              save.error?.overlap
                ? 'bg-amber-50 border-amber-200 text-amber-700'
                : 'bg-red-50 border-red-200 text-red-600'}`}>
              {save.error?.overlap
                ? `Overlap: this subnet conflicts with existing ${save.error.conflicting}. Adjust the CIDR or assign a different VRF.`
                : save.error?.message}
            </div>
          )}
        </Modal>
      )}

      {splitTarget && (
        <SplitModal subnet={splitTarget} onClose={() => setSplit(null)} onDone={() => setSplit(null)} />
      )}

      {importOpen && (
        <ImportModal
          onClose={() => setImport(false)}
          onDone={() => qc.invalidateQueries({ queryKey: ['ipam-subnets'] })}
        />
      )}

      {auditTarget && (
        <AuditModal subnet={auditTarget} onClose={() => setAuditTarget(null)} />
      )}

    </>
  );
}

// ---------------------------------------------------------------------------
// VLANs tab
// ---------------------------------------------------------------------------
function VlansTab({ sections }) {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState({ vlan_id: '', name: '', description: '' });

  const { data: vlans = [] } = useQuery({ queryKey: ['vlans'], queryFn: () => api.get('/ipam/vlans') });
  const save = useMutation({
    mutationFn: () => modal === 'add'
      ? api.post('/ipam/vlans', { ...form, vlan_id: parseInt(form.vlan_id, 10) })
      : api.put(`/ipam/vlans/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vlans'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/vlans/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vlans'] }),
  });

  return (
    <>
      <SectionHeader title="VLANs" actions={<button className="btn-primary" onClick={() => { setForm({ vlan_id: '', name: '', description: '' }); setModal('add'); }}>Add VLAN</button>}>The virtual networks your subnets use.</SectionHeader>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['VLAN ID', 'Name', 'Description', 'Section', ''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {vlans.map(v => (
              <tr key={v.id}>
                <td className="font-bold text-slate-800 font-mono">{v.vlan_id}</td>
                <td data-label="Name" className="text-slate-700">{v.name || '—'}</td>
                <td data-label="Description" className="text-slate-500">{v.description || '—'}</td>
                <td data-label="Section" className="text-slate-500">{v.section_name || '—'}</td>
                <td className="text-right">
                  <RowMenu label={`VLAN ${v.vlan_id}`} items={[
                    { label: 'Edit', onClick: () => { setForm(v); setModal(v); } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete VLAN ${v.vlan_id}?` })) del.mutate(v.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!vlans.length && <tr><td colSpan={5} className="text-center text-slate-500">No VLANs yet</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add VLAN' : 'Edit VLAN'} onClose={() => setModal(null)}>
          <div className="flex flex-col gap-3">
            {[['VLAN ID (1–4094)', 'vlan_id'], ['Name', 'name'], ['Description', 'description']].map(([l, k]) => (
              <Field key={k} label={l}>
                <input className={INPUT} value={form[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="Section">
              <select className={SELECT} value={form.section_id || ''} onChange={e => setForm(f => ({ ...f, section_id: e.target.value || null }))}>
                <option value="">None</option>
                {sections.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// VRFs tab
// ---------------------------------------------------------------------------
function VrfsTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState({ name: '', rd: '', description: '' });

  const { data: vrfs = [] } = useQuery({ queryKey: ['vrfs'], queryFn: () => api.get('/ipam/vrfs') });
  const save = useMutation({
    mutationFn: () => modal === 'add' ? api.post('/ipam/vrfs', form) : api.put(`/ipam/vrfs/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['vrfs'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/vrfs/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['vrfs'] }),
  });

  return (
    <>
      <SectionHeader title="VRFs" actions={<button className="btn-primary" onClick={() => { setForm({ name: '', rd: '', description: '' }); setModal('add'); }}>Add VRF</button>}>Separate routing tables, for networks that may reuse addresses.</SectionHeader>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Name', 'Route Distinguisher', 'Description', ''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {vrfs.map(v => (
              <tr key={v.id}>
                <td className="font-semibold text-slate-800">{v.name}</td>
                <td data-label="Route Distinguisher" className="font-mono">{v.rd || '—'}</td>
                <td data-label="Description" className="text-slate-500">{v.description || '—'}</td>
                <td className="text-right">
                  <RowMenu label={v.name} items={[
                    { label: 'Edit', onClick: () => { setForm(v); setModal(v); } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${v.name}?` })) del.mutate(v.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!vrfs.length && <tr><td colSpan={4} className="text-center text-slate-500">No VRFs yet</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add VRF' : 'Edit VRF'} onClose={() => setModal(null)}>
          <div className="flex flex-col gap-3">
            {[['Name', 'name'], ['Route Distinguisher (e.g. 65000:100)', 'rd'], ['Description', 'description']].map(([l, k]) => (
              <Field key={k} label={l}>
                <input className={INPUT} value={form[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
              </Field>
            ))}
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// BGP tab
// ---------------------------------------------------------------------------
const BGP_STATUS_KIND = { active: 'good', inactive: 'off', withdrawn: 'bad' };
const EMPTY_BGP = { prefix: '', ip_version: 4, asn: '', peer_asn: '', peer_ip: '', next_hop: '', origin: 'IGP', status: 'active', description: '' };

function BgpTab({ vrfs }) {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState(EMPTY_BGP);
  const [filter, setFilter] = useState('');

  const { data: prefixes = [] } = useQuery({ queryKey: ['bgp-prefixes'], queryFn: () => api.get('/ipam/bgp') });
  const filtered = filter
    ? prefixes.filter(p => p.prefix.includes(filter) || String(p.asn).includes(filter))
    : prefixes;

  const save = useMutation({
    mutationFn: () => modal === 'add'
      ? api.post('/ipam/bgp', { ...form, asn: parseInt(form.asn) || null, peer_asn: parseInt(form.peer_asn) || null, ip_version: parseInt(form.ip_version, 10) })
      : api.put(`/ipam/bgp/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['bgp-prefixes'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/bgp/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bgp-prefixes'] }),
  });

  return (
    <>
      <SectionHeader title="BGP" actions={<button className="btn-primary" onClick={() => { setForm(EMPTY_BGP); setModal('add'); }}>Add Prefix</button>}>Prefixes you announce or receive.</SectionHeader>
      <input type="search" value={filter} onChange={e => setFilter(e.target.value)} placeholder="Filter by prefix or ASN…" aria-label="Filter by prefix or ASN" className="input max-w-xs mb-4" />
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Prefix', 'Version', 'ASN', 'Peer ASN', 'Peer IP', 'Next Hop', 'Origin', 'Status', 'VRF', ''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {filtered.map(p => (
              <tr key={p.id}>
                <td className="font-mono font-semibold text-slate-800">{p.prefix}</td>
                <td data-label="Version"><Badge label={`IPv${p.ip_version}`} color={p.ip_version === 6 ? 'purple' : 'blue'} /></td>
                <td data-label="ASN">{p.asn || '—'}</td>
                <td data-label="Peer ASN">{p.peer_asn || '—'}</td>
                <td data-label="Peer IP" className="font-mono text-xs">{p.peer_ip || '—'}</td>
                <td data-label="Next Hop" className="font-mono text-xs">{p.next_hop || '—'}</td>
                <td data-label="Origin"><Badge label={p.origin || '—'} color="slate" /></td>
                <td data-label="Status"><Status kind={BGP_STATUS_KIND[p.status] || 'off'}>{capital(p.status)}</Status></td>
                <td data-label="VRF" className="text-slate-500">{p.vrf_name || '—'}</td>
                <td className="text-right">
                  <RowMenu label={p.prefix} items={[
                    { label: 'Edit', onClick: () => { setForm(p); setModal(p); } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${p.prefix}?` })) del.mutate(p.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!filtered.length && <tr><td colSpan={10} className="text-center text-slate-500">No BGP prefixes</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add BGP Prefix' : 'Edit BGP Prefix'} onClose={() => setModal(null)}>
          <div className="grid grid-cols-2 gap-3">
            {[['Prefix (CIDR)', 'prefix'], ['Origin ASN', 'asn'], ['Peer ASN', 'peer_asn'], ['Peer IP', 'peer_ip'], ['Next Hop', 'next_hop'], ['Description', 'description']].map(([l, k]) => (
              <Field key={k} label={l}>
                <input className={INPUT} value={form[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="IP Version">
              <select className={SELECT} value={form.ip_version} onChange={e => setForm(f => ({ ...f, ip_version: e.target.value }))}>
                <option value={4}>IPv4</option><option value={6}>IPv6</option>
              </select>
            </Field>
            <Field label="Origin">
              <select className={SELECT} value={form.origin || 'IGP'} onChange={e => setForm(f => ({ ...f, origin: e.target.value }))}>
                {['IGP', 'EGP', 'INCOMPLETE'].map(o => <option key={o}>{o}</option>)}
              </select>
            </Field>
            <Field label="Status">
              <select className={SELECT} value={form.status || 'active'} onChange={e => setForm(f => ({ ...f, status: e.target.value }))}>
                {['active', 'inactive', 'withdrawn'].map(s => <option key={s}>{s}</option>)}
              </select>
            </Field>
            <Field label="VRF">
              <select className={SELECT} value={form.vrf_id || ''} onChange={e => setForm(f => ({ ...f, vrf_id: e.target.value || null }))}>
                <option value="">None</option>
                {vrfs.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// NAT Rules tab
// ---------------------------------------------------------------------------
const NAT_TYPES = ['source', 'destination', 'masquerade', 'static', 'pat'];
const EMPTY_NAT = { name: '', nat_type: 'source', src_prefix: '', dst_prefix: '', translated_src: '', translated_dst: '', protocol: 'any', description: '' };

function NatTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState(EMPTY_NAT);

  const { data: rules = [] } = useQuery({ queryKey: ['nat-rules'], queryFn: () => api.get('/ipam/nat') });
  const save = useMutation({
    mutationFn: () => modal === 'add' ? api.post('/ipam/nat', form) : api.put(`/ipam/nat/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['nat-rules'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/nat/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['nat-rules'] }),
  });

  return (
    <>
      <SectionHeader title="NAT" actions={<button className="btn-primary" onClick={() => { setForm(EMPTY_NAT); setModal('add'); }}>Add NAT Rule</button>}>Which addresses are translated to which.</SectionHeader>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Name', 'Type', 'Source', 'Destination', 'Translated Source', 'Translated Destination', 'Protocol', 'Active', 'IP Address', ''].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rules.map(r => (
              <tr key={r.id}>
                <td className="font-semibold text-slate-800">{r.name}</td>
                <td data-label="Type"><Badge label={r.nat_type} color="blue" /></td>
                <td data-label="Source" className="font-mono text-xs">{r.src_prefix || 'any'}</td>
                <td data-label="Destination" className="font-mono text-xs">{r.dst_prefix || 'any'}</td>
                <td data-label="Translated Source" className="font-mono text-xs">{r.translated_src || '—'}</td>
                <td data-label="Translated Destination" className="font-mono text-xs">{r.translated_dst || '—'}</td>
                <td data-label="Protocol" className="text-slate-500">{r.protocol}</td>
                <td data-label="Active">
                  {r.is_active ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}
                </td>
                <td data-label="IP Address" className="text-slate-500">
                  {r.private_ip ? (
                    <span title={r.private_ip} className="font-mono">
                      {r.private_hostname || r.private_ip}
                    </span>
                  ) : '—'}
                </td>
                <td className="text-right">
                  <RowMenu label={r.name} items={[
                    { label: 'Edit', onClick: () => { setForm(r); setModal(r); } },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${r.name}?` })) del.mutate(r.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!rules.length && <tr><td colSpan={10} className="text-center text-slate-500">No NAT rules</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add NAT Rule' : 'Edit NAT Rule'} onClose={() => setModal(null)} wide>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name">
              <input className={INPUT} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} />
            </Field>
            <Field label="NAT Type">
              <select className={SELECT} value={form.nat_type} onChange={e => setForm(f => ({ ...f, nat_type: e.target.value }))}>
                {NAT_TYPES.map(t => <option key={t}>{t}</option>)}
              </select>
            </Field>
            {[['Source Prefix', 'src_prefix'], ['Destination Prefix', 'dst_prefix'],
              ['Translated Source', 'translated_src'], ['Translated Destination', 'translated_dst'],
              ['Source Port', 'src_port'], ['Destination Port', 'dst_port'],
              ['Translated Port', 'translated_port'], ['Interface', 'interface'],
              ['Description', 'description']].map(([l, k]) => (
              <Field key={k} label={l}>
                <input className={INPUT} value={form[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="Protocol">
              <select className={SELECT} value={form.protocol || 'any'} onChange={e => setForm(f => ({ ...f, protocol: e.target.value }))}>
                {['any', 'tcp', 'udp', 'icmp'].map(p => <option key={p}>{p}</option>)}
              </select>
            </Field>
            <div className="flex items-end pb-1">
              <label className="flex items-center gap-2 text-xs font-medium text-slate-600 cursor-pointer">
                <input type="checkbox" checked={form.is_active !== false}
                  onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} className="rounded" />
                Active
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// Sections tab
// ---------------------------------------------------------------------------
function SectionsTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState({ name: '', description: '', color: '#3b82f6' });

  const { data: sections = [] } = useQuery({ queryKey: ['ipam-sections'], queryFn: () => api.get('/ipam/sections') });
  const save = useMutation({
    mutationFn: () => modal === 'add' ? api.post('/ipam/sections', form) : api.put(`/ipam/sections/${modal.id}`, form),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ipam-sections'] }); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/sections/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ipam-sections'] }),
  });

  return (
    <>
      <SectionHeader title="Sections" actions={<button className="btn-primary" onClick={() => { setForm({ name: '', description: '', color: '#3b82f6' }); setModal('add'); }}>Add Section</button>}>Groups that the subnets are listed under.</SectionHeader>
      <div className="grid gap-3">
        {sections.map(s => (
          <div key={s.id} className="card flex items-center gap-3 px-4 py-3">
            <div className="w-4 h-4 rounded-full flex-shrink-0" style={{ background: s.color || '#3b82f6' }} />
            <div className="flex-1 min-w-0">
              <div className="font-medium text-slate-800 text-sm">{s.name}</div>
              <div className="text-xs text-slate-500 truncate">{s.description || 'No description'}</div>
            </div>
            <RowMenu label={s.name} items={[
              { label: 'Edit', onClick: () => { setForm(s); setModal(s); } },
              { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete section ${s.name}?` })) del.mutate(s.id); } },
            ]}/>
          </div>
        ))}
        {!sections.length && <p className="text-center text-slate-400 py-8 text-sm">No sections yet</p>}
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add Section' : 'Edit Section'} onClose={() => setModal(null)}>
          <div className="flex flex-col gap-3">
            {[['Name', 'name'], ['Description', 'description']].map(([l, k]) => (
              <Field key={k} label={l}>
                <input className={INPUT} value={form[k] || ''} onChange={e => setForm(f => ({ ...f, [k]: e.target.value }))} />
              </Field>
            ))}
            <Field label="Color">
              <input type="color" value={form.color || '#3b82f6'}
                onChange={e => setForm(f => ({ ...f, color: e.target.value }))}
                className="h-8 w-16 rounded cursor-pointer border border-slate-300" />
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// Multicast groups tab — e.g. VoIP paging zones spanning multiple closets
// ---------------------------------------------------------------------------
const MULTICAST_APPS = ['voip_paging', 'video', 'iot', 'other'];
const MULTICAST_APP_LABEL = { voip_paging: 'VoIP Paging', video: 'Video', iot: 'IoT', other: 'Other' };
const EMPTY_MULTICAST = { group_address: '', name: '', description: '', vlan_id: null, location_id: null, application: 'other', port: '', is_active: true, notes: '' };

function MulticastTab({ vlans }) {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState(EMPTY_MULTICAST);
  const [error, setError] = useState('');

  const { data: groups = [] }    = useQuery({ queryKey: ['multicast-groups'], queryFn: () => api.get('/ipam/multicast') });
  const { data: locations = [] } = useQuery({ queryKey: ['ipam-locations'],   queryFn: () => api.get('/ipam/locations') });

  const save = useMutation({
    mutationFn: () => {
      const body = { ...form, port: form.port ? parseInt(form.port, 10) : null };
      return modal === 'add' ? api.post('/ipam/multicast', body) : api.put(`/ipam/multicast/${modal.id}`, body);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['multicast-groups'] }); setModal(null); setError(''); },
    onError: e => setError(e.message || 'Failed to save'),
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/ipam/multicast/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['multicast-groups'] }),
  });

  const openAdd  = () => { setForm(EMPTY_MULTICAST); setError(''); setModal('add'); };
  const openEdit = g => { setForm({ ...g, port: g.port || '' }); setError(''); setModal(g); };

  return (
    <>
      <SectionHeader title="Multicast" actions={<button className="btn-primary" onClick={openAdd}>Add Multicast Group</button>}>Group addresses, such as paging zones for phones.</SectionHeader>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Group Address', 'Name', 'Application', 'VLAN', 'Location', 'Port', 'Active', ''].map(h =>
              <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {groups.map(g => (
              <tr key={g.id}>
                <td className="font-mono text-slate-800">{g.group_address}</td>
                <td data-label="Name" className="text-slate-700">{g.name}</td>
                <td data-label="Application">{MULTICAST_APP_LABEL[g.application] || g.application}</td>
                <td data-label="VLAN" className="text-slate-500">{g.vlan_tag ? `${g.vlan_tag}: ${g.vlan_name || ''}` : '—'}</td>
                <td data-label="Location" className="text-slate-500">{g.location_name || '—'}</td>
                <td data-label="Port" className="text-slate-500">{g.port || '—'}</td>
                <td data-label="Active">
                  {g.is_active ? <Status kind="good">Active</Status> : <Status kind="off">Inactive</Status>}
                </td>
                <td className="text-right">
                  <RowMenu label={g.name} items={[
                    { label: 'Edit', onClick: () => openEdit(g) },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete multicast group ${g.name}?` })) del.mutate(g.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!groups.length && <tr><td colSpan={8} className="text-center text-slate-500">No multicast groups yet. They are used for phone paging zones, for example.</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal === 'add' ? 'Add Multicast Group' : 'Edit Multicast Group'} onClose={() => setModal(null)}>
          <div className="flex flex-col gap-3">
            {error && <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded p-2">{error}</div>}
            <Field label="Group Address" hint="Must be in 224.0.0.0/4 (IPv4 multicast)">
              <input className={INPUT} value={form.group_address} placeholder="239.1.1.10"
                onChange={e => setForm(f => ({ ...f, group_address: e.target.value }))} />
            </Field>
            <Field label="Name"><input className={INPUT} value={form.name} onChange={e => setForm(f => ({ ...f, name: e.target.value }))} /></Field>
            <Field label="Application">
              <select className={SELECT} value={form.application} onChange={e => setForm(f => ({ ...f, application: e.target.value }))}>
                {MULTICAST_APPS.map(a => <option key={a} value={a}>{MULTICAST_APP_LABEL[a]}</option>)}
              </select>
            </Field>
            <Field label="VLAN">
              <select className={SELECT} value={form.vlan_id || ''} onChange={e => setForm(f => ({ ...f, vlan_id: e.target.value || null }))}>
                <option value="">None</option>
                {vlans.map(v => <option key={v.id} value={v.id}>{v.vlan_id}: {v.name}</option>)}
              </select>
            </Field>
            <Field label="Location">
              <select className={SELECT} value={form.location_id || ''} onChange={e => setForm(f => ({ ...f, location_id: e.target.value || null }))}>
                <option value="">None</option>
                {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
              </select>
            </Field>
            <Field label="Port" hint="Optional"><input className={INPUT} value={form.port} onChange={e => setForm(f => ({ ...f, port: e.target.value }))} /></Field>
            <Field label="Description"><input className={INPUT} value={form.description || ''} onChange={e => setForm(f => ({ ...f, description: e.target.value }))} /></Field>
            <Field label="Active">
              <input type="checkbox" checked={form.is_active} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
            </Field>
          </div>
          <div className="flex justify-end gap-2 mt-4">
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
// Activity tab — global change log across all IPAM tables
// ---------------------------------------------------------------------------
const AUDIT_TABLES = {
  '': 'All', ipam_subnets: 'Subnets', ip_addresses: 'Addresses', vlans: 'VLANs', vrfs: 'VRFs',
  ipam_sections: 'Sections', bgp_prefixes: 'BGP', nat_rules: 'NAT', locations: 'Locations', multicast_groups: 'Multicast',
};

function ActivityTab() {
  const [tableFilter, setTableFilter] = useState('');
  const [limit, setLimit] = useState(50);
  const actions = { INSERT: 'Added', UPDATE: 'Changed', DELETE: 'Deleted' };

  const { data: logs = [], isLoading } = useQuery({
    queryKey: ['ipam-audit-global', tableFilter, limit],
    queryFn: () => api.get(`/ipam/audit?limit=${limit}${tableFilter ? `&table_name=${tableFilter}` : ''}`),
  });

  return (
    <div>
      <SectionHeader title="Activity">Who changed what, newest first.</SectionHeader>
      <div className="flex items-center gap-3 mb-4">
        <select aria-label="Table" className="input !w-48 bg-white" value={tableFilter} onChange={e => { setTableFilter(e.target.value); setLimit(50); }}>
          {Object.entries(AUDIT_TABLES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="text-sm text-slate-500">{logs.length} entries</span>
      </div>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['When', 'Table', 'Action', 'By', 'Summary'].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {isLoading && <tr><td colSpan={5} className="text-center text-slate-500">Loading…</td></tr>}
            {!isLoading && logs.map(l => (
              <tr key={l.id}>
                <td className="text-slate-500 whitespace-nowrap">{new Date(l.changed_at).toLocaleString()}</td>
                <td data-label="Table" className="text-slate-500">{AUDIT_TABLES[l.table_name] || l.table_name}</td>
                <td data-label="Action">
                  {actions[l.action] || l.action}
                </td>
                <td data-label="By">{l.changed_by_name || '—'}</td>
                <td data-label="Summary">{l.summary || '—'}</td>
              </tr>
            ))}
            {!isLoading && !logs.length && <tr><td colSpan={5} className="text-center text-slate-500">No activity recorded yet</td></tr>}
          </tbody>
        </table>
      </div>
      {logs.length >= limit && (
        <div className="text-center">
          <button onClick={() => setLimit(l => l + 50)} className="btn-secondary mt-4">Load More</button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// Inline search results — replaces tab content when a query is active
// ---------------------------------------------------------------------------
function IpamSearchResults({ query, onGoToSubnet }) {
  const qc = useQueryClient();
  const [editModal, setEditModal] = useState(null);
  const [form, setForm]           = useState(EMPTY_IP);

  const { data, isFetching } = useQuery({
    queryKey: ['ipam-search', query],
    queryFn:  () => api.get(`/ipam/search?q=${encodeURIComponent(query)}`),
    enabled:  query.length >= 2,
    keepPreviousData: true,
  });

  const openEdit = r => {
    setForm({
      ...EMPTY_IP, ...r,
      mac_address:   r.mac_address  || '',
      hostname:      r.hostname     || '',
      owner:         r.owner        || '',
      description:   r.description  || '',
      notes:         r.notes        || '',
      nat_public_ip: r.nat_public_ip ? String(r.nat_public_ip).split('/')[0] : '',
    });
    setEditModal(r);
  };

  const editIp = useMutation({
    mutationFn: () => api.put(
      `/ipam/ipam-subnets/${editModal.subnet_id}/addresses/${editModal.id}`,
      {
        hostname:      form.hostname    || null,
        mac_address:   form.mac_address || null,
        owner:         form.owner       || null,
        device_type:   form.device_type || null,
        status:        form.status,
        description:   form.description || null,
        notes:         form.notes       || null,
        is_gateway:    form.is_gateway,
        tags:          form.tags        || [],
        nat_public_ip: form.nat_public_ip || null,
      }
    ),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ipam-search', query] });
      setEditModal(null);
    },
  });

  const deleteIp = useMutation({
    mutationFn: r => api.delete(`/ipam/ipam-subnets/${r.subnet_id}/addresses/${r.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ipam-search', query] }),
  });

  const ips     = data?.ips     ?? [];
  const subnets = data?.subnets ?? [];

  if (isFetching && !data) {
    return <div className="text-slate-400 text-sm py-8 text-center">Searching…</div>;
  }
  if (!ips.length && !subnets.length) {
    return (
      <div className="py-16 text-center">
        <Icon path={mdiMagnify} size={1.4} className="mx-auto mb-2 text-slate-400" />
        <div className="text-slate-500 text-sm">No results for <strong>"{query}"</strong></div>
        <div className="text-slate-400 text-xs mt-1">Try an IP address, hostname, owner, MAC, or description</div>
      </div>
    );
  }

  return (
    <div>
      <div className="text-sm text-slate-500 mb-4">
        {ips.length > 0 && <>{ips.length}{ips.length === 200 ? '+' : ''} IP{ips.length !== 1 ? 's' : ''}</>}
        {ips.length > 0 && subnets.length > 0 && <span className="mx-2">·</span>}
        {subnets.length > 0 && <>{subnets.length} subnet{subnets.length !== 1 ? 's' : ''}</>}
        {' '}matching <strong>"{query}"</strong>
        {isFetching && <span className="ml-2 text-slate-400">…</span>}
      </div>

      {subnets.length > 0 && (
        <div className="mb-6">
          <div className="font-semibold text-slate-900 mb-2">Subnets</div>
          <div className="table-card table-stack">
            <table>
              <tbody>
                {subnets.map(s => (
                  <tr key={s.id} >
                    <td className="font-mono text-slate-900 font-medium">{s.subnet}</td>
                    <td className="text-slate-700">{s.name || <span className="text-slate-400">—</span>}</td>
                    <td className="text-slate-500">{s.description || ''}</td>
                    <td className="text-slate-500">{s.section_name}</td>
                    <td className="text-right text-slate-500">{s.ip_count} IPs</td>
                    <td className="text-right">
                      <button onClick={() => onGoToSubnet(s.id)}
                        className="text-xs text-primary-600 hover:underline whitespace-nowrap">
                        View IPs
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ips.length > 0 && (
        <div>
          {subnets.length > 0 && (
            <div className="font-semibold text-slate-900 mb-2">IP Addresses</div>
          )}
          <div className="table-card table-stack">
            <table>
              <thead>
                <tr className="font-medium">
                  <th>IP Address</th>
                  <th>Hostname</th>
                  <th>Owner</th>
                  <th>MAC</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th>Subnet</th>
                  <th>Section</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {ips.map(r => (
                  <tr key={r.id} className="hover:bg-primary-50">
                    <td className="font-mono text-slate-900 font-medium whitespace-nowrap">{r.ip}</td>
                    <td data-label="Hostname" className="text-slate-800">{r.hostname || <span className="text-slate-300">—</span>}</td>
                    <td data-label="Owner">{r.owner || <span className="text-slate-300">—</span>}</td>
                    <td data-label="MAC" className="font-mono text-slate-500 text-xs whitespace-nowrap">
                      {r.mac_address
                        ? <span title={r.mac_vendor || ''}>{String(r.mac_address)}</span>
                        : <span className="text-slate-300">—</span>}
                    </td>
                    <td data-label="Type" className="text-slate-500">{r.device_type || <span className="text-slate-300">—</span>}</td>
                    <td data-label="Status">
                      <AddressStatus status={r.status || 'used'}/>
                    </td>
                    <td data-label="Subnet" className="font-mono text-xs text-slate-500 whitespace-nowrap">{r.subnet || '—'}</td>
                    <td data-label="Section" className="text-slate-500">{r.section_name || '—'}</td>
                    <td className="text-right">
                      <RowMenu label={r.ip} items={[
                        { label: 'Edit', onClick: () => openEdit(r) },
                        { label: 'View Subnet', onClick: () => onGoToSubnet(r.subnet_id) },
                        { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete ${r.ip}?` })) deleteIp.mutate(r); } },
                      ]}/>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {ips.length === 200 && (
            <p className="text-xs text-slate-400 mt-2 text-center">Showing the first 200 matches. Refine your search to see fewer.</p>
          )}
        </div>
      )}

      {/* Edit modal */}
      {editModal && (
        <Modal title={`Edit ${editModal.ip}`} onClose={() => setEditModal(null)} wide>
          <IpForm
            form={form}
            setForm={setForm}
            isNew={false}
            subnetId={editModal.subnet_id}
            subnetIsPublic={false}
            error={editIp.error}
          />
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={() => setEditModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button
              onClick={() => editIp.mutate()}
              disabled={editIp.isPending}
              className="btn-primary text-sm">
              {editIp.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

const PAGES = [
  ['Addresses', [['subnets', 'Subnets', SubnetsTab], ['vlans', 'VLANs', VlansTab], ['vrfs', 'VRFs', VrfsTab], ['sections', 'Sections', SectionsTab], ['locations', 'Locations', LocationsTab]]],
  ['Routing', [['bgp', 'BGP', BgpTab], ['nat', 'NAT', NatTab], ['multicast', 'Multicast', MulticastTab]]],
  ['Tools', [['calculator', 'Calculator', CidrCalculator], ['activity', 'Activity', ActivityTab]]],
];
const address = key => (key === 'subnets' ? '/admin/ipam' : `/admin/ipam/${key}`);

export default function IpamFullPage({ page }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const subnetId = page === 'subnets' ? params.get('subnet') : null;
  const [rawSearch, setRawSearch]       = useState('');
  const [headerSearch, setHeaderSearch] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setHeaderSearch(rawSearch.trim()), 250);
    return () => clearTimeout(t);
  }, [rawSearch]);

  const { data: sections = [] } = useQuery({ queryKey: ['ipam-sections'], queryFn: () => api.get('/ipam/sections') });
  const { data: vrfs = [] }     = useQuery({ queryKey: ['vrfs'],          queryFn: () => api.get('/ipam/vrfs') });
  const { data: vlans = [] }    = useQuery({ queryKey: ['vlans'],         queryFn: () => api.get('/ipam/vlans') });
  const { data: subnet, error } = useQuery({
    queryKey: ['ipam-subnet', subnetId], queryFn: () => api.get(`/ipam/ipam-subnets/${subnetId}`), enabled: !!subnetId, staleTime: 0, gcTime: 0,
  });

  const openSubnet = id => {
    setRawSearch('');
    setHeaderSearch('');
    navigate(`/admin/ipam?subnet=${id}`);
  };
  const [, , Page] = PAGES.flatMap(([, pages]) => pages).find(([key]) => key === page);

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="IP Address Management" actions={
        <div className="relative w-full sm:w-80">
          <Icon path={mdiMagnify} size={0.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
          <input type="search" value={rawSearch} onChange={e => setRawSearch(e.target.value)} className="input !pl-9 bg-white"
            placeholder="Search IPs, hostnames, MACs, owners…" aria-label="Search IPs, hostnames, MACs, owners" />
        </div>
      }>Which addresses your network has and what uses them.</PageHeader>

      {headerSearch.length >= 2 ? (
        <IpamSearchResults query={headerSearch} onGoToSubnet={openSubnet} />
      ) : (
        <SideMenu label="IP Address Management" current={address(page)}
          groups={PAGES.map(([heading, pages]) => [heading, pages.map(([key, label]) => [address(key), label])])}>
          {!subnetId ? <Page sections={sections} vrfs={vrfs} vlans={vlans} onSelect={s => openSubnet(s.id)} />
            : error ? <p className="text-sm text-red-700">{error.message}</p>
            : subnet && <SubnetIpView key={subnet.id} subnet={subnet} onBack={() => navigate('/admin/ipam')} />}
        </SideMenu>
      )}
    </div>
  );
}
