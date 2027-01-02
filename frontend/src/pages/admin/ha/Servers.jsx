import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiServer } from '@mdi/js';
import api from '../../../lib/api';
import { ask, tell } from '../../../lib/ask';
import { byFailover } from '../../../lib/failoverOrder';
import Modal from '../../../components/Modal';
import PageActions from '../../../components/page/PageActions';
import { SectionHeader } from '../../../components/page/PageHeader';
import RowMenu from '../../../components/page/RowMenu';
import Status from '../../../components/page/Status';
import { Failed, Field, ROLE_LABEL, daysUntil, formatBytes } from './parts';

// Only on a standby's own page. Without a working primary there is nothing to
// ask, so the server promotes itself.
function Promote({ may }) {
  const qc = useQueryClient();
  const { data: self } = useQuery({
    queryKey: ['ha-role-check-self'],
    queryFn:  () => api.get('/ha/role-check'),
    refetchInterval: 15_000,
  });
  const promote = useMutation({
    mutationFn: () => api.post('/ha/promote', { confirm: true }),
    onSuccess:  () => qc.invalidateQueries(),
  });
  if (!self?.in_recovery) return null;

  const start = async () => {
    if (await ask({
      title: 'Make this server the primary?',
      text: "Only do this if the primary is down and won't come back. If it still runs anywhere, the two servers' data goes apart and can't be joined again.",
      action: 'Make Primary',
    })) promote.mutate();
  };
  return (
    <div className="card p-5 flex flex-wrap items-center justify-between gap-4">
      <div className="flex-1 min-w-64">
        <h3 className="font-semibold text-slate-900">This Server Is a Standby</h3>
        <p className="text-sm text-slate-600 mt-0.5">It has a read-only copy of the database. Promote it only if the primary is down for good. If the old primary is still running, the two databases will no longer match, and that can&apos;t be repaired.</p>
        {promote.isSuccess && <p role="status" className="text-sm text-green-700 mt-2">Done. This server restarts its services as the primary within a minute.</p>}
        <Failed error={promote.error} />
      </div>
      {may && <button type="button" onClick={start} disabled={promote.isPending} className="btn-secondary">{promote.isPending ? 'Promoting…' : 'Make Primary'}</button>}
    </div>
  );
}

function ServerStatus({ node }) {
  const seen = node.seconds_since_seen;
  if (node.healthy) return <Status kind="good">Online</Status>;
  return (
    <>
      {seen != null && seen < 90 ? <Status kind="warn">Slow</Status> : <Status kind="bad">Offline</Status>}
      <div className="text-xs text-slate-500">{seen == null ? 'Never seen' : seen < 60 ? 'Seen just now' : `Seen ${Math.round(seen / 60)} min ago`}</div>
    </>
  );
}

// This server's connection to that one. Only the servers it calls have one.
const LINKS = {
  encrypted: ['good', 'Encrypted'],
  waiting:   ['warn', 'Not Encrypted Yet', 'Update every server to the same version.'],
  failed:    ['bad',  'No Connection', 'Nothing is sent to this server without an encrypted connection.'],
};
function Connection({ link }) {
  const [kind, text, more] = LINKS[link?.state] || [];
  if (!kind) return '—';
  return (
    <>
      <Status kind={kind}>{text}</Status>
      {(more || link.problem) && <div className="text-xs text-slate-500 max-w-52">{more}{link.problem ? ` (${link.problem})` : ''}</div>}
    </>
  );
}

// Whether that server has the key that signs the Chrome extension.
const EXTENSION_KEYS = {
  missing:    ['text-amber-700', 'No extension key yet. ClassGuard adds it by itself within a few minutes.'],
  different:  ['text-red-700',   "Has another extension key than the primary. Chromebooks would not update from this server."],
  unreadable: ['text-red-700',   "The extension key in this server's settings file can't be read."],
};
function ExtensionKey({ status }) {
  const [color, text] = EXTENSION_KEYS[status?.state] || [];
  if (!text) return null;
  return <div className={`text-xs mt-1 max-w-64 ${color}`}>{status.reason ? `No extension key yet. ${status.reason}` : text}</div>;
}

