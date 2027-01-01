import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import ListEditor from '../../components/ListEditor';
import Modal from '../../components/Modal';
import { ask } from '../../lib/ask';
import PageActions from '../../components/page/PageActions';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const INPUT = 'input';

const GOOD = 'bg-green-500', FAIR = 'bg-amber-500', POOR = 'bg-red-500';

function OffsetBar({ ms }) {
  if (ms == null) return <span className="text-slate-500 text-xs">—</span>;
  const abs   = Math.abs(ms);
  const color = abs < 10 ? GOOD : abs < 100 ? FAIR : POOR;
  return (
    <div className="flex items-center gap-2">
      <div className="w-16 h-1.5 bg-slate-200 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{width:`${Math.min(abs/10,100)}%`}}/>
      </div>
      <span className="text-xs font-mono text-slate-600">{ms > 0 ? '+' : ''}{ms.toFixed(2)}ms</span>
    </div>
  );
}

function LastSeenBadge({ lastSeenAt }) {
  if (!lastSeenAt) return <span className="text-slate-500 text-xs">Listed, never synced</span>;
  const ageMs = Date.now() - new Date(lastSeenAt).getTime();
  return (
    <Status kind={ageMs < 10 * 60_000 ? 'good' : ageMs < 60 * 60_000 ? 'wait' : 'bad'}>
      {new Date(lastSeenAt).toLocaleString()}
    </Status>
  );
}

