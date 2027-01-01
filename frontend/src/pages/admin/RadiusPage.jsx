import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import LdapCertificateNotice from '../../components/LdapCertificateNotice';
import OldRadiusSecretNotice from '../../components/OldRadiusSecretNotice';
import api from '../../lib/api';
import FailoverPriorityList from '../../components/FailoverPriorityList';
import { downloadFile } from '../../lib/download';
import { useAuth } from '../../contexts/AuthContext';
import { ask } from '../../lib/ask';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import SideMenu from '../../components/page/SideMenu';
import Status from '../../components/page/Status';

// ---------------------------------------------------------------------------
// Shared primitives
// ---------------------------------------------------------------------------
const INPUT = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';
const SELECT = INPUT + ' bg-white';

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="font-normal text-slate-400 ml-1">— {hint}</span>}</span>
      {children}
    </label>
  );
}

const DEVICE_STATUS = { approved: ['good', 'Approved'], blocked: ['bad', 'Blocked'], pending: ['wait', 'Pending'] };

function StatusBadge({ status }) {
  const [kind, label] = DEVICE_STATUS[status] || ['off', status];
  return <Status kind={kind}>{label}</Status>;
}

const SOURCE_STYLE = {
  mosyle:             { bg: 'bg-blue-100',   text: 'text-blue-700',   label: 'Mosyle'      },
  snipeit:            { bg: 'bg-purple-100', text: 'text-purple-700', label: 'Snipe-IT'    },
  google_admin:       { bg: 'bg-indigo-100', text: 'text-indigo-700', label: 'Google Admin' },
  network_controller: { bg: 'bg-teal-100',   text: 'text-teal-700',   label: 'Network'     },
  radius_seen:        { bg: 'bg-orange-100', text: 'text-orange-700', label: 'RADIUS seen' },
  manual:             { bg: 'bg-slate-100',  text: 'text-slate-600',  label: 'Manual'      },
};

function SourceBadge({ source, inactive }) {
  const s = SOURCE_STYLE[source] || { bg:'bg-slate-100', text:'text-slate-500', label: source };
  return (
    <span className={`text-xs px-2 py-0.5 rounded-full ${s.bg} ${s.text} ${inactive?'opacity-40 line-through':''}`} title={inactive?'Removed from this source':undefined}>
      {s.label}
    </span>
  );
}

function SourcesList({ sources = [] }) {
  if (!sources.length) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {sources.map(s => (
        <SourceBadge key={s.source} source={s.source} inactive={!s.is_active}/>
      ))}
    </div>
  );
}

function ResultBadge({ result }) {
  if (!result) return null;
  return result === 'accepted' ? <Status kind="good">Accepted</Status> : <Status kind="bad">Rejected</Status>;
}