// Shown while a standby can't copy the database.
const COPY_PROBLEMS = {
  waiting:       () => 'Gets no changes right now, because its source for the database is gone. It looks for the new primary by itself.',
  two_primaries: c => `Two servers say they are the primary: ${c.names.join(' and ')}. Until only one does, this server doesn't switch to either. Turn off the one that shouldn't be, or add it to the cluster again.`,
  needs_copy:    c => `Can't go on copying from ${c.primary}. To get a fresh copy, open High Availability at this server's own address and use Join a Cluster. That replaces the data stored on it.`,
};
function CopyProblem({ copy }) {
  const text = COPY_PROBLEMS[copy?.state]?.(copy);
  return text ? <p role="alert" className="text-xs mt-1 max-w-64 text-red-700">{text}</p> : null;
}

function CopyBox({ label, text }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { tell("The browser didn't allow copying", 'Select the text and copy it by hand.'); } // only on a secure (https) page
  }
  return (
    <div>
      <div className="text-sm font-medium text-slate-700 mb-1">{label}</div>
      <div className="flex items-start gap-2">
        <pre className="flex-1 min-w-0 bg-slate-100 text-slate-800 text-xs rounded-lg p-3 max-h-32 overflow-y-auto whitespace-pre-wrap break-all">{text}</pre>
        <button type="button" onClick={copy} className="btn-secondary">{copied ? 'Copied!' : 'Copy'}</button>
      </div>
    </div>
  );
}

function AddServer({ onClose }) {
  const qc = useQueryClient();
  const [label, setLabel] = useState('');
  const create = useMutation({
    mutationFn: () => api.post('/ha/invites', { label: label.trim() || null, ha_role: 'standby', expires_hours: 168 }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-invites'] }),
  });
  const invite = create.data;

  if (!invite) {
    return (
      <Modal title="Add Server" onClose={onClose} footer={<>
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="button" onClick={() => create.mutate()} disabled={create.isPending} className="btn-primary">{create.isPending ? 'Generating…' : 'Generate Invite Token'}</button>
      </>}>
        <div className="flex flex-col gap-4">
          <ol className="text-sm text-slate-600 space-y-1.5 list-decimal ml-4">
            <li>Generate an invite token here, on the primary.</li>
            <li>Install ClassGuard on the new server, the same version as this one, and open it at its own address.</li>
            <li>There, go to <strong>High Availability › Join a Cluster</strong> and enter this server&apos;s address and the token.</li>
          </ol>
          <p className="text-sm text-slate-600">The new server replaces everything stored on it with a copy from this one. That takes a few minutes, and then it appears in the list.</p>
          <Field label="Label (Optional)">
            <input className="input" placeholder="Secondary, Building B" value={label} onChange={e => setLabel(e.target.value)} />
          </Field>
          <Failed error={create.error} />
        </div>
      </Modal>
    );
  }
  return (
    <Modal wide title="Add Server" onClose={onClose} footer={<button type="button" onClick={onClose} className="btn-primary">Done</button>}>
      <div className="flex flex-col gap-4 text-sm text-slate-600">
        <p className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-amber-900">
          Copy the token now: it isn&apos;t shown again. It works once, for <strong>7 days</strong>, and gives full access to
          this cluster, so only share it with whoever sets up the new server.
        </p>
        <p>
          On the new server, open <strong>that server&apos;s own</strong> address, go to <strong>High Availability › Join a Cluster</strong> and
          enter these two values. Both servers need the same version of ClassGuard.
        </p>
        <CopyBox label="Primary URL" text={window.location.origin} />
        <CopyBox label="Invite Token" text={invite.token} />
        <p>The new server then appears in the list by itself.</p>
      </div>
    </Modal>
  );
}

function ChangeRole({ node, onClose }) {
  const qc = useQueryClient();
  const [role, setRole] = useState(node.ha_role);
  const save = useMutation({
    mutationFn: () => api.put(`/ha/nodes/${node.node_id}/role`, { ha_role: role }),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['ha-nodes'] }); onClose(); },
  });
  return (
    <Modal title={`Change Role of ${node.hostname}`} onClose={onClose} footer={<>
      <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
      <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary">{save.isPending ? 'Saving…' : 'Save'}</button>
    </>}>
      <div className="flex flex-col gap-3 text-sm text-slate-800">
        {Object.entries(ROLE_LABEL).map(([key, text]) => (
          <label key={key} className="flex items-center gap-2 cursor-pointer">
            <input type="radio" name="ha_role" checked={role === key} onChange={() => setRole(key)} />{text}
          </label>
        ))}
        <p className="text-slate-500">Making a server <strong>Primary</strong> doesn&apos;t change the role of the current primary. Only one server may be the primary.</p>
        <Failed error={save.error} />
      </div>
    </Modal>
  );
}

