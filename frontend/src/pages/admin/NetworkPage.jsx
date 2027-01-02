import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import Modal from '../../components/Modal';
import InstructionsLink from '../../components/InstructionsLink';
import PageActions from '../../components/page/PageActions';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import VlanInfoModal from '../../components/VlanInfoModal';

const INPUT = 'input';
const VENDORS = ['unifi','meraki','aruba','ruckus'];
const VENDOR_LABELS = { unifi:'UniFi', meraki:'Meraki', aruba:'Aruba', ruckus:'Ruckus' };

function Field({ label, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      {label}{children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Controller form — adapts fields to vendor
// ---------------------------------------------------------------------------
const EMPTY_CTRL = { name:'', vendor:'unifi', base_url:'', site_id:'', username:'', password:'', api_key:'' };

function ControllerForm({ initial, onSave, onCancel, isPending }) {
  const [form, setForm] = useState(initial || EMPTY_CTRL);
  const f = (k, v) => setForm(p => ({ ...p, [k]: v }));

  const needsUrl       = ['unifi','aruba','ruckus'].includes(form.vendor);
  const needsUserPass  = ['unifi','aruba','ruckus'].includes(form.vendor);
  const needsApiKey    = ['meraki','aruba'].includes(form.vendor);
  const needsSite      = ['unifi','meraki'].includes(form.vendor);

  return (
    <div className="flex flex-col gap-3">
      <Field label="Name (Your Label for This Controller)">
        <input className={INPUT} value={form.name} onChange={e=>f('name',e.target.value)} placeholder="School Main UniFi"/>
      </Field>
      <Field label="Vendor">
        <select className={INPUT} value={form.vendor} onChange={e=>f('vendor',e.target.value)}>
          {VENDORS.map(v=><option key={v} value={v}>{VENDOR_LABELS[v]}</option>)}
        </select>
      </Field>
      {needsUrl && (
        <Field label={form.vendor==='unifi'?'Controller URL (e.g. https://192.168.1.1)':form.vendor==='aruba'?'Controller IP / Aruba Central URL':'SmartZone URL'}>
          <input className={INPUT} value={form.base_url} onChange={e=>f('base_url',e.target.value)}
            placeholder={form.vendor==='unifi'?'https://192.168.1.1:8443':'https://controller.example.com'}/>
        </Field>
      )}
      {needsSite && (
        <Field label={form.vendor==='unifi'?'Site Name (Default = "Default")':'Meraki Network ID (L_xxxx)'}>
          <input className={INPUT} value={form.site_id} onChange={e=>f('site_id',e.target.value)}
            placeholder={form.vendor==='unifi'?'default':'L_123456789012345'}/>
        </Field>
      )}
      {needsApiKey && (
        <Field label={form.vendor==='meraki'?'Meraki Dashboard API Key':'Aruba Central Access Token'}>
          <input type="password" className={INPUT} value={form.api_key} onChange={e=>f('api_key',e.target.value)}/>
        </Field>
      )}
      {needsUserPass && (
        <>
          <Field label="Username">
            <input className={INPUT} value={form.username} onChange={e=>f('username',e.target.value)}/>
          </Field>
          <Field label="Password">
            <input type="password" className={INPUT} value={form.password} onChange={e=>f('password',e.target.value)}/>
          </Field>
        </>
      )}
      {form.vendor === 'aruba' && (
        <Field label="Mode">
          <select className={INPUT} value={form.extra_config?.mode||'controller'}
            onChange={e=>f('extra_config',{...(form.extra_config||{}),mode:e.target.value})}>
            <option value="controller">Aruba Controller (On-Prem)</option>
            <option value="central">Aruba Central (Cloud)</option>
          </select>
        </Field>
      )}
      {needsUrl && (
        <Field label="Check the Certificate">
          <select className={INPUT} value={String(form.extra_config?.verify_ssl ?? '')}
            onChange={e=>f('extra_config',{...(form.extra_config||{}),verify_ssl:e.target.value===''?null:e.target.value==='true'})}>
            <option value="">Automatic (From the First Time It Has a Real One)</option>
            <option value="true">Always</option>
            <option value="false">Never (It Made Its Own Certificate)</option>
          </select>
        </Field>
      )}
      <div className="flex justify-end gap-2 mt-2">
        <button onClick={onCancel} className="btn-secondary">Cancel</button>
        <button onClick={()=>onSave(form)} disabled={isPending} className="btn-primary">
          {isPending?'Saving…':'Save'}
        </button>
      </div>
    </div>
  );
}

// The result of a test just run comes first, then the last sync.
function ControllerStatus({ controller, testing, test }) {
  const [kind, word, detail] =
    testing                ? ['wait', 'Testing…'] :
    test                   ? [test.ok ? 'good' : 'bad', test.ok ? 'Connected' : 'Failed', test.detail] :
    !controller.is_active  ? ['off', 'Disabled'] :
    controller.last_error  ? ['bad', 'Error', controller.last_error] :
    controller.last_sync   ? ['good', 'Synced'] : ['wait', 'Not Synced Yet'];
  return (
    <>
      <Status kind={kind}>{word}</Status>
      {detail && detail !== word && <div className="text-xs text-slate-500 max-w-xs break-words">{detail}</div>}
    </>
  );
}

// ---------------------------------------------------------------------------
// Controllers tab
// ---------------------------------------------------------------------------
function ControllersTab() {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null);
  const [testing, setTesting] = useState(null);
  const [testResult, setTestResult] = useState({});

  const { data: controllers=[] } = useQuery({
    queryKey: ['network-controllers'],
    queryFn:  () => api.get('/network/controllers'),
    refetchInterval: 30_000,
  });

  const add = useMutation({
    mutationFn: form => api.post('/network/controllers', form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['network-controllers']}); setModal(null); },
  });

  const upd = useMutation({
    mutationFn: ({ id, ...form }) => api.put(`/network/controllers/${id}`, form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['network-controllers']}); setModal(null); },
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/network/controllers/${id}`),
    onSuccess: () => qc.invalidateQueries({queryKey:['network-controllers']}),
  });

  const sync = async (id) => {
    try { await api.post(`/network/controllers/${id}/sync`); }
    catch(e) { tell('Sync failed', e.message); }
  };

  const test = async (id) => {
    setTesting(id);
    setTestResult(rs => ({...rs, [id]: null}));
    try {
      const r = await api.post(`/network/controllers/${id}/test`);
      const siteNames = (r.sites || []).map(s => s.desc || s.id).join(', ');
      setTestResult(rs => ({...rs, [id]: {ok:true, detail: siteNames ? `Found ${r.sites.length} site(s): ${siteNames}` : 'Connected'}}));
    } catch(e) {
      setTestResult(rs => ({...rs, [id]: {ok:false, detail: e.message}}));
    }
    setTesting(null);
  };

  const syncAll = async () => {
    try { await api.post('/network/sync-all'); }
    catch(e) { tell('Sync failed', e.message); }
  };

  return (
    <>
      <PageActions>
        <button onClick={syncAll} className="btn-secondary">Sync All</button>
        <button onClick={()=>setModal('add')} className="btn-primary">Add Controller</button>
      </PageActions>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Name','Vendor','Clients','Last Sync','Status',''].map(h=><th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {controllers.map(c=>(
              <tr key={c.id}>
                <td>
                  <div className="font-semibold text-slate-900">{c.name}</div>
                  <div className="text-xs text-slate-500">{c.base_url||'Cloud API'}{c.site_id?`, site ${c.site_id}`:''}</div>
                </td>
                <td data-label="Vendor">{VENDOR_LABELS[c.vendor]||c.vendor}</td>
                <td data-label="Clients">{c.client_count||0}</td>
                <td data-label="Last Sync" className="whitespace-nowrap">{c.last_sync ? new Date(c.last_sync).toLocaleString() : 'Never'}</td>
                <td data-label="Status">
                  <ControllerStatus controller={c} testing={testing===c.id} test={testResult[c.id]}/>
                </td>
                <td className="text-right">
                  <RowMenu label={c.name} items={[
                    { label: 'Sync Now', onClick: () => sync(c.id) },
                    { label: 'Test', onClick: () => test(c.id), disabled: testing===c.id },
                    { label: 'Edit', onClick: () => setModal(c) },
                    { label: 'Remove', danger: true, onClick: async () => {
                      if (await ask({ title: `Remove ${c.name}?`, text: 'ClassGuard stops reading clients and access points from it.', action: 'Remove' })) del.mutate(c.id);
                    } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!controllers.length && <tr><td colSpan={6} className="text-center text-slate-500">No network controllers added yet</td></tr>}
          </tbody>
        </table>
      </div>
      {modal && (
        <Modal title={modal==='add'?'Add Network Controller':'Edit Controller'} onClose={()=>setModal(null)}>
          <ControllerForm
            initial={modal==='add' ? undefined : modal}
            onSave={form => modal==='add' ? add.mutate(form) : upd.mutate({id:modal.id,...form})}
            onCancel={()=>setModal(null)}
            isPending={add.isPending||upd.isPending}
          />
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Clients tab
// ---------------------------------------------------------------------------
function ClientsTab() {
  const [search, setSearch]   = useState('');
  const [ctrlFilter, setCtrl] = useState('');
  const [typeFilter, setType] = useState('');
  const [apFilter]             = useState('');
  const [vlanInfo, setVlanInfo] = useState(null); // { vlan, controller_id }

  const { data: resp } = useQuery({
    queryKey: ['network-clients', search, ctrlFilter, typeFilter, apFilter],
    queryFn: () => {
      const p = new URLSearchParams();
      if (search)     p.set('search', search);
      if (ctrlFilter) p.set('controller_id', ctrlFilter);
      if (typeFilter) p.set('type', typeFilter);
      if (apFilter)   p.set('ap', apFilter);
      return api.get(`/network/clients?${p}`);
    },
    refetchInterval: 30_000,
  });

  const { data: controllers=[] } = useQuery({
    queryKey: ['network-controllers'],
    queryFn:  () => api.get('/network/controllers'),
  });

  const clients = resp?.clients || [];

  const rssiBar = (rssi) => {
    if (rssi == null) return <span className="text-slate-300">—</span>;
    const abs = Math.abs(rssi);
    const color = abs < 60 ? 'text-green-700' : abs < 75 ? 'text-amber-700' : 'text-red-700';
    return (
      <span className={`text-xs font-mono whitespace-nowrap ${color}`}>{rssi} dBm</span>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <input value={search} onChange={e=>setSearch(e.target.value)}
          placeholder="Search MAC, hostname, IP…"
          className="input bg-white flex-1 min-w-48"/>
        <select value={ctrlFilter} onChange={e=>setCtrl(e.target.value)}
          className="input bg-white w-auto max-w-full">
          <option value="">All Controllers</option>
          {controllers.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <select value={typeFilter} onChange={e=>setType(e.target.value)}
          className="input bg-white w-auto max-w-full">
          <option value="">Wired + Wireless</option>
          <option value="wireless">Wireless Only</option>
          <option value="wired">Wired Only</option>
        </select>
        <span className="text-sm text-slate-500 self-center">{resp?.total||0} clients</span>
      </div>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['MAC','IP','Hostname','AP / Switch','SSID / Port','VLAN','Signal','Type','Vendor','Last Seen',''].map(h=>(
              <th key={h}>{h}</th>
            ))}</tr>
          </thead>
          <tbody>
            {clients.map(c=>(
              <tr key={c.id}>
                <td className="font-mono text-xs text-slate-800">{c.mac}</td>
                <td data-label="IP" className="font-mono text-xs">{c.ip_address||'—'}</td>
                <td data-label="Hostname" className="text-slate-700">{c.hostname||'—'}</td>
                <td data-label="AP / Switch">{c.ap_name||c.switch_name||'—'}</td>
                <td data-label="SSID / Port" className="text-slate-500">{c.ssid||c.switch_port||'—'}</td>
                <td data-label="VLAN">
                  {c.vlan
                    ? <button onClick={()=>setVlanInfo({ vlan: c.vlan, controller_id: c.controller_id })}
                        className="text-primary-600 hover:underline">{c.vlan}</button>
                    : <span className="text-slate-500">—</span>}
                </td>
                <td data-label="Signal">{rssiBar(c.rssi)}</td>
                <td data-label="Type">
                  {c.connection_type==='wireless' ? 'Wireless' : c.connection_type==='wired' ? 'Wired' : c.connection_type||'—'}
                </td>
                <td data-label="Vendor" className="text-slate-500">{c.vendor_oui||c.controller_name}</td>
                <td data-label="Last Seen" className="text-slate-500">{c.last_seen ? new Date(c.last_seen).toLocaleTimeString() : '—'}</td>
                <td>
                  <Link to={`/admin/network/device/${c.mac}`} className="font-medium text-primary-700 hover:underline">Details</Link>
                </td>
              </tr>
            ))}
            {!clients.length && <tr><td colSpan={11} className="text-center text-slate-500">No clients</td></tr>}
          </tbody>
        </table>
      </div>
      {vlanInfo && (
        <VlanInfoModal vlan={vlanInfo.vlan} controllerId={vlanInfo.controller_id} onClose={()=>setVlanInfo(null)} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// APs tab
// ---------------------------------------------------------------------------
function ApsTab() {
  const { data: aps=[], isLoading } = useQuery({
    queryKey: ['network-aps'],
    queryFn:  () => api.get('/network/aps'),
    refetchInterval: 30_000,
  });

  return (
    <div className="table-card table-stack">
      <table>
        <thead>
          <tr>{['AP Name','Controller','Vendor','Online Clients','Total Clients','Average Signal','Last Activity'].map(h=>(
            <th key={h}>{h}</th>
          ))}</tr>
        </thead>
        <tbody>
          {aps.map((a,i)=>(
            <tr key={i}>
              <td className="font-semibold text-slate-800">{a.ap_name}</td>
              <td data-label="Controller" className="text-slate-500">{a.controller_name}</td>
              <td data-label="Vendor">{VENDOR_LABELS[a.vendor]||a.vendor}</td>
              <td data-label="Online Clients" className="font-bold text-slate-800">{a.online_clients}</td>
              <td data-label="Total Clients" className="text-slate-500">{a.total_clients}</td>
              <td data-label="Average Signal" className="text-xs font-mono">{a.avg_rssi ? `${parseFloat(a.avg_rssi).toFixed(0)} dBm` : '—'}</td>
              <td data-label="Last Activity" className="text-slate-500">{a.last_activity ? new Date(a.last_activity).toLocaleString() : '—'}</td>
            </tr>
          ))}
          {isLoading && <tr><td colSpan={7} className="text-center text-slate-500">Loading…</td></tr>}
          {!isLoading && !aps.length && <tr><td colSpan={7} className="text-center text-slate-500">No access points yet. Sync a controller first.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// DNS Forward Zones tab (AD + internal DNS)
// ---------------------------------------------------------------------------
function ForwardZonesTab() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ domain:'', forward_to:'', description:'' });
  const [show, setShow] = useState(false);

  const { data: zones=[] } = useQuery({
    queryKey: ['dns-forward-zones'],
    queryFn:  () => api.get('/network/dns-forward-zones'),
  });

  const add = useMutation({
    mutationFn: () => api.post('/network/dns-forward-zones', form),
    onSuccess: () => { qc.invalidateQueries({queryKey:['dns-forward-zones']}); setShow(false); setForm({domain:'',forward_to:'',description:''}); },
  });

  const del = useMutation({
    mutationFn: id => api.delete(`/network/dns-forward-zones/${id}`),
    onSuccess: () => qc.invalidateQueries({queryKey:['dns-forward-zones']}),
  });

  const toggle = useMutation({
    mutationFn: ({ id, is_active }) => api.put(`/network/dns-forward-zones/${id}`, { is_active }),
    onSuccess: () => qc.invalidateQueries({queryKey:['dns-forward-zones']}),
  });

  return (
    <div className="flex flex-col gap-4">
      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
        <strong>Windows Active Directory:</strong> add your internal domain (such as <code className="bg-amber-100 px-1 rounded font-mono text-xs">school.local</code>)
        with your domain controllers' addresses. These lookups aren't filtered. <InstructionsLink to="network-infra" />
      </div>
      <PageActions>
        <button onClick={()=>setShow(true)} className="btn-primary">Add Forward Zone</button>
      </PageActions>
      {show && (
        <Modal title="Add Forward Zone" onClose={()=>setShow(false)}
          footer={
            <>
              <button onClick={()=>setShow(false)} className="btn-secondary">Cancel</button>
              <button onClick={()=>add.mutate()} disabled={add.isPending} className="btn-primary">{add.isPending?'Saving…':'Add Zone'}</button>
            </>
          }>
          <div className="flex flex-col gap-3">
            <Field label="Internal Domain (e.g. school.local)">
              <input className={INPUT} value={form.domain} onChange={e=>setForm(f=>({...f,domain:e.target.value}))} placeholder="school.local"/>
            </Field>
            <Field label="DNS Servers (Tried in This Order)">
              <input className={INPUT} value={form.forward_to} onChange={e=>setForm(f=>({...f,forward_to:e.target.value}))} placeholder="10.0.0.10, 10.0.0.11"/>
            </Field>
            <Field label="Description (Optional)">
              <input className={INPUT} value={form.description} onChange={e=>setForm(f=>({...f,description:e.target.value}))} placeholder="Main AD domain controller"/>
            </Field>
          </div>
          {add.isError && <p className="text-red-700 text-sm mt-3">{add.error.message}</p>}
        </Modal>
      )}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Domain','Forward To','Description','Status',''].map(h=><th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {zones.map(z=>(
              <tr key={z.id}>
                <td className="font-mono font-semibold text-slate-800">{z.domain}</td>
                <td data-label="Forward To" className="font-mono text-xs">{[z.forward_to, ...(z.forward_to_backup || [])].join(', ')}</td>
                <td data-label="Description" className="text-slate-500">{z.description||'—'}</td>
                <td data-label="Status">
                  {z.is_active ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}
                </td>
                <td className="text-right">
                  <RowMenu label={z.domain} items={[
                    { label: z.is_active ? 'Turn Off' : 'Turn On', onClick: () => toggle.mutate({id:z.id,is_active:!z.is_active}) },
                    { label: 'Remove', danger: true, onClick: async () => {
                      if (await ask({ title: `Remove ${z.domain}?`, text: 'Lookups for this domain are no longer sent to these DNS servers.', action: 'Remove' })) del.mutate(z.id);
                    } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!zones.length && (
              <tr><td colSpan={5} className="text-center text-slate-500">
                No forward zones yet. Add your internal domain above.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
const TABS = ['Controllers','Clients','Access Points','DNS Forward Zones'];

export default function NetworkPage() {
  const [tab, setTab] = useState('Controllers');

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Network Infrastructure">Your network controllers, and the devices and access points they see.</PageHeader>

      <Tabs tabs={TABS} value={tab} onChange={setTab}/>

      {tab==='Controllers'       && <ControllersTab/>}
      {tab==='Clients'           && <ClientsTab/>}
      {tab==='Access Points'     && <ApsTab/>}
      {tab==='DNS Forward Zones' && <ForwardZonesTab/>}
    </div>
  );
}