// ---------------------------------------------------------------------------
// Overview Tab
// ---------------------------------------------------------------------------
function OverviewTab() {
  const { data: stats = {} } = useQuery({
    queryKey: ['radius-stats'],
    queryFn:  () => api.get('/radius/stats'),
    refetchInterval: 15_000,
  });

  const { data: logData = [] } = useQuery({
    queryKey: ['radius-log-recent'],
    queryFn:  () => api.get('/radius/log?limit=15'),
    refetchInterval: 10_000,
  });

  return (
    <div className="flex flex-col gap-5">
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
        {[
          ['Active sessions', stats.active_sessions, 'text-slate-900'],
          ['Accepted (24h)',  stats.accepted_24h,    'text-green-700'],
          ['Rejected (24h)',  stats.rejected_24h,    'text-red-700'],
          ['Pending devices', stats.pending_devices, 'text-amber-700'],
        ].map(([label, value, color]) => (
          <div key={label} className="card px-5 py-4">
            <div className={`text-2xl font-bold ${color}`}>{value ?? '—'}</div>
            <div className="text-sm text-slate-500">{label}</div>
          </div>
        ))}
      </div>

      {/* Recent auth log */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-slate-900">Recent Authenticated Activity</h2>
          <span className="text-xs text-slate-500">auto-refreshes every 10s</span>
        </div>
        <div className="table-card">
          <table>
            <thead>
              <tr>{['Date & time','User / MAC','SSID','Authentication type','Result','Reason'].map(h=>
                <th key={h}>{h}</th>)}</tr>
            </thead>
            <tbody>
              {logData.map(r => (
                <tr key={r.id}>
                  <td className="text-slate-500 whitespace-nowrap">{new Date(r.logged_at).toLocaleString()}</td>
                  <td className="font-mono text-xs text-slate-700">{r.username || r.mac_address || '—'}</td>
                  <td>{r.ssid || '—'}</td>
                  <td className="text-slate-500">{r.auth_type || '—'}</td>
                  <td><ResultBadge result={r.result}/></td>
                  <td className="text-slate-500 truncate max-w-xs">{r.reject_reason || '—'}</td>
                </tr>
              ))}
              {!logData.length && <tr><td colSpan={6} className="text-center text-slate-500">No authentication activity yet</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {/* Architecture diagram / explanation */}
      <div className="card p-5">
        <h2 className="font-semibold text-slate-900 mb-3">IP Address Architecture</h2>
        <div className="grid md:grid-cols-3 gap-4 text-sm text-slate-600">
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="font-semibold text-slate-800 mb-1">Primary Node (real IP)</div>
            <div>DNS · DHCP</div>
            <div className="text-slate-500 mt-1">Always answers DNS independently</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="font-semibold text-slate-800 mb-1">Secondary Node (real IP)</div>
            <div>DNS · DHCP, takes over when the primary stops</div>
            <div className="text-slate-500 mt-1">Also set as fallback RADIUS on switches/APs</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-3">
            <div className="font-semibold text-slate-800 mb-1">VIP (Keepalived VRRP)</div>
            <div>RADIUS · Web UI</div>
            <div className="text-slate-500 mt-1">Floats to standby if primary fails (~2s)</div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// NAS Clients Tab
// ---------------------------------------------------------------------------
const VENDORS = ['unifi','meraki','aruba','ruckus','cisco','other'];
const EMPTY_NAS = { name:'', shortname:'', ip_address:'', shared_secret:'', vendor:'other', description:'', default_vlan:'', coa_port:3799 };

const VENDOR_LABELS = { unifi: 'UniFi', meraki: 'Meraki', aruba: 'Aruba', ruckus: 'Ruckus', cisco: 'Cisco', other: 'Other' };

function newSecret() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  // 224 is the largest multiple of 56 in a byte, so every character is equally likely.
  let out = '';
  while (out.length < 32) {
    for (const b of crypto.getRandomValues(new Uint8Array(64))) {
      if (b < 224 && out.length < 32) out += chars[b % 56];
    }
  }
  return out;
}

function BulkSecretModal({ onClose }) {
  const qc = useQueryClient();
  const [secret, setSecret]   = useState(newSecret);
  const [picked, setPicked]   = useState(null); // null = every vendor
  const [onUnifi, setOnUnifi] = useState(true);
  const [copied, setCopied]   = useState(false);

  const { data: plan, error, isLoading, refetch } = useQuery({
    queryKey: ['radius-secret-change'],
    queryFn:  () => api.get('/radius/nas/secret-change'),
    retry: false, gcTime: 0, refetchOnWindowFocus: false,
  });
  const vendors  = plan?.vendors || [];
  const chosen   = vendors.filter(v => !picked || picked.includes(v.vendor));
  const total    = chosen.reduce((n, v) => n + v.count, 0);
  const hasUnifi = chosen.some(v => v.vendor === 'unifi');
  const push     = hasUnifi && onUnifi;
  const manual   = chosen.filter(v => v.vendor !== 'unifi' || !push).reduce((n, v) => n + v.count, 0);
  const controllers = plan?.controllers || [];
  const blocked  = push && (controllers.some(c => c.error) || !controllers.some(c => c.profiles.length));

  const change = useMutation({
    mutationFn: () => api.post('/radius/nas/secret-change', { vendors: chosen.map(v => v.vendor), secret, update_unifi: push }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['radius-nas'] });
      qc.invalidateQueries({ queryKey: ['radius-unifi-setup'] });
    },
  });

  const toggle = (vendor) => {
    const now = chosen.map(v => v.vendor);
    setPicked(now.includes(vendor) ? now.filter(v => v !== vendor) : [...now, vendor]);
  };
  const copy = () => navigator.clipboard?.writeText(secret).then(() => setCopied(true), () => {});

  const secretBox = (readOnly) => (
    <div className="flex gap-2">
      <input aria-label="New shared secret" className={INPUT + ' font-mono'} value={secret} readOnly={readOnly} autoComplete="off" spellCheck={false}
        onFocus={e=>readOnly && e.target.select()} onChange={e=>{setSecret(e.target.value.trim());setCopied(false)}}/>
      {!readOnly && <button type="button" onClick={()=>{setSecret(newSecret());setCopied(false)}} className="btn-secondary text-sm">Generate</button>}
      {navigator.clipboard && <button type="button" onClick={copy} className="btn-secondary text-sm">{copied ? 'Copied' : 'Copy'}</button>}
    </div>
  );

  if (change.data) {
    const { updated, manual: left, profiles } = change.data;
    return (
      <Modal title="Change shared secret" onClose={onClose}>
        <div className="flex flex-col gap-3 text-sm text-slate-700">
          <p><strong>{updated} NAS clients have the new secret in ClassGuard.</strong> Its RADIUS servers start using it within about a minute.</p>
          {profiles.length > 0 && (
            <p>Also changed on the UniFi controller, which sends it to the equipment: {profiles.map(p=>`${p.profile} (${p.controller})`).join(', ')}.</p>
          )}
          {left.length > 0 && (
            <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-amber-900 flex flex-col gap-2">
              <span>{left.length} still need this secret entered on the equipment. New sign-ins through them fail until then.</span>
              {secretBox(true)}
              <ul className="max-h-48 overflow-y-auto text-xs">
                {left.map(n => <li key={n.ip}>{n.name} <span className="font-mono">{n.ip}</span></li>)}
              </ul>
            </div>
          )}
          <p>Check <strong>Sign-in Log</strong> for new accepted sign-ins in a few minutes.</p>
          <div className="flex justify-end"><button onClick={onClose} className="btn-primary text-sm">Done</button></div>
        </div>
      </Modal>
    );
  }

  return (
    <Modal title="Change shared secret" onClose={onClose}>
      {isLoading && <p className="text-sm text-slate-400">Checking NAS clients and the UniFi controller…</p>}
      {error && <p className="text-sm text-red-700">{error.message} <button onClick={()=>refetch()} className="underline">Retry</button></p>}
      {plan && !vendors.length && <p className="text-sm text-slate-500">There are no NAS clients yet.</p>}
      {plan && vendors.length > 0 && (
        <div className="flex flex-col gap-4 text-sm text-slate-700">
          <fieldset className="flex flex-col gap-1.5">
            <legend className="text-xs font-medium text-slate-600 mb-1">NAS clients to change</legend>
            {vendors.map(v => (
              <label key={v.vendor} className="flex items-center gap-2">
                <input type="checkbox" checked={chosen.includes(v)} onChange={()=>toggle(v.vendor)}/>
                {VENDOR_LABELS[v.vendor] || v.vendor} <span className="text-slate-400">({v.count})</span>
              </label>
            ))}
          </fieldset>

          <div>
            <div className="text-xs font-medium text-slate-600 mb-1">New shared secret</div>
            {secretBox(false)}
            <p className="text-xs text-slate-400 mt-1">{plan.secret_rule}</p>
          </div>

          {hasUnifi && (
            <div className="border border-slate-200 rounded-lg p-3 flex flex-col gap-2">
              <label className="flex items-center gap-2 font-medium">
                <input type="checkbox" checked={onUnifi} onChange={e=>setOnUnifi(e.target.checked)}/>
                Change it on the UniFi controller too
              </label>
              {onUnifi && !controllers.length && <p className="text-xs text-red-700">There is no active UniFi controller under Integrations.</p>}
              {onUnifi && controllers.map(c => (
                <div key={c.name} className="text-xs text-slate-500">
                  <span className="font-medium text-slate-700">{c.name}: </span>
                  {c.error
                    ? <span className="text-red-700">{c.error} <button onClick={()=>refetch()} className="underline">Retry</button></span>
                    : c.profiles.length
                      ? <>changes the RADIUS profile {c.profiles.join(', ')}</>
                      : <span className="text-red-700">no RADIUS profile points at ClassGuard</span>}
                  {c.other_profiles.length > 0 && <div>Not changed, because they use another RADIUS server: {c.other_profiles.join(', ')}</div>}
                </div>
              ))}
            </div>
          )}

          <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-900">
            New Wi-Fi sign-ins can fail for a minute or two while both sides switch over.
            {manual > 0 && <> <strong>{manual} of these need the secret entered on the equipment by hand</strong>, and sign-ins through them fail until that's done. You can do one vendor at a time, and you'll get a list.</>}
          </div>

          {change.error && <p className="text-red-700" role="alert">{change.error.message}</p>}
          <div className="flex justify-end gap-2">
            <button onClick={onClose} className="btn-secondary text-sm">Cancel</button>
            <button onClick={()=>change.mutate()} disabled={!total || !secret || blocked || change.isPending} className="btn-primary text-sm disabled:opacity-50">
              {change.isPending ? 'Changing…' : `Change ${total} NAS clients`}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

function NasTab() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [bulk, setBulk]   = useState(false);
  const [modal, setModal] = useState(null);
  const [form, setForm]   = useState(EMPTY_NAS);

  const { data: nas = [] } = useQuery({ queryKey: ['radius-nas'], queryFn: () => api.get('/radius/nas') });

  const add = useMutation({
    mutationFn: () => api.post('/radius/nas', form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-nas']}); setModal(null); },
  });
  const upd = useMutation({
    mutationFn: () => api.put(`/radius/nas/${modal?.id}`, form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-nas']}); setModal(null); },
  });
  const del = useMutation({
    mutationFn: id => api.delete(`/radius/nas/${id}`),
    onSuccess: () => qc.invalidateQueries({queryKey:['radius-nas']}),
  });

  const f = (k, v) => setForm(p => ({...p, [k]: v}));

  // Called as a function: as a component it would be a new type on every
  // render, and the field being typed in would lose focus.
  const NasForm = () => (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Name" hint="e.g. Main Office Switch">
          <input className={INPUT} value={form.name} onChange={e=>f('name',e.target.value)} placeholder="Core-Switch-01"/>
        </Field>
        <Field label="Short name" hint="no spaces">
          <input className={INPUT} value={form.shortname} onChange={e=>f('shortname',e.target.value)} placeholder="core-sw-01"/>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="IP Address">
          <input className={INPUT} value={form.ip_address} onChange={e=>f('ip_address',e.target.value)} placeholder="192.168.1.1"/>
        </Field>
        <Field label="Vendor">
          <select className={SELECT} value={form.vendor} onChange={e=>f('vendor',e.target.value)}>
            {VENDORS.map(v=><option key={v} value={v}>{v}</option>)}
          </select>
        </Field>
      </div>
      <Field label="Shared secret" hint="must match switch/AP RADIUS config">
        <input type="password" className={INPUT} value={form.shared_secret} onChange={e=>f('shared_secret',e.target.value)} placeholder="••••••••"/>
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Default VLAN" hint="optional">
          <input type="number" className={INPUT} value={form.default_vlan} onChange={e=>f('default_vlan',e.target.value)} placeholder="10"/>
        </Field>
        <Field label="Disconnect port" hint="UDP, usually 3799">
          <input type="number" min="1" max="65535" className={INPUT} value={form.coa_port} onChange={e=>f('coa_port',e.target.value)} placeholder="3799"/>
        </Field>
      </div>
      <Field label="Description" hint="optional">
        <input className={INPUT} value={form.description} onChange={e=>f('description',e.target.value)}/>
      </Field>

      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-800 mt-1">
        <strong>Switch/access point configuration tip:</strong> Set primary RADIUS = VIP address · Set secondary RADIUS = Secondary node real IP · Timeout = 5s · 3 retries. This gives sub-5s failover without relying solely on Keepalived.
      </div>

      <div className="flex justify-end gap-2 mt-2">
        <button onClick={()=>setModal(null)} className="btn-secondary text-sm">Cancel</button>
        <button onClick={()=>modal==='add'?add.mutate():upd.mutate()} disabled={add.isPending||upd.isPending} className="btn-primary text-sm">
          {add.isPending||upd.isPending?'Saving…':'Save'}
        </button>
      </div>
    </div>
  );

  return (
    <>
      <SectionHeader title="NAS Clients" actions={<>
        {can('radius_secrets.edit') && nas.length > 0 && (
          <button onClick={()=>setBulk(true)} className="btn-secondary">Change Shared Secret</button>
        )}
        <button onClick={()=>{setForm(EMPTY_NAS);setModal('add')}} className="btn-primary">Add NAS Client</button>
      </>}>The access points and switches that ask ClassGuard.</SectionHeader>
      <div className="table-card">
        <table>
          <thead>
            <tr>{['Name','IP Address','Vendor','Default VLAN','Status',''].map(h=><th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {nas.map(n=>(
              <tr key={n.id}>
                <td>
                  <div className="font-medium text-slate-800">{n.name}</div>
                  <div className="text-xs text-slate-400">{n.shortname}</div>
                </td>
                <td className="font-mono text-xs">{n.ip_address}</td>
                <td className="capitalize text-slate-500">{n.vendor}</td>
                <td className="text-slate-500">{n.default_vlan || '—'}</td>
                <td>
                  {n.is_active ? <Status kind="good">Active</Status> : <Status kind="off">Inactive</Status>}
                </td>
                <td className="text-right">
                  <RowMenu label={n.name} items={[
                    { label: 'Edit', onClick: () => { setForm({...n,shared_secret:''}); setModal(n); } },
                    { label: 'Remove', danger: true, onClick: async () => {
                      if (await ask({ title: `Remove ${n.name}?`, text: 'Wi-Fi and network sign-ins through it stop working.', action: 'Remove' })) del.mutate(n.id);
                    } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!nas.length && <tr><td colSpan={6} className="text-center text-slate-500">No NAS clients yet — add your switches and access points</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && <Modal title={modal==='add'?'Add NAS Client':'Edit NAS Client'} onClose={()=>setModal(null)}>{NasForm()}</Modal>}
      {bulk && <BulkSecretModal onClose={()=>setBulk(false)}/>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Devices (NAC) Tab
// ---------------------------------------------------------------------------
const DEVICE_TYPES = ['laptop','desktop','phone','tablet','chromebook','printer','tv','ap','switch','server','other'];
const EMPTY_DEVICE = { mac_address:'', device_name:'', device_type:'other', status:'approved', assigned_vlan:'', notes:'' };

function DevicesTab() {
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('');
  const [sourceFilter, setSourceFilter] = useState('');
  const [typeFilter, setTypeFilter]     = useState('');
  const [search, setSearch]             = useState('');
  const [selected, setSelected]         = useState(new Set());
  const [editModal, setEditModal]       = useState(null);
  const [addModal, setAddModal]         = useState(false);
  const [addForm, setAddForm]           = useState(EMPTY_DEVICE);
  const [syncing, setSyncing]           = useState(false);
  const [filterBulkMsg, setFilterBulkMsg] = useState(null);

  const { data = { devices: [], counts: {}, total: 0 } } = useQuery({
    queryKey: ['radius-devices', statusFilter, sourceFilter, typeFilter, search],
    queryFn:  () => {
      const p = new URLSearchParams({ limit: 200 });
      if (statusFilter) p.set('status', statusFilter);
      if (sourceFilter) p.set('source', sourceFilter);
      if (typeFilter)   p.set('device_type', typeFilter);
      if (search)       p.set('search', search);
      return api.get('/radius/devices?' + p);
    },
    refetchInterval: 20_000,
  });

  const updateDev = useMutation({
    mutationFn: ({ id, ...body }) => api.put(`/radius/devices/${id}`, body),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-devices']}); setEditModal(null); },
  });

  const addDev = useMutation({
    mutationFn: () => api.post('/radius/devices', addForm),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-devices']}); setAddModal(false); setAddForm(EMPTY_DEVICE); },
  });

  const bulk = useMutation({
    mutationFn: status => api.post('/radius/devices/bulk', { ids: [...selected], status }),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-devices']}); setSelected(new Set()); },
  });

  const hasActiveFilter = !!(statusFilter || sourceFilter || typeFilter || search);
  const bulkByFilter = useMutation({
    mutationFn: newStatus => api.post('/radius/devices/bulk-by-filter', {
      status: statusFilter || undefined, source: sourceFilter || undefined,
      device_type: typeFilter || undefined, search: search || undefined, newStatus,
    }),
    onSuccess: (res, newStatus) => {
      qc.invalidateQueries({queryKey:['radius-devices']});
      setFilterBulkMsg(`${res.updated} device(s) set to ${newStatus}`);
    },
  });

  const syncDevices = async () => {
    setSyncing(true);
    try { await api.post('/radius/sync-devices'); }
    finally { setTimeout(()=>{ setSyncing(false); qc.invalidateQueries({queryKey:['radius-devices']}); }, 3000); }
  };

  const toggleSel = id => setSelected(s => { const n=new Set(s); n.has(id)?n.delete(id):n.add(id); return n; });
  const selAll    = () => setSelected(new Set(data.devices.map(d=>d.id)));
  const selNone   = () => setSelected(new Set());

  const c = data.counts || {};
  const total_pending  = parseInt(c.pending  || 0);
  const total_approved = parseInt(c.approved || 0);
  const total_blocked  = parseInt(c.blocked  || 0);

  const EditModal = ({ dev }) => {
    const [form, setForm] = useState({
      status:       dev.status,
      device_name:  dev.device_name || '',
      device_type:  dev.device_type || 'other',
      assigned_vlan: dev.assigned_vlan || '',
      notes:        dev.notes || '',
    });
    const f = (k, v) => setForm(p=>({...p,[k]:v}));
    return (
      <Modal title="Edit Device" onClose={()=>setEditModal(null)}>
        <div className="flex flex-col gap-3">
          <div className="bg-slate-50 rounded-lg p-3 font-mono text-sm text-slate-700">{dev.mac_address}</div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <select className={SELECT} value={form.status} onChange={e=>f('status',e.target.value)}>
                <option value="approved">Approved — allow network access</option>
                <option value="blocked">Blocked — always reject</option>
                <option value="pending">Pending — hold for review</option>
              </select>
            </Field>
            <Field label="Device type">
              <select className={SELECT} value={form.device_type} onChange={e=>f('device_type',e.target.value)}>
                {DEVICE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Device name">
            <input className={INPUT} value={form.device_name} onChange={e=>f('device_name',e.target.value)} placeholder="Lab-MacBook-01"/>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Assigned VLAN" hint="overrides policy">
              <input type="number" className={INPUT} value={form.assigned_vlan} onChange={e=>f('assigned_vlan',e.target.value)} placeholder="20"/>
            </Field>
          </div>
          <Field label="Notes">
            <textarea className={INPUT + ' resize-none'} rows={2} value={form.notes} onChange={e=>f('notes',e.target.value)}
              placeholder="Smart TV in Room 101 — no network access"/>
          </Field>
          {/* Source feed details */}
          {(dev.sources||[]).length > 0 && (
            <div className="bg-slate-50 border border-slate-200 rounded-lg p-3">
              <div className="text-xs font-semibold text-slate-600 mb-2">Data sources for this device</div>
              <div className="space-y-1.5">
                {dev.sources.map(s=>(
                  <div key={s.source} className="flex items-start gap-2 text-xs">
                    <SourceBadge source={s.source} inactive={!s.is_active}/>
                    <div className="flex-1 text-slate-500">
                      {s.source_name && <span className="mr-1">{s.source_name}</span>}
                      {s.source_device_id && <span className="font-mono text-slate-400 mr-1">#{s.source_device_id}</span>}
                      {s.is_active
                        ? <span className="text-green-600">Active · synced {new Date(s.last_synced_at).toLocaleDateString()}</span>
                        : <span className="text-red-500">Removed {s.removed_at ? new Date(s.removed_at).toLocaleDateString() : ''} — device may have been decommissioned or graduated</span>
                      }
                      {s.source_extra?.assigned_to && <span className="ml-1 text-slate-400">({s.source_extra.assigned_to})</span>}
                      {s.source_extra?.annotated_user && <span className="ml-1 text-slate-400">({s.source_extra.annotated_user})</span>}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {form.status === 'blocked' && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3 text-xs text-red-800">
              This device will be rejected at the WiFi level — it cannot connect to any network.
            </div>
          )}
          <div className="flex justify-end gap-2 mt-2">
            <button onClick={()=>setEditModal(null)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={()=>updateDev.mutate({id:dev.id,...form})} disabled={updateDev.isPending} className="btn-primary text-sm">
              {updateDev.isPending?'Saving…':'Save'}
            </button>
          </div>
        </div>
      </Modal>
    );
  };

  // Called as a function, see NasForm.
  const addWindow = () => {
    const f = (k, v) => setAddForm(p=>({...p,[k]:v}));
    return (
      <Modal title="Add Device" onClose={()=>setAddModal(false)}>
        <div className="flex flex-col gap-3">
          <Field label="MAC Address">
            <input className={INPUT} value={addForm.mac_address} onChange={e=>f('mac_address',e.target.value)} placeholder="AA:BB:CC:DD:EE:FF"/>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <select className={SELECT} value={addForm.status} onChange={e=>f('status',e.target.value)}>
                <option value="approved">Approved</option>
                <option value="blocked">Blocked</option>
                <option value="pending">Pending</option>
              </select>
            </Field>
            <Field label="Device type">
              <select className={SELECT} value={addForm.device_type} onChange={e=>f('device_type',e.target.value)}>
                {DEVICE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
              </select>
            </Field>
          </div>
          <Field label="Device name">
            <input className={INPUT} value={addForm.device_name} onChange={e=>f('device_name',e.target.value)}/>
          </Field>
          <Field label="Assigned VLAN" hint="optional">
            <input type="number" className={INPUT} value={addForm.assigned_vlan} onChange={e=>f('assigned_vlan',e.target.value)}/>
          </Field>
          <Field label="Notes" hint="optional">
            <textarea className={INPUT + ' resize-none'} rows={2} value={addForm.notes} onChange={e=>f('notes',e.target.value)}
              placeholder="Smart TV in Library — blocked per IT policy"/>
          </Field>
          <div className="flex justify-end gap-2 mt-2">
            <button onClick={()=>setAddModal(false)} className="btn-secondary text-sm">Cancel</button>
            <button onClick={()=>addDev.mutate()} disabled={addDev.isPending} className="btn-primary text-sm">
              {addDev.isPending?'Adding…':'Add Device'}
            </button>
          </div>
        </div>
      </Modal>
    );
  };

  return (
    <>
      <SectionHeader title="Devices / NAC" actions={<>
        <button onClick={syncDevices} disabled={syncing} className="btn-secondary">{syncing?'Syncing…':'Sync from MDM'}</button>
        <button onClick={()=>setAddModal(true)} className="btn-primary">Add Device</button>
      </>}>Approve or block single devices.</SectionHeader>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <Choice label="Status" value={statusFilter} onChange={setStatusFilter} options={[
          ['', `All ${total_approved+total_blocked+total_pending}`], ['pending', `Pending ${total_pending}`],
          ['approved', `Approved ${total_approved}`], ['blocked', `Blocked ${total_blocked}`],
        ]}/>
        <input type="search" className="input !w-auto flex-1 min-w-44" value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search MAC or name…" aria-label="Search MAC or name"/>
        <select aria-label="Source" className="input !w-auto bg-white" value={sourceFilter} onChange={e=>setSourceFilter(e.target.value)}>
          <option value="">All sources</option>
          {['mosyle','snipeit','google_admin','radius_seen','manual'].map(s=><option key={s} value={s}>{SOURCE_STYLE[s].label}</option>)}
        </select>
        <select aria-label="Category" className="input !w-auto bg-white" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}>
          <option value="">All categories</option>
          {DEVICE_TYPES.map(t=><option key={t} value={t}>{t}</option>)}
        </select>
      </div>

      {/* Bulk actions on selected rows (current page) */}
      {selected.size > 0 && (
        <div className="flex items-center gap-3 mb-3 bg-primary-50 border border-primary-200 rounded-lg px-4 py-2">
          <span className="text-sm font-medium text-primary-800">{selected.size} selected</span>
          <button onClick={()=>bulk.mutate('approved')} className="text-xs text-green-700 hover:underline font-semibold">Approve all</button>
          <button onClick={()=>bulk.mutate('blocked')}  className="text-xs text-red-700 hover:underline font-semibold">Block all</button>
          <button onClick={selNone} className="text-xs text-slate-500 hover:underline ml-auto">Clear selection</button>
        </div>
      )}

      {/* Bulk action across every device matching the filters above, not just this page */}
      {hasActiveFilter && (
        <div className="flex items-center gap-3 mb-3 bg-amber-50 border border-amber-200 rounded-lg px-4 py-2">
          <span className="text-sm font-medium text-amber-800">
            Apply to ALL devices matching this filter ({data.total} total, not just the {data.devices.length} shown)
          </span>
          <button onClick={async ()=>{ if (await ask({ title: `Approve all ${data.total} matching devices?`, action: 'Approve All', danger: false })) bulkByFilter.mutate('approved'); }}
            disabled={bulkByFilter.isPending} className="text-xs text-green-700 hover:underline font-semibold">
            Approve all matching
          </button>
          <button onClick={async ()=>{ if (await ask({ title: `Block all ${data.total} matching devices?`, action: 'Block All', danger: true })) bulkByFilter.mutate('blocked'); }}
            disabled={bulkByFilter.isPending} className="text-xs text-red-700 hover:underline font-semibold">
            Block all matching
          </button>
          {filterBulkMsg && <span className="text-xs text-amber-700 ml-auto">{filterBulkMsg}</span>}
        </div>
      )}

      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th><input type="checkbox" onChange={e=>e.target.checked?selAll():selNone()} checked={selected.size===data.devices.length&&data.devices.length>0}/></th>
              {['MAC Address','Device','Type','Data Sources','Status','Last seen','Authentication',''].map(h=>
                <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {data.devices.map(d=>(
              <tr key={d.id}>
                <td><input type="checkbox" checked={selected.has(d.id)} onChange={()=>toggleSel(d.id)}/></td>
                <td className="font-mono text-xs text-slate-700">{d.mac_address}</td>
                <td>
                  <div className="text-sm font-medium text-slate-800">{d.device_name || '—'}</div>
                  {d.assigned_user_name && <div className="text-xs text-slate-400">{d.assigned_user_name}</div>}
                  {d.notes && <div className="text-xs text-slate-400 italic truncate max-w-xs">{d.notes}</div>}
                </td>
                <td className="text-slate-500 capitalize">{d.device_type}</td>
                <td className="max-w-xs"><SourcesList sources={d.sources||[]}/></td>
                <td><StatusBadge status={d.status}/></td>
                <td className="text-slate-500">
                  {d.last_seen ? new Date(d.last_seen).toLocaleDateString() : '—'}
                </td>
                <td><ResultBadge result={d.last_auth_result}/></td>
                <td>
                  <button onClick={()=>setEditModal(d)} className="font-medium text-primary-700 hover:underline">Edit</button>
                </td>
              </tr>
            ))}
            {!data.devices.length && (
              <tr><td colSpan={9} className="text-center text-slate-500">
                {statusFilter === 'pending' ? 'No pending devices — all devices have been reviewed' : 'No devices yet — click "Sync from MDM" to import from Mosyle, Snipe-IT, and Google Admin'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {editModal && <EditModal dev={editModal}/>}
      {addModal  && addWindow()}
    </>
  );
}

// ---------------------------------------------------------------------------
// Wi-Fi Policies Tab — controls which SSID a user/group can reach and which
// VLAN they land in. A policy with no specific user/group is a "default"
// that applies to anyone authenticating on the matching SSID — the typical
// shape for a BYOD/personal-device SSID where any Google Workspace user
// should be able to connect without being added to a group first.
// ---------------------------------------------------------------------------
const EMPTY_POLICY = { target: 'default', user_id: '', group_id: '', google_ou: '', email_domain: '', ssid: '', vlan: '', can_access: true, priority: 0, notes: '' };

function PolicyModal({ initial, onSave, onCancel, isPending }) {
  const [form, setForm] = useState(initial || EMPTY_POLICY);
  const f = (k, v) => setForm(p => ({ ...p, [k]: v }));
  const [userSearch, setUserSearch] = useState('');

  const { data: users = [] } = useQuery({
    queryKey: ['radius-policy-user-search', userSearch],
    queryFn:  () => api.get(`/users?search=${encodeURIComponent(userSearch)}&limit=20`).then(r => r.users),
    enabled:  form.target === 'user' && userSearch.length > 1,
  });
  const { data: groups = [] } = useQuery({
    queryKey: ['groups'],
    queryFn:  () => api.get('/groups'),
    enabled:  form.target === 'group',
  });
  const { data: ous = [] } = useQuery({
    queryKey: ['radius-ou-list'],
    queryFn:  () => api.get('/radius/ou-list'),
    enabled:  form.target === 'ou',
  });

  const canSave =
    form.target === 'default' ? !!form.ssid :
    form.target === 'domain' ? !!form.ssid && !!form.email_domain :
    form.target === 'ou'    ? !!form.ssid && !!form.google_ou :
    form.target === 'user'  ? !!form.user_id :
    form.target === 'group' ? !!form.group_id : true;

  return (
    <div className="flex flex-col gap-3">
      <Field label="Applies to">
        <select className={SELECT} value={form.target} onChange={e=>f('target', e.target.value)}>
          <option value="default">Anyone (default for this SSID)</option>
          <option value="user">A specific user</option>
          <option value="group">A specific group</option>
          <option value="ou">A Google OU</option>
          <option value="domain">An email domain</option>
        </select>
      </Field>

      {form.target === 'user' && (
        <Field label="User" hint="search by name or email">
          <input className={INPUT} value={userSearch} onChange={e=>setUserSearch(e.target.value)} placeholder="Start typing…"/>
          {(users.length > 0 || form.user_id) && (
            <select className={SELECT + ' mt-1'} value={form.user_id} onChange={e=>f('user_id', e.target.value)}>
              <option value="">Select a user…</option>
              {form.user_id && !users.some(u=>String(u.id)===String(form.user_id)) &&
                <option value={form.user_id}>{form._userLabel || 'Current selection'}</option>}
              {users.map(u=><option key={u.id} value={u.id}>{u.full_name} ({u.email})</option>)}
            </select>
          )}
        </Field>
      )}

      {form.target === 'group' && (
        <Field label="Group">
          <select className={SELECT} value={form.group_id} onChange={e=>f('group_id', e.target.value)}>
            <option value="">Select a group…</option>
            {groups.map(g=><option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          {!groups.length && <p className="text-xs text-amber-600 mt-1">No groups exist yet.</p>}
        </Field>
      )}

      {form.target === 'ou' && (
        <Field label="Google OU" hint="includes all sub-OUs — a policy for /Students also covers /Students/High School">
          <select className={SELECT} value={form.google_ou} onChange={e=>f('google_ou', e.target.value)}>
            <option value="">Select an OU…</option>
            {ous.map(path=><option key={path} value={path}>{path}</option>)}
          </select>
          {!ous.length && <p className="text-xs text-amber-600 mt-1">No OUs synced yet — run a Google Workspace sync first.</p>}
        </Field>
      )}

      {form.target === 'domain' && (
        <Field label="Email domain" hint="exact match on the part after @ — e.g. students.school.org and school.org are treated as different domains">
          <input className={INPUT} value={form.email_domain} onChange={e=>f('email_domain', e.target.value.toLowerCase())} placeholder="students.school.org"/>
        </Field>
      )}

      {form.target === 'default' && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          This applies to <strong>any</strong> authenticated user on the SSID below — an SSID is required so it can't accidentally apply everywhere.
        </p>
      )}

      {form.target === 'domain' && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Applies to <strong>every</strong> account whose email ends in this domain, on the SSID below — checked before ClassGuard even needs to know who the specific user is, so it works whether or not that account is synced into Users yet. An SSID is required so it can't accidentally apply across every network.
        </p>
      )}

      {form.target === 'ou' && (
        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Applies to every account in this OU <strong>or any OU beneath it</strong>, on the SSID below. Only works for accounts synced from Google Admin — an account ClassGuard has never synced has no OU to match, so pair a broad OU allow with a deny default policy on the same SSID. An SSID is required so it can't accidentally apply across every network.
        </p>
      )}

      <Field label="SSID" hint={(form.target === 'default' || form.target === 'domain' || form.target === 'ou') ? 'required' : 'leave blank to apply to all SSIDs'}>
        <input className={INPUT} value={form.ssid} onChange={e=>f('ssid', e.target.value)} placeholder="e.g. SchoolName-BYOD"/>
      </Field>
      <Field label="VLAN" hint="leave blank to use the NAS default VLAN">
        <input className={INPUT} type="number" value={form.vlan} onChange={e=>f('vlan', e.target.value)} placeholder="e.g. 40"/>
      </Field>
      <Field label="Priority" hint="higher evaluated first when multiple policies could match">
        <input className={INPUT} type="number" value={form.priority} onChange={e=>f('priority', e.target.value)}/>
      </Field>
      <Field label="Can access">
        <select className={SELECT} value={form.can_access ? '1' : '0'} onChange={e=>f('can_access', e.target.value==='1')}>
          <option value="1">Allow</option>
          <option value="0">Deny</option>
        </select>
      </Field>
      <Field label="Notes">
        <input className={INPUT} value={form.notes} onChange={e=>f('notes', e.target.value)}/>
      </Field>

      <div className="flex justify-end gap-2 mt-2">
        <button onClick={onCancel} className="btn-secondary text-sm">Cancel</button>
        <button onClick={()=>onSave(form)} disabled={isPending || !canSave} className="btn-primary text-sm">
          {isPending ? 'Saving…' : 'Save'}
        </button>
      </div>
    </div>
  );
}

function PoliciesTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);

  const { data: policies = [] } = useQuery({
    queryKey: ['radius-policies'],
    queryFn:  () => api.get('/radius/policies'),
  });

  const toPayload = form => ({
    user_id:      form.target === 'user'   ? form.user_id     || null : null,
    group_id:     form.target === 'group'  ? form.group_id    || null : null,
    google_ou:    form.target === 'ou'     ? form.google_ou   || null : null,
    email_domain: form.target === 'domain' ? form.email_domain || null : null,
    ssid: form.ssid || null, vlan: form.vlan || null,
    can_access: form.can_access, priority: form.priority || 0, notes: form.notes || null,
  });

  const add = useMutation({
    mutationFn: form => api.post('/radius/policies', toPayload(form)),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-policies']}); setModal(null); },
  });

  const edit = useMutation({
    mutationFn: ({ id, form }) => api.put(`/radius/policies/${id}`, toPayload(form)),
    onSuccess: () => { qc.invalidateQueries({queryKey:['radius-policies']}); setModal(null); },
  });

  // Map a policy row back into the modal's form shape. _userLabel keeps the
  // current user's name visible in the select before any new search runs.
  const toForm = p => ({
    target: p.user_id ? 'user' : p.group_id ? 'group' : p.google_ou ? 'ou' : p.email_domain ? 'domain' : 'default',
    user_id: p.user_id || '', group_id: p.group_id || '', google_ou: p.google_ou || '', email_domain: p.email_domain || '',
    ssid: p.ssid || '', vlan: p.vlan ?? '', can_access: p.can_access, priority: p.priority ?? 0, notes: p.notes || '',
    _userLabel: p.full_name ? `${p.full_name} (${p.email})` : '',
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/radius/policies/${id}`),
    onSuccess: () => qc.invalidateQueries({queryKey:['radius-policies']}),
  });

  const targetLabel = p => p.full_name ? `${p.full_name} (${p.email})` : p.group_name ? `Group: ${p.group_name}` : p.google_ou ? `OU: ${p.google_ou}` : p.email_domain ? `Domain: @${p.email_domain}` : 'Anyone (default)';

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title="Wi-Fi Policies" actions={<button onClick={()=>setModal('add')} className="btn-primary">Add Policy</button>}>
        Who can sign in to which Wi-Fi network, and which VLAN they get.
      </SectionHeader>
      <details className="text-sm text-slate-600">
        <summary className="cursor-pointer font-medium text-primary-700">How policies apply</summary>
        <p className="mt-2 max-w-3xl">
          Controls which SSID a user/group/Google OU/email domain can authenticate on (via username + Google credentials, EAP) and which VLAN they land in.
          An OU rule covers the OU and everything beneath it (e.g. /Students covers /Students/High School/11th Grade) and follows users automatically as Google sync moves them between OUs.
          A domain rule (e.g. deny @students.school.org on the staff SSID) is checked before ClassGuard even needs to know who the
          specific user is, so it works regardless of whether that account is synced into Users.
          Doesn't apply to MAC-based device auth (Devices / NAC) — that's governed by device approval status instead.
        </p>
      </details>
      <div className="table-card">
        <table>
          <thead>
            <tr>{['Applies to','SSID','VLAN','Access','Priority','Notes',''].map(h=><th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {policies.map(p=>(
              <tr key={p.id}>
                <td className="text-slate-800">{targetLabel(p)}</td>
                <td className="font-mono text-xs">{p.ssid || 'All SSIDs'}</td>
                <td className="text-slate-500">{p.vlan ?? '—'}</td>
                <td>
                  {p.can_access ? <Status kind="good">Allow</Status> : <Status kind="bad">Deny</Status>}
                </td>
                <td className="text-slate-500">{p.priority}</td>
                <td className="text-slate-500">{p.notes || '—'}</td>
                <td className="text-right">
                  <RowMenu label={targetLabel(p)} items={[
                    { label: 'Edit', onClick: () => setModal({ mode:'edit', policy:p }) },
                    { label: 'Remove', danger: true, onClick: async () => {
                      if (await ask({ title: 'Remove this Wi-Fi policy?', text: `${targetLabel(p)}, ${p.ssid || 'all SSIDs'}`, action: 'Remove' })) del.mutate(p.id);
                    } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!policies.length && <tr><td colSpan={7} className="text-center text-slate-500">No policies yet — devices authenticate with default VLAN/access</td></tr>}
          </tbody>
        </table>
      </div>
      {modal==='add' && (
        <Modal title="Add Wi-Fi Policy" onClose={()=>setModal(null)}>
          <PolicyModal onSave={form=>add.mutate(form)} onCancel={()=>setModal(null)} isPending={add.isPending}/>
        </Modal>
      )}
      {modal?.mode==='edit' && (
        <Modal title="Edit Wi-Fi Policy" onClose={()=>setModal(null)}>
          <PolicyModal initial={toForm(modal.policy)}
            onSave={form=>edit.mutate({ id: modal.policy.id, form })}
            onCancel={()=>setModal(null)} isPending={edit.isPending}/>
        </Modal>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sign-in Log Tab
// ---------------------------------------------------------------------------
function LogTab() {
  const [resultFilter, setResultFilter] = useState('');
  const [search, setSearch] = useState('');

  const { data: log = [] } = useQuery({
    queryKey: ['radius-log', resultFilter, search],
    queryFn:  () => api.get(`/radius/log?limit=200${resultFilter ? '&result='+resultFilter : ''}${search ? '&search='+encodeURIComponent(search) : ''}`),
    refetchInterval: 10_000,
  });

  return (
    <>
      <SectionHeader title="Sign-In Log">Everyone and everything that tried to join. Refreshes every 10 seconds.</SectionHeader>
      <div className="flex flex-wrap gap-3 mb-4 items-center">
        <Choice label="Result" value={resultFilter} onChange={setResultFilter} options={[['','All'],['accepted','Accepted'],['rejected','Rejected']]}/>
        <input type="search" className="input !w-72" value={search} onChange={e=>setSearch(e.target.value)}
          placeholder="Filter by user or MAC…" aria-label="Filter by user or MAC"/>
      </div>
      <div className="table-card">
        <table>
          <thead>
            <tr>{['Time','User / MAC','NAS IP','SSID','Authentication type','VLAN','Result','Reason'].map(h=>
              <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {log.map(r=>(
              <tr key={r.id}>
                <td className="text-slate-500 whitespace-nowrap">{new Date(r.logged_at).toLocaleString()}</td>
                <td className="font-mono text-xs text-slate-700">{r.username || r.mac_address || '—'}</td>
                <td className="font-mono text-xs text-slate-500">{r.nas_ip || '—'}</td>
                <td>{r.ssid || '—'}</td>
                <td className="text-slate-500">{r.auth_type || '—'}</td>
                <td className="text-slate-500">{r.vlan_assigned || '—'}</td>
                <td><ResultBadge result={r.result}/></td>
                <td className="text-slate-500 max-w-xs truncate">{r.reject_reason || '—'}</td>
              </tr>
            ))}
            {!log.length && <tr><td colSpan={8} className="text-center text-slate-500">No log entries yet</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Sessions Tab — devices connected right now, from RADIUS accounting, with a
// disconnect that goes to the access point or switch itself.
// ---------------------------------------------------------------------------
function SessionsTab() {
  const qc = useQueryClient();
  const [notice, setNotice] = useState(null); // { ok, text, session }

  const { data: sessions = [], isLoading, error } = useQuery({
    queryKey: ['radius-sessions'],
    queryFn:  () => api.get('/radius/sessions'),
    refetchInterval: 15_000,
  });

  const labelFor = s => s.device_name || s.username || s.mac_address || 'device';

  const end = useMutation({
    mutationFn: ({ session, force }) => api.delete(`/radius/sessions/${session.id}${force ? '?force=1' : ''}`),
    onMutate:   () => setNotice(null),
    onSuccess:  (r, { session }) => setNotice({ ok: true, text: `${labelFor(session)}: ${r.message}` }),
    onError:    (e, { session }) => setNotice({
      ok: false, text: `${labelFor(session)}: ${e.message}`, session: e.can_force ? session : null,
    }),
    onSettled:  () => {
      qc.invalidateQueries({ queryKey: ['radius-sessions'] });
      qc.invalidateQueries({ queryKey: ['radius-stats'] });
    },
  });
  const busyId = end.isPending ? end.variables.session.id : null;

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title="Sessions">
        Devices connected now. Disconnecting makes a device sign in again; to keep it off, block it
        under Devices / NAC or change its Wi-Fi policy first.
      </SectionHeader>

      {notice && (
        <div role="status" className={`border rounded-lg p-3 text-sm flex items-start gap-3 ${notice.ok
          ? 'bg-green-50 border-green-200 text-green-800' : 'bg-red-50 border-red-200 text-red-800'}`}>
          <span className="flex-1">{notice.text}</span>
          {notice.session && (
            <button onClick={() => end.mutate({ session: notice.session, force: true })}
              className="text-xs font-semibold underline whitespace-nowrap">
              Remove from list anyway
            </button>
          )}
        </div>
      )}

      <div className="table-card">
        <table>
          <thead>
            <tr>{['Device','User','IP','SSID','NAS IP','Connected since',''].map(h=>
              <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {sessions.map(s=>(
              <tr key={s.id}>
                <td>
                  <div className="text-xs text-slate-700">{s.device_name || '—'}</div>
                  <div className="font-mono text-xs text-slate-400">{s.mac_address || '—'}</div>
                </td>
                <td className="text-slate-700">{s.username || '—'}</td>
                <td className="font-mono text-xs">{s.ip_address || '—'}</td>
                <td className="text-slate-500">{s.ssid || '—'}</td>
                <td className="font-mono text-xs text-slate-500">{s.nas_ip || '—'}</td>
                <td className="text-slate-500 whitespace-nowrap">{new Date(s.started_at).toLocaleString()}</td>
                <td className="text-right">
                  <button onClick={() => end.mutate({ session: s })} disabled={end.isPending}
                    className="font-medium text-red-700 hover:underline disabled:opacity-50 disabled:no-underline whitespace-nowrap">
                    {busyId === s.id ? 'Disconnecting…' : 'Disconnect'}
                  </button>
                </td>
              </tr>
            ))}
            {!sessions.length && (
              <tr><td colSpan={7} className="text-center text-slate-500">
                {isLoading ? 'Loading…' : error ? `Couldn't load sessions: ${error.message}` : 'No active sessions'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// User Devices Tab — every (user, device) pair seen by Wi-Fi user auth:
// which devices has this person connected with, when, and where. Grouped
// from the auth log, so it needs no extra bookkeeping and covers history
// as far back as the log goes. MAC-auth devices are excluded — those live
// on the Devices / NAC tab, keyed by device rather than person.
// ---------------------------------------------------------------------------
const shortTime = t => new Date(t).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' });

function UserDevicesTab() {
  const [search, setSearch] = useState('');

  const { data: rows = [] } = useQuery({
    queryKey: ['radius-user-devices', search],
    queryFn:  () => api.get(`/radius/user-devices${search ? '?search='+encodeURIComponent(search) : ''}`),
    refetchInterval: 30_000,
  });

  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title="User Devices">Every device each person has joined Wi-Fi with.</SectionHeader>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <input type="search" className="input !w-72" value={search} onChange={e=>setSearch(e.target.value)}
          placeholder="Filter by user or MAC…" aria-label="Filter by user or MAC"/>
        <p className="flex-1 min-w-64 text-xs text-slate-500">
          From the sign-in log. Personal devices use a different random MAC address for each SSID, so one
          phone can be listed once per network.
        </p>
      </div>
      <div className="table-card">
        <table>
          <thead>
            <tr>{['User','Device MAC','SSIDs','Last VLAN','Accepted','Rejected','First seen','Last seen'].map(h=>
              <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map(r=>(
              <tr key={`${r.username}|${r.mac_address}`}>
                <td className="text-slate-700">{r.username}</td>
                <td className="font-mono text-xs">{r.mac_address}</td>
                <td className="text-slate-500">{(r.ssids || []).join(', ') || '—'}</td>
                <td className="text-slate-500">{r.last_vlan ?? '—'}</td>
                <td className="text-green-700">{r.accepts}</td>
                <td className="text-red-600">{r.rejects}</td>
                <td className="text-slate-500 whitespace-nowrap">{shortTime(r.first_seen)}</td>
                <td className="text-slate-500 whitespace-nowrap">{shortTime(r.last_seen)}</td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={8} className="text-center text-slate-500">No user authentications logged yet</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// High Availability Tab
// ---------------------------------------------------------------------------
function HaConfigTab() {
  const qc = useQueryClient();
  const [haForm, setHaForm] = useState(null);

  const { data: ha = {} } = useQuery({
    queryKey: ['radius-ha'],
    queryFn:  () => api.get('/radius/ha'),
    onSuccess: d => { if (!haForm) setHaForm(d); },
  });

  const saveHa = useMutation({
    mutationFn: () => api.put('/radius/ha', haForm || ha),
    onSuccess: () => qc.invalidateQueries({queryKey:['radius-ha']}),
  });

  const cfg = haForm || ha;
  const set = (k, v) => setHaForm(p => ({...(p||ha),[k]:v}));

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="High Availability">The address the access points and switches use, shared by your servers.</SectionHeader>
      {/* VRRP config */}
      <div className="card p-5">
        <h3 className="font-semibold text-slate-900 mb-1">VRRP / Keepalived — Virtual IP Configuration</h3>
        <p className="text-xs text-slate-500 mb-4">
          This VIP is shared with the ClassGuard web UI — it can also be configured from{' '}
          <a href="/admin/ha" className="text-primary-600 underline">High Availability</a>, including failover health checks.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <Field label="Virtual IP Address (VIP)" hint="shared between nodes">
            <input className={INPUT} value={cfg.vip_address||''} onChange={e=>set('vip_address',e.target.value)} placeholder="10.0.0.10"/>
          </Field>
          <Field label="Subnet prefix length">
            <input type="number" className={INPUT} value={cfg.vip_prefix_len||24} onChange={e=>set('vip_prefix_len',parseInt(e.target.value))} min={1} max={32}/>
          </Field>
          <Field label="Network interface" hint="on every node">
            <input className={INPUT} value={cfg.vip_interface||'eth0'} onChange={e=>set('vip_interface',e.target.value)}/>
          </Field>
          <Field label="VRRP instance name">
            <input className={INPUT} value={cfg.vrrp_instance_name||'CLASSGUARD_APPS'} onChange={e=>set('vrrp_instance_name',e.target.value)}/>
          </Field>
          <Field label="Virtual Router ID" hint="51–254, unique per VIP">
            <input type="number" className={INPUT} value={cfg.vrrp_virtual_router_id||51} onChange={e=>set('vrrp_virtual_router_id',parseInt(e.target.value))} min={1} max={255}/>
          </Field>
          <Field label="VRRP authentication password" hint={ha.vrrp_auth_password_set ? 'set — leave blank to keep' : undefined}>
            <input type="password" className={INPUT} value={cfg.vrrp_auth_password||''} onChange={e=>set('vrrp_auth_password',e.target.value)} placeholder={ha.vrrp_auth_password_set ? '••••••••' : ''}/>
          </Field>
        </div>
        <div className="mt-4 pt-4 border-t border-slate-100">
          <FailoverPriorityList />
        </div>
        <div className="flex justify-end mt-4">
          <button onClick={()=>saveHa.mutate()} disabled={saveHa.isPending} className="btn-primary text-sm">
            {saveHa.isPending?'Saving…':'Save VIP Configuration'}
          </button>
        </div>
      </div>

      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-xs text-blue-800">
        Looking for Google Secure LDAP setup? It moved to{' '}
        <a href="/admin/integrations/google/secure-ldap" className="underline font-medium">Integrations → Google Workspace → Secure LDAP</a>{' '}
        — it's a Workspace-level credential other features can use too, not a RADIUS-specific one.
      </div>


      {/* Android / WiFi profile guide */}
      <div className="card p-5">
        <h3 className="font-semibold text-slate-900 mb-1">Android Device Configuration</h3>
        <p className="text-xs text-slate-500 mb-3">iPhones auto-negotiate EAP-TTLS. Android requires explicit configuration — push a WiFi profile via Google Admin for managed devices, or share these manual settings for BYOD.</p>
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-slate-50 rounded-lg p-4 text-xs space-y-2 font-mono">
            <div className="font-sans font-semibold text-slate-700 text-sm mb-2">Managed Android (Google Admin → Devices → Networks → WiFi)</div>
            <div><span className="text-slate-500">EAP method:</span> TTLS</div>
            <div><span className="text-slate-500">Phase 2 authentication:</span> PAP</div>
            <div><span className="text-slate-500">CA certificate:</span> (upload your FreeRADIUS server.crt)</div>
            <div><span className="text-slate-500">Domain:</span> your school domain</div>
            <div><span className="text-slate-500">Identity:</span> {'${USER_EMAIL}'}</div>
            <div><span className="text-slate-500">Anonymous identity:</span> anonymous</div>
          </div>
          <div className="bg-slate-50 rounded-lg p-4 text-xs space-y-2">
            <div className="font-semibold text-slate-700 text-sm mb-2">BYOD Android (manual steps)</div>
            <ol className="list-decimal list-inside space-y-1 text-slate-600">
              <li>Settings → WiFi → (hold SSID) → Modify network</li>
              <li>Show advanced options → EAP method: TTLS</li>
              <li>Phase 2 authentication: PAP</li>
              <li>CA certificate: Use system certificates (or install your certificate)</li>
              <li>Domain / Online certificate status: your server hostname</li>
              <li>Identity: full email (user@school.edu)</li>
              <li>Password: Google Workspace password</li>
            </ol>
            <div className="text-slate-400 mt-2">No MSCHAPv2 needed — PAP inside TLS is fully compatible with Google passwords.</div>
          </div>
        </div>
      </div>

      <p className="text-xs text-slate-500 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
        FreeRADIUS and Keepalived configs are auto-generated from the settings above and applied on each node by the update-watcher every minute — no manual steps needed.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// UniFi Setup Tab
// Wires ClassGuard into the UniFi controller as its RADIUS server: one
// "ClassGuard" RADIUS profile shared by every WLAN, then per-WLAN switches
// for 802.1X (BYOD) or PSK + MAC auth (corporate NAC). All buttons push a
// change to the live controller immediately, so each asks first.
// ---------------------------------------------------------------------------
const MAC_FORMAT_LABELS = {
  none_lower:   'aabbccddeeff',
  hyphen_lower: 'aa-bb-cc-dd-ee-ff',
  colon_lower:  'aa:bb:cc:dd:ee:ff',
  none_upper:   'AABBCCDDEEFF',
  hyphen_upper: 'AA-BB-CC-DD-EE-FF',
  colon_upper:  'AA:BB:CC:DD:EE:FF',
};

function SecurityBadge({ security }) {
  const map = {
    wpaeap: { cls: 'bg-indigo-100 text-indigo-700', label: '802.1X (Enterprise)' },
    wpapsk: { cls: 'bg-slate-100 text-slate-600',   label: 'WPA-PSK' },
    open:   { cls: 'bg-amber-100 text-amber-700',   label: 'Open' },
  };
  const s = map[security] || { cls: 'bg-slate-100 text-slate-500', label: security };
  return <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${s.cls}`}>{s.label}</span>;
}

function UnifiTab() {
  return (
    <>
      <SectionHeader title="UniFi Setup">Makes ClassGuard the RADIUS server of your UniFi networks.</SectionHeader>
      <UnifiSetup/>
    </>
  );
}

function UnifiSetup() {
  const qc = useQueryClient();
  const [macFormat, setMacFormat] = useState('none_lower');
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ['radius-unifi-setup'],
    queryFn:  () => api.get('/radius/unifi/setup'),
    retry: false,
    staleTime: 30_000,
  });

  const invalidate = () => qc.invalidateQueries({queryKey:['radius-unifi-setup']});
  const profileMut = useMutation({
    mutationFn: () => api.post('/radius/unifi/profile', {}),
    onSuccess: invalidate,
  });
  const wlanMut = useMutation({
    mutationFn: ({ id, action }) => api.put(`/radius/unifi/wlans/${id}`, { action, mac_format: macFormat }),
    onSuccess: invalidate,
  });

  if (isLoading) return <p className="text-sm text-slate-400">Contacting UniFi controller…</p>;
  if (error) return (
    <div className="bg-red-50 border border-red-200 rounded-xl p-4 text-sm text-red-700">
      {error.message || 'Could not reach the UniFi controller'}
      <button onClick={()=>refetch()} className="ml-3 underline">Retry</button>
    </div>
  );
  if (!data.configured) return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
      No active UniFi controller — add one under Admin → Integrations → Network first.
    </div>
  );

  const cg = data.classguard_profile;
  const anyMutErr = profileMut.error || wlanMut.error;

  // Districts typically have one WLAN entry per building/AP-group sharing the
  // same SSID name — group them so "Devices ×8" reads as one network.
  const groups = [];
  for (const w of data.wlans) {
    const g = groups.find(g => g.name === w.name);
    if (g) g.wlans.push(w); else groups.push({ name: w.name, wlans: [w] });
  }

  const applyAll = async (wlans, action, label) => {
    if (!await ask({ title: `${label} for all ${wlans.length} "${wlans[0].name}" WLANs?`, text: 'This pushes to the UniFi controller immediately.', action: 'Push to UniFi', danger: false })) return;
    for (const w of wlans) await wlanMut.mutateAsync({ id: w._id, action });
  };

  return (
    <div className="flex flex-col gap-4">
      {anyMutErr && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-sm text-red-700">
          {anyMutErr.message}
        </div>
      )}

      {/* RADIUS profile card */}
      <div className="bg-white rounded-xl border border-slate-200 p-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold text-slate-900 text-sm">ClassGuard RADIUS profile</h3>
            <p className="text-xs text-slate-500 mt-1">
              One profile serves both networks — BYOD WLANs use it for 802.1X, corporate WLANs for MAC authentication.
              Authentication and accounting point at the RADIUS virtual IP <span className="font-mono">{data.radius_server.ip || 'not set'}</span> with
              the shared NAS secret{data.radius_server.secret_set ? '' : ' (NOT SET — fix in High Availability first)'}.
            </p>
            {cg ? (
              <div className="mt-2 text-xs text-slate-600 flex flex-wrap gap-3">
                <span>Authentication: <span className="font-mono">{cg.auth_servers.map(s=>`${s.ip}:${s.port}`).join(', ') || '—'}</span></span>
                <span>Accounting: {cg.accounting_enabled ? 'on' : 'off'}</span>
                <span>RADIUS-assigned VLAN: {cg.vlan_enabled ? cg.vlan_wlan_mode : 'disabled'}</span>
              </div>
            ) : (
              <p className="mt-2 text-xs text-amber-700">Profile doesn't exist in the controller yet.</p>
            )}
          </div>
          <button
            onClick={async ()=>{ if (await ask({ title: `${cg ? 'Update' : 'Create'} the "ClassGuard" RADIUS profile?`, text: 'This changes the UniFi controller immediately.', action: cg ? 'Update Profile' : 'Create Profile', danger: false })) profileMut.mutate(); }}
            disabled={profileMut.isPending || !data.radius_server.ip || !data.radius_server.secret_set}
            className="btn-primary flex-shrink-0 disabled:opacity-50">
            {profileMut.isPending ? 'Pushing…' : cg ? 'Update profile' : 'Create profile'}
          </button>
        </div>
      </div>

      {/* How VLANs behave */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 text-sm text-blue-800">
        <strong>How VLANs behave:</strong> the profile is created with RADIUS-assigned VLAN set to <em>optional</em> —
        when a Wi-Fi Policy assigns a VLAN (BYOD), the client lands on it at every building, so their subnet follows them.
        When ClassGuard sends no VLAN (corporate MAC authentication), the client stays on the WLAN's own per-building network,
        so a device moving between buildings picks up that building's corporate subnet automatically.
      </div>

      {/* MAC format */}
      <div className="bg-white rounded-xl border border-slate-200 p-4 flex items-center gap-3">
        <div className="flex-1">
          <h3 className="font-semibold text-slate-900 text-sm">MAC Address Format</h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Applied when enabling MAC authentication below. ClassGuard accepts every format, so this only affects how MACs look in controller logs.
          </p>
        </div>
        <div className="w-56 flex-shrink-0">
          <select className={SELECT + ' font-mono'} value={macFormat} onChange={e=>setMacFormat(e.target.value)}>
            {(data.mac_formats || Object.keys(MAC_FORMAT_LABELS)).map(f=>(
              <option key={f} value={f}>{MAC_FORMAT_LABELS[f] || f}</option>
            ))}
          </select>
        </div>
      </div>

      {/* WLANs */}
      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th>WLAN</th>
              <th>Security</th>
              <th>MAC authentication</th>
              <th>RADIUS profile</th>
              <th className="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {groups.map(g => g.wlans.map((w, i) => (
              <tr key={w._id} className={`border-t border-slate-100 ${!w.enabled ? 'opacity-40' : ''}`}>
                <td className="font-medium text-slate-800">
                  {i === 0 ? g.name : <span className="text-slate-300 pl-3">└</span>}
                  {i === 0 && g.wlans.length > 1 && <span className="ml-2 text-xs text-slate-400">×{g.wlans.length} (per building)</span>}
                  {!w.enabled && <span className="ml-2 text-xs text-slate-400">disabled</span>}
                </td>
                <td><SecurityBadge security={w.security}/></td>
                <td>
                  {w.macauth_enabled
                    ? <span className="text-green-700 font-semibold">on <span className="font-mono font-normal text-slate-400">({MAC_FORMAT_LABELS[w.radius_mac_auth_format] || w.radius_mac_auth_format})</span></span>
                    : <span className="text-slate-400">off</span>}
                </td>
                <td>
                  {w.uses_classguard
                    ? <span className="text-green-700 font-semibold">ClassGuard</span>
                    : w.radiusprofile_id
                      ? <span className="text-slate-500">{(data.other_profiles.find(p=>p._id===w.radiusprofile_id)||{}).name || 'other'}</span>
                      : <span className="text-slate-400">—</span>}
                </td>
                <td className="text-right whitespace-nowrap">
                  {w.security === 'wpapsk' && !w.macauth_enabled && (
                    <button disabled={!cg || wlanMut.isPending}
                      onClick={async ()=>{ if (i === 0 && g.wlans.length > 1) { applyAll(g.wlans.filter(x=>x.security==='wpapsk' && !x.macauth_enabled), 'enable_macauth', 'Enable MAC authentication'); } else if (await ask({ title: `Enable MAC authentication on "${w.name}"?`, text: 'Unapproved devices will be kicked off this WLAN.', action: 'Enable' })) wlanMut.mutate({ id: w._id, action: 'enable_macauth' }); }}
                      className="text-xs font-medium text-primary-700 hover:underline disabled:opacity-40 disabled:no-underline mr-3"
                      title={!cg ? 'Create the ClassGuard profile first' : undefined}>
                      {i === 0 && g.wlans.length > 1 ? 'Add MAC authentication (all)' : 'Add MAC authentication'}
                    </button>
                  )}
                  {w.macauth_enabled && (
                    <button disabled={wlanMut.isPending}
                      onClick={async ()=>{ if (await ask({ title: `Disable MAC authentication on "${w.name}"?`, action: 'Disable' })) wlanMut.mutate({ id: w._id, action: 'disable_macauth' }); }}
                      className="text-xs font-medium text-red-600 hover:underline disabled:opacity-40 mr-3">
                      Remove MAC authentication
                    </button>
                  )}
                  {w.security === 'wpaeap' && !w.uses_classguard && (
                    <button disabled={!cg || wlanMut.isPending}
                      onClick={async ()=>{ if (i === 0 && g.wlans.length > 1) { applyAll(g.wlans.filter(x=>x.security==='wpaeap' && !x.uses_classguard), 'enable_byod', 'Point 802.1X at ClassGuard'); } else if (await ask({ title: `Point "${w.name}" 802.1X at ClassGuard?`, text: 'Every client on it will re-authenticate against ClassGuard.', action: 'Use ClassGuard', danger: false })) wlanMut.mutate({ id: w._id, action: 'enable_byod' }); }}
                      className="text-xs font-medium text-primary-700 hover:underline disabled:opacity-40 disabled:no-underline"
                      title={!cg ? 'Create the ClassGuard profile first' : undefined}>
                      {i === 0 && g.wlans.length > 1 ? 'Use ClassGuard (all)' : 'Use ClassGuard'}
                    </button>
                  )}
                </td>
              </tr>
            )))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Certificates Tab
// Wi-Fi sign-in for school devices with their own certificate (EAP-TLS).
// ---------------------------------------------------------------------------
function CertificatesTab() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const canEdit = user?.role === 'superadmin';
  const [ssid, setSsid] = useState(null);
  const [confirmReplace, setConfirmReplace] = useState(false);

  const { data: cfg, error: loadError } = useQuery({
    queryKey: ['radius-certificates'],
    queryFn:  () => api.get('/radius/certificates'),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: ['radius-certificates'] });

  const createCa = useMutation({
    mutationFn: (replace) => api.post('/radius/certificates/generate-ca', { replace }),
    onSuccess: () => { setConfirmReplace(false); refresh(); },
  });
  const save = useMutation({
    mutationFn: (body) => api.put('/radius/certificates', body),
    onSuccess: () => { setSsid(null); refresh(); },
  });
  const download = useMutation({
    mutationFn: () => downloadFile('/radius/certificates/profile', 'classguard-wifi.mobileconfig'),
  });

  if (loadError) return <p className="text-sm text-red-600">{loadError.message}</p>;
  if (!cfg) return <p className="text-sm text-slate-400">Loading…</p>;

  const error = createCa.error || save.error || download.error;
  const ssidValue = ssid ?? cfg.ssid ?? '';
  const ready = cfg.ca_info && cfg.ssid && cfg.server_name;
  const card = 'card p-5';

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="Certificates">Wi-Fi sign-in for school devices with their own certificate.</SectionHeader>
      <div className={card}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="font-semibold text-slate-900">Certificate sign-in for school devices</h3>
            <p className="text-sm text-slate-500 mt-1">
              Each managed Mac or iPad joins Wi-Fi with its own certificate, so nobody types a password and
              there is no shared one to leak. Only devices that are approved in Devices / NAC can connect,
              and blocking a device there stops its certificate from working. Google sign-in and MAC
              address sign-in keep working as before.
            </p>
          </div>
          {cfg.enabled ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}
        </div>
        {!canEdit && <p className="text-xs text-slate-500 mt-3">Only super admins can change these settings.</p>}
        {error && <p className="text-sm text-red-600 mt-3">{error.message}</p>}
      </div>

      <div className={card}>
        <h3 className="font-semibold text-slate-900 mb-1">1. Certificate authority</h3>
        {cfg.ca_info ? (
          <>
            <p className="text-sm text-slate-600">
              {cfg.ca_info.subject}, valid until {new Date(cfg.ca_info.notAfter).toLocaleDateString()}.
            </p>
            <p className="text-xs text-slate-400 font-mono break-all mt-1">SHA-256 {cfg.ca_info.fingerprint}</p>
            {canEdit && (confirmReplace ? (
              <div className="mt-3 bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800">
                <p className="mb-2">
                  Every device that signs in with a certificate loses Wi-Fi until it gets the new profile
                  over another network. This can't be undone.
                </p>
                <div className="flex gap-2">
                  <button className="btn-danger text-sm" disabled={createCa.isPending} onClick={() => createCa.mutate(true)}>
                    {createCa.isPending ? 'Replacing…' : 'Replace it'}
                  </button>
                  <button className="btn-secondary text-sm" onClick={() => setConfirmReplace(false)}>Cancel</button>
                </div>
              </div>
            ) : (
              <button className="text-xs text-red-600 hover:underline mt-3" onClick={() => setConfirmReplace(true)}>
                Replace the certificate authority…
              </button>
            ))}
          </>
        ) : (
          <>
            <p className="text-sm text-slate-500 mb-3">
              ClassGuard uses this to issue the device certificates. It is separate from the VPN's.
            </p>
            {canEdit && (
              <button className="btn-primary text-sm" disabled={createCa.isPending} onClick={() => createCa.mutate(false)}>
                {createCa.isPending ? 'Creating…' : 'Create certificate authority'}
              </button>
            )}
          </>
        )}
      </div>

      <div className={card}>
        <h3 className="font-semibold text-slate-900 mb-3">2. Wi-Fi network</h3>
        <div className="flex items-end gap-2 max-w-md">
          <Field label="Network name (SSID)" hint="exactly as devices see it">
            <input className={INPUT} value={ssidValue} maxLength={32} disabled={!canEdit}
              onChange={e => setSsid(e.target.value)} />
          </Field>
          {canEdit && (
            <button className="btn-secondary text-sm" disabled={save.isPending || ssid === null || ssid === (cfg.ssid ?? '')}
              onClick={() => save.mutate({ ssid })}>Save</button>
          )}
        </div>
        <p className="text-xs text-slate-500 mt-2">
          It must use WPA2 or WPA3 Enterprise with ClassGuard as its RADIUS server. The Google sign-in
          network from UniFi Setup works for this too.
        </p>
        <p className={`text-xs mt-2 ${cfg.server_name ? 'text-slate-500' : 'text-amber-700'}`}>
          {cfg.server_name
            ? <>Devices enroll at, and check for, <span className="font-mono">{cfg.server_name}</span>. They need to reach it over another network the first time.</>
            : "Set up HTTPS with a Let's Encrypt certificate first. Devices use it to check that they are talking to your server."}
        </p>
      </div>

      {canEdit && (
        <div className={card}>
          <h3 className="font-semibold text-slate-900 mb-1">3. Turn it on and install the profile</h3>
          <ol className="list-decimal list-inside text-sm text-slate-600 space-y-1 mb-4">
            <li>Turn it on. The RADIUS servers pick this up within about a minute.</li>
            <li>Download the profile and add it to your MDM. In Mosyle, use Certificate / Custom Profiles, with System as the profile scope.</li>
            <li>Assign it to one test device. Check that it appears below and connects before assigning it to more.</li>
          </ol>
          <div className="flex gap-2">
            <button className={cfg.enabled ? 'btn-secondary text-sm' : 'btn-primary text-sm'}
              disabled={save.isPending || (!cfg.enabled && !ready)}
              onClick={() => save.mutate({ enabled: !cfg.enabled })}>
              {cfg.enabled ? 'Turn off' : 'Turn on'}
            </button>
            <button className="btn-secondary text-sm" disabled={!ready || download.isPending} onClick={() => download.mutate()}>
              Download Apple profile
            </button>
          </div>
          <p className="text-xs text-slate-500 mt-3">
            Keep the profile private. It contains the code that lets a device ask for a certificate.
          </p>
          {cfg.scep_challenge && cfg.scep_url && (
            <details className="mt-3 text-xs text-slate-600">
              <summary className="cursor-pointer text-primary-600">Setting it up by hand, or for other kinds of devices</summary>
              <div className="bg-slate-50 rounded-lg p-3 mt-2 space-y-1 font-mono break-all">
                <div>SCEP URL: {cfg.scep_url}</div>
                <div>Challenge: {cfg.scep_challenge}</div>
                <div>Subject: CN=%SerialNumber% (Mosyle fills in the serial number)</div>
                <div>Key: RSA, 2048 bits</div>
                <div>Wi-Fi: EAP-TLS, server name {cfg.server_name}</div>
              </div>
              <p className="mt-2">
                Chromebooks can't use a SCEP address directly. They need Google's Cloud Certificate
                Connector, which runs on a Windows computer on your network.
              </p>
            </details>
          )}
        </div>
      )}

      <div>
        <h3 className="font-semibold text-slate-900 mb-1">Certificate requests</h3>
        <p className="text-xs text-slate-500 mb-3">
          {cfg.devices_issued} {cfg.devices_issued === 1 ? 'device has' : 'devices have'} been issued a
          certificate. A new one is normal after a device is wiped. Several for one device that wasn't
          can mean that something else is using its serial number.
        </p>
        <div className="table-card">
          <table>
            <thead><tr>
              <th>Time</th><th>Device</th><th>Serial number</th>
              <th>Result</th><th>Issued so far</th>
            </tr></thead>
            <tbody>
              {cfg.requests.map(r => (
                <tr key={r.id}>
                  <td className="whitespace-nowrap text-slate-500">{new Date(r.created_at).toLocaleString()}</td>
                  <td>{r.device_name || '—'} {r.device_status && <StatusBadge status={r.device_status}/>}</td>
                  <td className="font-mono text-xs">{r.serial_number}</td>
                  <td>{r.result === 'issued'
                    ? <span className="text-green-700">Issued</span>
                    : <span className="text-red-700">Refused: {r.reason}</span>}</td>
                  <td>{r.issued_count}</td>
                </tr>
              ))}
              {!cfg.requests.length && <tr><td colSpan={5} className="text-center text-slate-500">No requests yet</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

const PAGES = [
  ['Activity', [
    ['overview', 'Overview', OverviewTab], ['sessions', 'Sessions', SessionsTab],
    ['sign-in-log', 'Sign-In Log', LogTab], ['user-devices', 'User Devices', UserDevicesTab],
  ]],
  ['Access', [
    ['devices', 'Devices / NAC', DevicesTab], ['policies', 'Wi-Fi Policies', PoliciesTab], ['nas-clients', 'NAS Clients', NasTab],
  ]],
  ['Setup', [
    ['unifi', 'UniFi Setup', UnifiTab], ['certificates', 'Certificates', CertificatesTab], ['high-availability', 'High Availability', HaConfigTab],
  ]],
];
const address = key => (key === 'overview' ? '/admin/radius' : `/admin/radius/${key}`);

export default function RadiusPage({ page }) {
  const [, , Page] = PAGES.flatMap(([, pages]) => pages).find(([key]) => key === page);
  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="RADIUS / NAC">Wi-Fi sign-in, which devices may join, and automatic failover.</PageHeader>

      <div className="mb-5 empty:hidden"><LdapCertificateNotice/></div>
      <div className="mb-5 empty:hidden"><OldRadiusSecretNotice/></div>

      <SideMenu label="RADIUS / NAC" current={address(page)}
        groups={PAGES.map(([heading, pages]) => [heading, pages.map(([key, label]) => [address(key), label])])}>
        <Page/>
      </SideMenu>
    </div>
  );
}