// The other pages in one line each: what is set up and what isn't.
function Overview() {
  const { data: vip } = useQuery({ queryKey: ['ha-vip-status'], queryFn: () => api.get('/ha/vip-status'), refetchInterval: 15_000 });
  const { data: auto } = useQuery({ queryKey: ['ha-auto-promote-config'], queryFn: () => api.get('/ha/auto-promote-config') });
  const { data: copies } = useQuery({ queryKey: ['ha-db-replication'], queryFn: () => api.get('/ha/db-replication'), refetchInterval: 20_000 });
  const { data: tls } = useQuery({ queryKey: ['tls-config'], queryFn: () => api.get('/tls'), refetchInterval: 30_000 });
  const days = daysUntil(tls?.cert_expires_at);
  const replicas = copies?.replicas?.length || 0;

  const rows = [
    vip && ['Shared Address', 'shared-address',
      !vip.configured ? ['warn', 'Not Set Up']
        : vip.alerts.length ? [vip.alerts.some(a => a.level === 'critical') ? 'bad' : 'warn', vip.alerts[0].message]
          : ['good', vip.holders.length ? `${vip.holders.join(', ')} holds ${vip.vip_address}` : vip.vip_address]],
    auto && ['Automatic Promotion', 'automatic-promotion', auto.enabled ? ['good', 'On'] : ['off', 'Off']],
    copies && ['Database Replication', 'replication',
      copies.role === 'standby' ? ['good', 'This Server Copies the Primary']
        : replicas ? ['good', `${replicas} ${replicas === 1 ? 'server copies' : 'servers copy'} the database`] : ['warn', 'No Standby Is Copying the Database']],
    tls && ['TLS Certificate', 'certificate',
      tls.last_error ? ['bad', 'The Last Request Failed']
        : !tls.cert_pem_set ? ['warn', 'Not Set Up']
          : days != null && days < 14 ? [days < 0 ? 'bad' : 'warn', days < 0 ? 'Expired' : `Expires in ${days} days`]
            : ['good', days == null ? 'Active' : `Active, ${days} days left`]],
  ].filter(Boolean);

  return (
    <ul className="card divide-y divide-slate-100 text-sm">
      {rows.map(([name, page, [kind, text]]) => (
        <li key={page} className="px-4 py-3 grid grid-cols-[1fr_auto] sm:grid-cols-[12rem_1fr_auto] items-center gap-x-4 gap-y-1">
          <span className="font-medium text-slate-900 row-start-1">{name}</span>
          <span className="col-span-2 row-start-2 sm:col-span-1 sm:row-start-1 sm:col-start-2 [&>span]:whitespace-normal"><Status kind={kind}>{text}</Status></span>
          <Link to={`/admin/ha/${page}`} className="tap font-medium text-primary-700 hover:underline row-start-1 col-start-2 sm:col-start-3">{text === 'Not Set Up' ? 'Set Up' : 'Open'}</Link>
        </li>
      ))}
    </ul>
  );
}

const ORDER = ['First', 'Second', 'Third', 'Fourth', 'Fifth'];