// Devices actually polling this node's chrony for time — fed by
// ntp-client-report.sh (in the bundle below) running `chronyc clients` via
// cron and reporting it back. Only populated once that script is actually
// installed on a node with chrony running; an empty table here usually just
// means the bundle hasn't been deployed yet, not that nothing is syncing.
function NtpClientsSection() {
  const { data: clients = [], isLoading, refetch, isFetching } = useQuery({
    queryKey: ['ntp-clients'],
    queryFn:  () => api.get('/ntp/clients'),
    refetchInterval: 60_000,
  });

  return (
    <div>
      <PageActions>
        <button onClick={() => refetch()} disabled={isFetching} className="btn-secondary">{isFetching ? 'Refreshing…' : 'Refresh'}</button>
      </PageActions>
      <div className="table-card">
        <table>
          <thead>
            <tr>
              {['Device','Node','NTP Packets','Dropped','Last Seen'].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {clients.map(c => (
              <tr key={c.id}>
                <td>
                  <div className="font-mono font-medium text-slate-800 text-xs">{c.client_address}</div>
                  {c.device_name && <div className="text-xs text-slate-500">{c.device_name}</div>}
                </td>
                <td className="text-xs font-mono text-slate-500">{c.node_id}</td>
                <td className="text-xs font-mono">{c.ntp_packets}</td>
                <td className="text-xs font-mono">{c.ntp_dropped}</td>
                <td><LastSeenBadge lastSeenAt={c.last_seen_at} /></td>
              </tr>
            ))}
            {!isLoading && clients.length === 0 && (
              <tr><td colSpan={5} className="text-center text-slate-500">
                No devices reported yet — enable the time server and wait for clients to sync.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 mt-2">
        Auto-refreshes every 60s. chrony only ever exposes a live snapshot per client (cumulative
        packet count, time since last packet) — not a per-request log — so this mirrors that shape
        rather than a full query history like DNS Logs.
      </p>
    </div>
  );
}

function NtpServerSection() {
  const qc = useQueryClient();
  const [form, setForm] = useState(null);

  const { data: cfgData } = useQuery({
    queryKey: ['ntp-server-config'],
    queryFn:  () => api.get('/ntp/server-config'),
  });

  const save = useMutation({
    mutationFn: () => api.put('/ntp/server-config', form || cfgData),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ntp-server-config'] }),
  });

  if (!cfgData) return <p className="text-sm text-slate-500">Loading…</p>;
  const cfg = form || cfgData;
  const set = (k, v) => setForm(p => ({ ...(p || cfgData), [k]: v }));

  return (
    <div className="card p-5">
        <p className="text-sm text-slate-500 mb-4">
          Runs <strong>chrony</strong> on every node, independently — unlike VRRP there's no
          failover priority here, every node just serves time on its own real IP. Point DHCP
          option 42 (or clients directly) at every node's IP for redundancy. Chrony config is
          auto-generated from the settings below and applied on each node by the update-watcher every minute.
        </p>

        <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer mb-4">
          <input type="checkbox" className="w-4 h-4 rounded"
            checked={cfg.enabled === true}
            onChange={e => set('enabled', e.target.checked)} />
          Enable NTP server config generation
        </label>

        <div className="grid md:grid-cols-2 gap-4">
          <ListEditor
            label="Upstream pool servers"
            hint="comma-separated — this node syncs its own clock from these"
            values={cfg.upstream_pool}
            placeholder="0.pool.ntp.org, 1.pool.ntp.org"
            onChange={v => set('upstream_pool', v)}
          />
          <ListEditor
            label="Allowed client subnets"
            hint="comma-separated CIDRs — required, or chrony serves no one (never defaults to allow-all)"
            values={cfg.allowed_subnets}
            placeholder="192.168.1.0/24, 10.0.0.0/16"
            onChange={v => set('allowed_subnets', v)}
          />
        </div>
        <div className="mt-4">
          <label className="text-xs font-medium text-slate-600 block mb-1">Local stratum fallback</label>
          <input type="number" className={INPUT + ' w-32'} value={cfg.local_stratum ?? 10}
            onChange={e => set('local_stratum', parseInt(e.target.value))} min={1} max={15} />
          <p className="text-xs text-slate-500 mt-1">Still serve LAN clients at this stratum if every upstream pool server is briefly unreachable.</p>
        </div>

        <div className="flex justify-end mt-4">
          <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary">
            {save.isPending ? 'Saving…' : 'Save NTP Server Configuration'}
          </button>
        </div>
    </div>
  );
}

function WatchedServers() {
  const qc = useQueryClient();
  const [form, setForm] = useState({ address:'', description:'', prefer: false });
  const [showAdd, setShowAdd] = useState(false);
  const [polling, setPolling] = useState(false);

  const { data: servers = [], isLoading } = useQuery({
    queryKey: ['ntp-servers'],
    queryFn:  () => api.get('/ntp/servers'),
    refetchInterval: 60_000,
  });

  const addServer = useMutation({
    mutationFn: () => api.post('/ntp/servers', form),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ntp-servers'] });
      setShowAdd(false);
      setForm({ address:'', description:'', prefer: false });
    },
  });

  const delServer = useMutation({
    mutationFn: id => api.delete(`/ntp/servers/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ntp-servers'] }),
  });

  const poll = async () => {
    setPolling(true);
    try { await api.post('/ntp/poll'); await qc.invalidateQueries({ queryKey: ['ntp-servers'] }); }
    finally { setPolling(false); }
  };

  const reachableServers = servers.filter(s => s.reachable && s.stratum != null);
  const synced   = reachableServers.length > 0;
  const minStrat = synced ? Math.min(...reachableServers.map(s => s.stratum)) : null;

  return (
    <div>
      <PageActions>
        <button onClick={poll} disabled={polling} className="btn-secondary">{polling ? 'Polling…' : 'Poll Now'}</button>
        <button onClick={()=>setShowAdd(true)} className="btn-primary">Add Server</button>
      </PageActions>

      <div className="card p-4 mb-5 text-sm">
        <Status kind={synced ? 'good' : 'warn'}>{synced ? 'NTP Synchronized' : 'NTP Sync Unknown or Degraded'}</Status>
        <p className="text-slate-500 mt-1">
          {synced
            ? `Best stratum: ${minStrat ?? '—'}, ${servers.filter(s=>s.reachable).length} of ${servers.length} servers reachable`
            : 'No reachable NTP servers detected, or no poll has been run yet.'}
        </p>
      </div>

      {showAdd && (
        <Modal title="Add NTP Server" onClose={()=>setShowAdd(false)}
          footer={
            <>
              <button onClick={()=>setShowAdd(false)} className="btn-secondary">Cancel</button>
              <button onClick={()=>addServer.mutate()} disabled={addServer.isPending} className="btn-primary">{addServer.isPending ? 'Adding…' : 'Add'}</button>
            </>
          }>
          <div className="flex flex-col gap-3">
            <label className="text-xs font-medium text-slate-600">
              Hostname / IP
              <input className={INPUT + ' mt-1'} placeholder="time.cloudflare.com" value={form.address}
                onChange={e=>setForm(f=>({...f,address:e.target.value}))}/>
            </label>
            <label className="text-xs font-medium text-slate-600">
              Description
              <input className={INPUT + ' mt-1'} placeholder="Optional label" value={form.description}
                onChange={e=>setForm(f=>({...f,description:e.target.value}))}/>
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="checkbox" checked={form.prefer} onChange={e=>setForm(f=>({...f,prefer:e.target.checked}))}/>
              Prefer
            </label>
          </div>
          {addServer.isError && <p className="text-sm text-red-700 mt-3">{addServer.error.message}</p>}
        </Modal>
      )}

      {/* Results table */}
      {isLoading ? (
        <p className="text-sm text-slate-500">Loading…</p>
      ) : (
        <div className="table-card">
          <table>
            <thead>
              <tr>
                {['Server','Reachable','Stratum','Offset','Delay','Jitter','Reference','Poll','Last Checked',''].map(h=>(
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {servers.map(srv => (
                <tr key={srv.id}>
                  <td>
                    <div className="font-mono font-medium text-slate-800 text-xs">{srv.address}</div>
                    {srv.description && <div className="text-xs text-slate-500">{srv.description}</div>}
                    {srv.prefer && <div className="text-xs">Preferred</div>}
                  </td>
                  <td>
                    {srv.checked_at ? <Status kind={srv.reachable ? 'good' : 'bad'}>{srv.reachable ? 'Yes' : 'No'}</Status> : '—'}
                  </td>
                  <td>{srv.stratum ?? '—'}</td>
                  <td><OffsetBar ms={srv.offset_ms}/></td>
                  <td className="text-xs font-mono">{srv.delay_ms != null ? `${srv.delay_ms.toFixed(2)}ms` : '—'}</td>
                  <td className="text-xs font-mono">{srv.jitter_ms != null ? `${srv.jitter_ms.toFixed(2)}ms` : '—'}</td>
                  <td className="text-xs font-mono text-slate-500">{srv.reference || '—'}</td>
                  <td className="text-slate-500">{srv.poll_interval ? `${srv.poll_interval}s` : '—'}</td>
                  <td className="text-slate-500">{srv.checked_at ? new Date(srv.checked_at).toLocaleTimeString() : '—'}</td>
                  <td>
                    <button onClick={async () => { if (await ask({ title: `Remove ${srv.address}?`, action: 'Remove' })) delServer.mutate(srv.id); }} className="font-medium text-red-700 hover:underline">Remove</button>
                  </td>
                </tr>
              ))}
              {!servers.length && (
                <tr><td colSpan={10} className="text-center text-slate-500">
                  No NTP servers configured. Add your first server.
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div className="mt-4 text-xs text-slate-500">
        Results auto-refresh every 60s. Polling runs server-side every 5 minutes.
      </div>
    </div>
  );
}

export default function NtpPage() {
  const [tab, setTab] = useState('Time Server');

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="NTP">Gives the right time to your network, and checks the time servers it uses.</PageHeader>

      <Tabs tabs={['Time Server', 'Devices', 'Servers to Watch']} value={tab} onChange={setTab} />

      {tab === 'Time Server' && <NtpServerSection />}
      {tab === 'Devices' && <NtpClientsSection />}
      {tab === 'Servers to Watch' && <WatchedServers />}
    </div>
  );
}