export default function Servers({ may }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [changing, setChanging] = useState(null);

  const { data: nodes = [], isLoading } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
    refetchInterval: 15_000,
  });
  const { data: invites = [] } = useQuery({
    queryKey: ['ha-invites'],
    queryFn:  () => api.get('/ha/invites'),
    enabled:  may,
    refetchInterval: 30_000,
  });
  const remove = useMutation({
    mutationFn: nodeId => api.delete(`/ha/nodes/${nodeId}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-nodes'] }),
  });
  const revoke = useMutation({
    mutationFn: id => api.delete(`/ha/invites/${id}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-invites'] }),
  });

  const online = nodes.filter(n => n.healthy).length;
  const slow = nodes.filter(n => !n.healthy && n.seconds_since_seen != null && n.seconds_since_seen < 90).length;
  const offline = nodes.length - online - slow;
  const counts = [
    ['Servers', nodes.length, 'text-slate-900'],
    ['Online', online, 'text-green-700'],
    slow > 0 && ['Slow to Answer', slow, 'text-amber-700'],
    (offline > 0 || !slow) && ['Offline', offline, offline ? 'text-red-700' : 'text-slate-900'],
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-5">
      {may && <PageActions><button type="button" onClick={() => setAdding(true)} className="btn-primary">Add Server</button></PageActions>}
      <SectionHeader title="Servers">Checked every 15 seconds.</SectionHeader>
      <Promote may={may} />

      <div className="flex flex-wrap gap-4">
        {counts.map(([label, value, color]) => (
          <div key={label} className="card px-5 py-4 flex-1 min-w-28">
            <div className={`text-2xl font-bold ${color}`}>{value}</div>
            <div className="text-sm text-slate-500">{label}</div>
          </div>
        ))}
      </div>

      <Failed error={remove.error} />
      {remove.data?.data?.still_copying && (
        <div role="alert" className="bg-red-50 border border-red-300 rounded-xl p-4 text-sm text-red-900">
          <b>{remove.variables} is removed, but may still copy the database.</b> Turn that server off, or take it off the network.
        </div>
      )}

      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Server</th><th>Status</th><th>Role</th><th>Connection</th><th>Takes Over</th><th>Database Lag</th><th>Version</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {[...nodes].sort(byFailover).map((n, i) => (
              <tr key={n.id}>
                <td className="min-w-40">
                  <div className="flex items-start gap-3">
                    <Icon path={mdiServer} size={0.9} className={`flex-shrink-0 mt-0.5 ${n.ha_role === 'primary' ? 'text-primary-600' : 'text-slate-500'}`} />
                    <div>
                      <div className="font-medium text-slate-900" title={`Node ID: ${n.node_id || n.id}`}>{n.hostname}</div>
                      <div className={`text-xs ${n.api_url ? 'text-slate-500' : 'text-amber-700'}`}>{n.api_url?.replace(/^https?:\/\//, '') || "No address, so it can't be checked"}</div>
                      <ExtensionKey status={n.extension_key} />
                      <CopyProblem copy={n.copy} />
                    </div>
                  </div>
                </td>
                <td data-label="Status" className="whitespace-nowrap"><ServerStatus node={n} /></td>
                <td data-label="Role" className="whitespace-nowrap">{ROLE_LABEL[n.ha_role] || n.ha_role}</td>
                <td data-label="Connection"><Connection link={n.link} /></td>
                <td data-label="Takes Over" className="whitespace-nowrap">{n.ha_role === 'primary' ? 'Always first' : ORDER[i] || `#${i + 1}`}</td>
                <td data-label="Database Lag" className="whitespace-nowrap">{n.ha_role === 'primary' && n.db_lag_bytes == null ? '—' : formatBytes(n.db_lag_bytes)}</td>
                <td data-label="Version">{n.probe?.version || '—'}</td>
                <td className="text-right">
                  {may && <RowMenu label={n.hostname} items={[
                    { label: 'Change Role', onClick: () => setChanging(n) },
                    { label: 'Remove', danger: true, onClick: async () => {
                      if (await ask({ title: `Remove ${n.hostname} from the cluster?`, text: 'It stops getting copies of the data. To add it again, it has to join again.', action: 'Remove' })) remove.mutate(n.node_id || n.id);
                    } },
                  ]} />}
                </td>
              </tr>
            ))}
            {!nodes.length && <tr><td colSpan={8} className="text-center text-slate-500 py-6">{isLoading ? 'Loading…' : 'No servers yet'}</td></tr>}
          </tbody>
        </table>
      </div>

      {invites.length > 0 && (
        <div>
          <h3 className="font-semibold text-slate-900 mb-2">Pending Invites</h3>
          <div className="table-card table-stack">
            <table>
              <thead><tr><th>Label</th><th>Created By</th><th>Expires</th><th><span className="sr-only">Actions</span></th></tr></thead>
              <tbody>
                {invites.map(inv => (
                  <tr key={inv.id}>
                    <td className="font-medium text-slate-900">{inv.label || 'No label'}</td>
                    <td data-label="Created By">{inv.created_by_name || 'Admin'}</td>
                    <td data-label="Expires">{new Date(inv.expires_at).toLocaleDateString()}</td>
                    <td className="text-right">
                      <button type="button" className="font-medium text-red-700 hover:underline" onClick={async () => {
                        if (await ask({ title: 'Revoke this invite?', text: 'Nobody can join with its token any more.', action: 'Revoke' })) revoke.mutate(inv.id);
                      }}>Revoke</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Overview />

      {adding && <AddServer onClose={() => setAdding(false)} />}
      {changing && <ChangeRole node={changing} onClose={() => setChanging(null)} />}
    </div>
  );
}
