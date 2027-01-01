import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { byFailover } from '../../lib/failoverOrder';
import FailoverPriorityList from '../../components/FailoverPriorityList';
import SharedAddressStatus from '../../components/SharedAddressStatus';

const ROLE_COLOR = { primary: 'blue', standby: 'green', replica: 'slate' };
const ROLE_LABEL = { primary: 'Primary', standby: 'Standby', replica: 'Read Replica' };

const INPUT = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="font-normal text-slate-400 ml-1">— {hint}</span>}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Promote to Primary — only relevant when THIS node (whichever API the
// frontend is currently talking to) is a standby. There's no live primary
// to relay this through, by design — if you're looking at this on a
// standby's own UI, it's because the real primary is unreachable. Also
// surfaces the split-brain warning, since an old primary coming back
// online after another node was promoted has no way to find out except by
// asking that other node directly (see replaced.js in the backend).
// ---------------------------------------------------------------------------
function TwoPrimaries({ status }) {
  const { replaced_by: by, replaces = [] } = status;
  const box = 'bg-red-50 border border-red-300 rounded-xl p-4 mb-6 text-sm text-red-900';
  const addAgain = (
    <ol className="list-decimal ml-5 mt-2 space-y-1">
      <li>On the new primary, open this page and click <strong>+ Add Server</strong> to get an invite.</li>
      <li>On the old server, open this page at its own address and use <strong>Join a Primary Cluster</strong> with that invite. Everything stored on it is replaced with a copy from this primary.</li>
    </ol>
  );
  if (by) {
    return (
      <div className={box}>
        <p className="font-semibold mb-1">{by.node_id} took over from this server</p>
        <p>
          This server was away, and {by.node_id} is the primary now. DHCP and the shared address stay off here, so
          the two don't get in each other's way. Don't change anything on this server: its data is no longer
          up to date, and adding it to the cluster again replaces it with a copy from {by.node_id}.
        </p>
        {addAgain}
        <p className="mt-2">If {by.node_id} took over by mistake, turn it off first, then restart this server.</p>
      </div>
    );
  }
  if (replaces.length) {
    return (
      <div className={box}>
        <p className="font-semibold mb-1">The old primary, {replaces.map(r => r.node_id).join(', ')}, is on again</p>
        <p>
          This server took over and is the primary now. The old one still has its own copy of the data, which
          no longer gets any changes. Add it to the cluster again, or turn it off.
        </p>
        {addAgain}
      </div>
    );
  }
  return (
    <div className={box}>
      <p className="font-semibold mb-1">Two primary servers</p>
      <p>
        Another server in the cluster is also a primary right now. They don't copy from each other, and their
        data may already differ. Decide which one to keep and turn the other one off.
      </p>
    </div>
  );
}

function PromoteSection() {
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);

  const { data: self } = useQuery({
    queryKey: ['ha-role-check-self'],
    queryFn:  () => api.get('/ha/role-check'),
    refetchInterval: 15_000,
  });

  const { data: splitBrain } = useQuery({
    queryKey: ['ha-split-brain'],
    queryFn:  () => api.get('/ha/split-brain-status'),
    refetchInterval: 15_000,
  });

  const promote = useMutation({
    mutationFn: () => api.post('/ha/promote', { confirm: true }),
    onSuccess:  () => { setConfirming(false); qc.invalidateQueries(); },
  });

  return (
    <>
      {splitBrain?.detected && <TwoPrimaries status={splitBrain} />}

      {self?.in_recovery && (
        <div className="bg-white border border-amber-300 rounded-xl p-5 shadow-sm mb-8">
          <h2 className="font-semibold text-slate-800 mb-2">Promote This Node to Primary</h2>
          <p className="text-xs text-slate-500 mb-4">
            This node is currently a read-only standby. Promoting it makes its database writable and starts
            cron jobs (TLS renewal, blocklist sync, etc.) here — only do this if the actual primary is down and
            not coming back without intervention. If the old primary is still running anywhere, promoting this
            node will cause the two to diverge irrecoverably (split-brain).
          </p>
          {!confirming ? (
            <button onClick={() => setConfirming(true)} className="btn-secondary text-sm border-amber-400 text-amber-700">
              Promote to Primary…
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button onClick={() => promote.mutate()} disabled={promote.isPending} className="btn-primary text-sm bg-red-600 hover:bg-red-700">
                {promote.isPending ? 'Promoting…' : "Yes, I'm sure — promote now"}
              </button>
              <button onClick={() => setConfirming(false)} className="text-sm text-slate-500 hover:underline">
                Cancel
              </button>
            </div>
          )}
          {promote.error && <p className="text-red-600 text-sm mt-2">{promote.error.message}</p>}
          {promote.isSuccess && (
            <p className="text-green-600 text-sm mt-2">
              Promoted — this node's host-level watcher will flip its role and restart services within a minute.
            </p>
          )}
        </div>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Auto-Promotion — opt-in, off by default. A standby will only auto-promote
// itself once it has held the VRRP MASTER state AND independently confirmed
// the old primary is unreachable, continuously, for the configured grace
// period. With a 3rd+ node in the cluster, "confirmed unreachable" means a
// quorum of the OTHER nodes agree, not just this one's own view of the
// network — with only 2 nodes total there's no quorum to take and it falls
// back to this node's own judgment alone, which is meaningfully less safe
// (a network partition that isolates just the standby looks identical, from
// the standby's side, to the primary actually being dead). See ha.js's
// services/primaryVote.js for the exact logic.
// ---------------------------------------------------------------------------
function AutoPromoteSection() {
  const qc = useQueryClient();
  const [grace, setGrace] = useState(null);

  const { data: cfg = {} } = useQuery({
    queryKey: ['ha-auto-promote-config'],
    queryFn:  () => api.get('/ha/auto-promote-config'),
  });

  const { data: nodes = [] } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
  });

  const save = useMutation({
    mutationFn: (body) => api.put('/ha/auto-promote-config', body),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-auto-promote-config'] }),
  });

  const graceSeconds = grace ?? cfg.grace_seconds ?? 300;
  const otherNodes   = Math.max(0, (nodes?.length || 1) - 1);
  const hasQuorum    = otherNodes >= 2; // self + 2 others = 3 total, majority is possible

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-8">
      <h2 className="font-semibold text-slate-800 mb-2">Automatic Database Promotion</h2>
      <p className="text-xs text-slate-500 mb-4">
        When enabled, a standby that holds the floating IP and can't reach the primary for the grace period below
        will promote itself automatically, instead of waiting for an admin to click "Promote to Primary" manually.
      </p>

      <div className={`rounded-lg p-3 mb-4 text-xs ${hasQuorum ? 'bg-blue-50 border border-blue-200 text-blue-900' : 'bg-amber-50 border border-amber-300 text-amber-900'}`}>
        {hasQuorum ? (
          <p>
            <span className="font-semibold">{otherNodes} other nodes</span> in this cluster — quorum is possible.
            A standby will only auto-promote if a majority of the <em>other</em> nodes also can't reach the primary,
            not just its own view of the network.
          </p>
        ) : (
          <p>
            <span className="font-semibold">Only {otherNodes === 1 ? '1 other node' : 'one other node'} in this cluster</span> —
            there's no third node to break a tie. A standby's decision to auto-promote relies entirely on its own
            view of the network, which can't always tell "the primary is dead" apart from "I personally can't
            reach it right now" (a one-sided network partition). Adding a 3rd node lets the cluster require
            agreement before promoting, which is significantly safer. Until then, a false promotion would mean
            two writable databases that have diverged — recoverable only by manually picking one copy and
            discarding the other's writes since the split.
          </p>
        )}
      </div>

      <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer mb-4">
        <input
          type="checkbox"
          className="w-4 h-4 rounded"
          checked={cfg.enabled === true}
          onChange={e => save.mutate({ enabled: e.target.checked })}
        />
        Enable automatic promotion
      </label>

      <Field label="Grace period (seconds)" hint="how long the conditions above must hold continuously before promoting">
        <div className="flex items-center gap-2 max-w-xs">
          <input
            type="number"
            min="60"
            className={INPUT}
            value={graceSeconds}
            onChange={e => setGrace(e.target.value)}
            onBlur={() => { if (grace !== null) { save.mutate({ grace_seconds: grace }); setGrace(null); } }}
          />
          <span className="text-xs text-slate-400 whitespace-nowrap">({Math.round(graceSeconds / 60)} min)</span>
        </div>
      </Field>

      {save.error && <p className="text-red-600 text-sm mt-3">{save.error.message}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Join a Primary Cluster — run on the new server. Pairs with the "+ Add Server"
// invite made on the primary's own page. The server does the rest itself, see
// infrastructure/cluster-join.
// ---------------------------------------------------------------------------
const JOIN_STEPS = {
  waiting:    'Starting. This takes up to a minute.',
  connecting: 'Connecting to the primary\'s database.',
  copying:    'Copying the primary\'s database. With a lot of history this can take a while.',
  switching:  'Restarting as a standby.',
};

function JoinClusterSection() {
  const qc = useQueryClient();
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [token, setToken]           = useState('');
  const [confirming, setConfirming] = useState(false);

  // Fails while this server restarts. After that its sign-ins are the primary's.
  const { data: status, isError } = useQuery({
    queryKey: ['ha-join-status'],
    queryFn:  () => api.get('/ha/join-status'),
    refetchInterval: q => (q.state.data?.state === 'joining' ? 3000 : false),
    retry: false,
  });

  const join = useMutation({
    mutationFn: () => api.post('/ha/join-cluster', { primary_url: primaryUrl.trim(), token: token.trim() }),
    onSuccess:  () => { setToken(''); qc.invalidateQueries({ queryKey: ['ha-join-status'] }); },
    onSettled:  () => setConfirming(false),
  });

  const joining = status?.state === 'joining';
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-8">
      <h2 className="font-semibold text-slate-800 mb-1">Join a Primary Cluster</h2>
      {joining ? (
        <div role="status" className="text-sm text-slate-700 space-y-2 mt-2">
          <p className="font-medium">{isError ? JOIN_STEPS.switching : JOIN_STEPS[status.step]}</p>
          <p className="text-xs text-slate-500">
            You don't have to do anything. When it's done, this page asks you to sign in again. Use your account from
            the primary. If something goes wrong, this server goes back to how it was.
          </p>
        </div>
      ) : (
        <>
          <p className="text-xs text-slate-500 mb-4">
            Makes this new server a standby of an existing one. On the primary, click <strong>+ Add Server</strong> and
            enter the two values it shows.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
            <Field label="Primary URL">
              <input className={INPUT} placeholder="https://classguard.yourdomain.org"
                value={primaryUrl} onChange={e => setPrimaryUrl(e.target.value)} />
            </Field>
            <Field label="Invite Token">
              <input className={INPUT} placeholder="paste the token from the primary"
                value={token} onChange={e => setToken(e.target.value)} />
            </Field>
          </div>

          {status?.state === 'failed' && !join.isPending && (
            <p role="alert" className="text-sm mb-3 text-red-600">Joining didn't work. {status.error} To try again, make a new invite.</p>
          )}
          {join.error && <p role="alert" className="text-sm mb-3 text-red-600">{join.error.message}</p>}

          {confirming ? (
            <div className="bg-red-50 border border-red-200 rounded-lg p-4">
              <p className="text-sm text-red-900 mb-3">
                <strong>This deletes everything stored on this server</strong>, including its accounts, settings and
                history, and replaces it with a copy from the primary. Only do this on a new server, or on an old
                primary that another server replaced.
              </p>
              <div className="flex gap-2">
                <button onClick={() => join.mutate()} disabled={join.isPending}
                  className="bg-red-600 hover:bg-red-700 disabled:opacity-50 text-white text-sm font-medium px-4 py-2 rounded-lg">
                  {join.isPending ? 'Joining…' : 'Delete and Join'}
                </button>
                <button onClick={() => setConfirming(false)} disabled={join.isPending} className="btn-secondary text-sm">Cancel</button>
              </div>
            </div>
          ) : (
            <button onClick={() => { join.reset(); setConfirming(true); }} disabled={!primaryUrl.trim() || !token.trim()} className="btn-primary text-sm">
              Join Cluster
            </button>
          )}
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Database Replication section
// ---------------------------------------------------------------------------
function formatBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function DbReplicationSection() {
  const { data, isLoading } = useQuery({
    queryKey: ['ha-db-replication'],
    queryFn:  () => api.get('/ha/db-replication'),
    refetchInterval: 20_000,
  });

  const role     = data?.role;
  const replicas = data?.replicas || [];

  return (
    <div className="mb-8">
      <h2 className="font-semibold text-slate-800 mb-3">Database Replication</h2>

      {isLoading && <p className="text-sm text-slate-400">Checking replication status…</p>}

      {!isLoading && role === 'standby' && data.standby && (
        <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
          <div className="flex items-center gap-2 mb-2">
            <span className="w-2 h-2 bg-blue-400 rounded-full" />
            <span className="font-medium text-slate-800 text-sm">This node is a streaming replica</span>
          </div>
          <div className="text-xs text-slate-500">
            Replay lag: {data.standby.replay_lag_seconds != null ? `${Math.round(data.standby.replay_lag_seconds)}s` : '—'} ·
            {' '}Last replayed transaction: {data.standby.last_replay_at ? new Date(data.standby.last_replay_at).toLocaleTimeString() : '—'}
          </div>
        </div>
      )}

      {!isLoading && role === 'primary' && replicas.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-5">
          <h3 className="font-semibold text-amber-900 mb-1.5">No streaming replicas detected — single point of failure</h3>
          <p className="text-sm text-amber-800 mb-3">
            This PostgreSQL instance has no replicas connected. If it goes down, the DNS engine keeps filtering using
            its locally cached Redis policy snapshot — students won't suddenly lose filtering — but no admin changes
            (new policies, blocklist syncs, user/group edits) can be made until the database is back.
          </p>
          <div className="text-xs text-amber-800 bg-amber-100/60 rounded-lg p-3">
            Add a second server with <strong>+ Add Server</strong> above. It copies this database by itself.
          </div>
        </div>
      )}

      {!isLoading && role === 'primary' && replicas.length > 0 && (
        <div className="flex flex-col gap-2">
          {replicas.map(r => {
            const lagBytes = r.replay_lag_bytes || 0;
            const healthy  = lagBytes < 8 * 1024 * 1024; // < 8MB behind
            return (
              <div key={`${r.application_name} ${r.client_addr}`} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm flex items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${healthy ? 'bg-green-400' : 'bg-amber-400'}`} />
                    <span className="font-medium text-slate-800 text-sm">{r.application_name || r.client_addr}</span>
                    <span className="text-xs text-slate-400">{r.client_addr}</span>
                  </div>
                  <div className="text-xs text-slate-500 mt-1">
                    State: {r.state} · Sync: {r.sync_state} · Replay lag: {formatBytes(lagBytes)}
                    {r.replay_lag_seconds != null && ` (${r.replay_lag_seconds < 1 ? 'under 1' : Math.round(r.replay_lag_seconds)} s)`}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// TLS Certificate (Let's Encrypt) section
// ---------------------------------------------------------------------------
function TlsSection() {
  const qc = useQueryClient();
  const [form, setForm]   = useState(null);
  const [manualRecord, setManualRecord] = useState(null);
  const [actionError, setActionError]   = useState('');

  const { data: tls = {} } = useQuery({
    queryKey: ['tls-config'],
    queryFn:  () => api.get('/tls'),
    refetchInterval: 30_000,
  });

  const cfg = form || tls;
  const set = (k, v) => setForm(p => ({ ...(p || tls), [k]: v }));

  const save = useMutation({
    mutationFn: () => api.put('/tls', form || tls),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['tls-config'] }),
  });

  const issue = useMutation({
    // Issuing reads the persisted DB config, not whatever's selected in the
    // form locally — save any pending edits first so "change provider, hit
    // Issue" in one motion issues against what's actually on screen, instead
    // of silently re-issuing with whatever provider was last saved.
    mutationFn: async () => {
      if (form) await api.put('/tls', form);
      return api.post('/tls/issue');
    },
    onSuccess:  () => { setForm(null); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const manualStart = useMutation({
    mutationFn: async () => {
      if (form) await api.put('/tls', form);
      return api.post('/tls/manual/start');
    },
    onSuccess:  (data) => { setForm(null); setManualRecord(data); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const manualConfirm = useMutation({
    mutationFn: () => api.post('/tls/manual/confirm'),
    onSuccess:  () => { setManualRecord(null); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const pendingManual = manualRecord || (tls.manual_challenge?.recordValue ? tls.manual_challenge : null);
  const daysLeft = tls.cert_expires_at ? Math.round((new Date(tls.cert_expires_at) - Date.now()) / 86_400_000) : null;

  return (
    <div className="mb-8">
      <h2 className="font-semibold text-slate-800 mb-3">TLS Certificate (Let's Encrypt)</h2>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-4">
        <p className="text-xs text-slate-500 mb-4">
          Issued via the DNS-01 challenge — Let's Encrypt verifies ownership through a DNS TXT record instead of an
          inbound HTTP request, so no port forwarding or public IP is required. The cert is issued for the VIP's
          hostname above and stored centrally, so every node in the cluster can serve it.
        </p>

        {tls.cert_pem_set && (
          <div className={`mb-4 text-sm px-3 py-2 rounded-lg border ${daysLeft != null && daysLeft < 14 ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-green-50 border-green-200 text-green-800'}`}>
            Certificate active — expires {tls.cert_expires_at ? new Date(tls.cert_expires_at).toLocaleDateString() : '—'}
            {daysLeft != null && ` (${daysLeft} days)`}
          </div>
        )}
        {tls.last_error && (
          <div className="mb-4 text-sm px-3 py-2 rounded-lg border bg-red-50 border-red-200 text-red-800">{tls.last_error}</div>
        )}

        <div className="grid md:grid-cols-2 gap-4 mb-4">
          <Field label="Domain" hint="public DNS name pointing at the VIP above">
            <input className={INPUT} value={cfg.domain || ''} onChange={e => set('domain', e.target.value)} placeholder="classguard.district.org" />
          </Field>
          <Field label="ACME contact email" hint="Let's Encrypt expiry notices">
            <input className={INPUT} value={cfg.acme_email || ''} onChange={e => set('acme_email', e.target.value)} placeholder="it@district.org" />
          </Field>
          <Field label="Validation method">
            <select className={INPUT + ' bg-white'} value={cfg.provider || 'manual'} onChange={e => set('provider', e.target.value)}>
              <option value="manual">Manual DNS — I'll add the TXT record myself</option>
              <option value="cloudflare">Cloudflare DNS</option>
              <option value="route53">AWS Route 53 DNS</option>
              <option value="http01">Port 80/443 — no DNS provider needed</option>
            </select>
          </Field>
          <Field label="Enable TLS">
            <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer mt-1.5">
              <input type="checkbox" className="w-4 h-4 rounded" checked={cfg.enabled === true} onChange={e => set('enabled', e.target.checked)} />
              Serve HTTPS using this certificate once issued
            </label>
          </Field>
        </div>

        {cfg.provider === 'cloudflare' && (
          <div className="grid md:grid-cols-2 gap-4 mb-4 pt-4 border-t border-slate-100">
            <Field label="Cloudflare API token" hint={tls.cloudflare_api_token_set ? 'set — leave blank to keep' : 'Zone:DNS:Edit permission'}>
              <input type="password" className={INPUT} value={cfg.cloudflare_api_token || ''} onChange={e => set('cloudflare_api_token', e.target.value)} placeholder={tls.cloudflare_api_token_set ? '••••••••' : ''} />
            </Field>
            <Field label="Zone ID" hint="optional — auto-detected from domain">
              <input className={INPUT} value={cfg.cloudflare_zone_id || ''} onChange={e => set('cloudflare_zone_id', e.target.value)} />
            </Field>
          </div>
        )}

        {cfg.provider === 'route53' && (
          <div className="grid md:grid-cols-2 gap-4 mb-4 pt-4 border-t border-slate-100">
            <Field label="Access Key ID">
              <input className={INPUT} value={cfg.route53_access_key_id || ''} onChange={e => set('route53_access_key_id', e.target.value)} />
            </Field>
            <Field label="Secret Access Key" hint={tls.route53_secret_access_key_set ? 'set — leave blank to keep' : undefined}>
              <input type="password" className={INPUT} value={cfg.route53_secret_access_key || ''} onChange={e => set('route53_secret_access_key', e.target.value)} placeholder={tls.route53_secret_access_key_set ? '••••••••' : ''} />
            </Field>
            <Field label="Hosted Zone ID" hint="optional — auto-detected from domain">
              <input className={INPUT} value={cfg.route53_hosted_zone_id || ''} onChange={e => set('route53_hosted_zone_id', e.target.value)} />
            </Field>
          </div>
        )}

        {cfg.provider === 'http01' && (
          <div className="mb-4 pt-4 border-t border-slate-100">
            <p className="text-xs text-slate-500">
              Let's Encrypt connects to <strong>this server on port 80</strong> directly to verify domain ownership —
              no DNS provider credentials needed. Your router/firewall must forward ports 80 and 443 from the
              internet to this server's IP, and the domain above must already resolve to that public address.
              Renews automatically, same as Cloudflare/Route 53.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-100">
          <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-secondary text-sm">
            {save.isPending ? 'Saving…' : 'Save Settings'}
          </button>

          {(cfg.provider === 'cloudflare' || cfg.provider === 'route53' || cfg.provider === 'http01') && (
            <button onClick={() => issue.mutate()} disabled={issue.isPending || !cfg.domain} className="btn-primary text-sm">
              {issue.isPending ? 'Issuing…' : tls.cert_pem_set ? 'Renew Certificate' : 'Issue Certificate'}
            </button>
          )}
        </div>

        {cfg.provider === 'manual' && (
          <div className="mt-4 pt-4 border-t border-slate-100">
            {!pendingManual ? (
              <div className="flex justify-end">
                <button onClick={() => manualStart.mutate()} disabled={manualStart.isPending || !cfg.domain} className="btn-primary text-sm">
                  {manualStart.isPending ? 'Requesting…' : 'Start — Get DNS Record'}
                </button>
              </div>
            ) : (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                <p className="text-sm text-blue-900 font-medium mb-2">Add this TXT record to your DNS zone:</p>
                <div className="bg-white border border-blue-200 rounded p-3 font-mono text-xs space-y-1 mb-3">
                  <div><span className="text-slate-400">Name:</span> {pendingManual.recordName}</div>
                  <div className="break-all"><span className="text-slate-400">Value:</span> {pendingManual.recordValue}</div>
                </div>
                <div className="flex justify-end">
                  <button onClick={() => manualConfirm.mutate()} disabled={manualConfirm.isPending} className="btn-primary text-sm">
                    {manualConfirm.isPending ? 'Verifying…' : "I've added the record — Verify & Issue"}
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {actionError && <p className="text-red-600 text-sm mt-3">{actionError}</p>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// VRRP / Virtual IP section
// ---------------------------------------------------------------------------
function VrrpSection() {
  const qc = useQueryClient();
  const [form, setForm] = useState(null);

  const { data: vrrp = {} } = useQuery({
    queryKey: ['ha-vrrp'],
    queryFn:  () => api.get('/ha/vrrp'),
  });

  const save = useMutation({
    mutationFn: () => api.put('/ha/vrrp', form || vrrp),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-vrrp'] }),
  });

  const cfg = form || vrrp;
  const set = (k, v) => setForm(p => ({ ...(p || vrrp), [k]: v }));

  return (
    <div className="mb-8">
      <h2 className="font-semibold text-slate-800 mb-3">Virtual IP (VRRP) — Failover Without a Shared Disk</h2>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-4">
        <p className="text-xs text-slate-500 mb-4">
          A virtual IP floats between nodes using <strong>keepalived</strong> — clients, switches, and TLS
          certificates only ever talk to one address, regardless of which physical node is currently active.
          Every server sets itself up within a few minutes after you save.
        </p>

        <div className="grid md:grid-cols-3 gap-4">
          <Field label="Virtual IP Address (VIP)" hint="shared between nodes">
            <input className={INPUT} value={cfg.vip_address || ''} onChange={e => set('vip_address', e.target.value)} placeholder="10.0.0.10" />
          </Field>
          <Field label="Subnet prefix length">
            <input type="number" className={INPUT} value={cfg.vip_prefix_len || 24} onChange={e => set('vip_prefix_len', parseInt(e.target.value))} min={1} max={32} />
          </Field>
          <Field label="Network interface" hint="on every node">
            <input className={INPUT} value={cfg.vip_interface || 'eth0'} onChange={e => set('vip_interface', e.target.value)} />
          </Field>
          <Field label="VRRP instance name">
            <input className={INPUT} value={cfg.vrrp_instance_name || 'CLASSGUARD_APPS'} onChange={e => set('vrrp_instance_name', e.target.value)} />
          </Field>
          <Field label="Virtual Router ID" hint="1–255, unique per VIP on this LAN">
            <input type="number" className={INPUT} value={cfg.vrrp_virtual_router_id || 51} onChange={e => set('vrrp_virtual_router_id', parseInt(e.target.value))} min={1} max={255} />
          </Field>
          <Field label="VRRP authentication password" hint={vrrp.vrrp_auth_password_set ? 'set — leave blank to keep' : undefined}>
            <input type="password" className={INPUT} value={cfg.vrrp_auth_password || ''} onChange={e => set('vrrp_auth_password', e.target.value)} placeholder={vrrp.vrrp_auth_password_set ? '••••••••' : ''} />
          </Field>
        </div>
        <div className="mt-4 pt-4 border-t border-slate-100">
          <FailoverPriorityList />
        </div>
        <div className="flex items-center gap-5 mt-4 pt-4 border-t border-slate-100">
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 rounded"
              checked={cfg.track_classguard_api !== false}
              onChange={e => set('track_classguard_api', e.target.checked)} />
            Fail over if the ClassGuard API stops responding <span className="text-slate-400">(needed for the primary to take the address back by itself)</span>
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 rounded"
              checked={cfg.track_freeradius === true}
              onChange={e => set('track_freeradius', e.target.checked)} />
            Fail over if FreeRADIUS stops responding <span className="text-slate-400">(only if you use Network Access (RADIUS))</span>
          </label>
        </div>
        <div className="flex justify-end mt-4">
          <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">
            {save.isPending ? 'Saving…' : 'Save VIP Configuration'}
          </button>
        </div>
      </div>
    </div>
  );
}

function RoleBadge({ role }) {
  const color = ROLE_COLOR[role] || 'slate';
  return (
    <span className={`px-2 py-0.5 rounded text-xs font-semibold bg-${color}-100 text-${color}-700`}>
      {ROLE_LABEL[role] || role}
    </span>
  );
}

function StatusDot({ healthy, secondsSinceSeen }) {
  if (healthy)
    return <span className="text-xs font-medium text-green-600 flex items-center gap-1"><span className="w-2 h-2 bg-green-400 rounded-full" />Online</span>;
  if (secondsSinceSeen != null && secondsSinceSeen < 90)
    return <span className="text-xs font-medium text-yellow-600 flex items-center gap-1"><span className="w-2 h-2 bg-yellow-400 rounded-full" />Slow</span>;
  return <span className="text-xs font-medium text-red-500 flex items-center gap-1"><span className="w-2 h-2 bg-red-400 rounded-full" />Offline</span>;
}

// This server's connection to that one. Only the servers it calls have one.
const LINKS = {
  encrypted: ['text-green-700 bg-green-50', 'Encrypted connection'],
  waiting:   ['text-amber-700 bg-amber-50', 'Connection not encrypted yet. Update every server to the same version.'],
  failed:    ['text-red-700 bg-red-50',     'No encrypted connection, so nothing is sent to this server'],
};
function LinkStatus({ link }) {
  const [style, text] = LINKS[link?.state] || [];
  if (!text) return null;
  return (
    <div className={`mt-2 mr-2 inline-flex items-center text-xs rounded px-2 py-0.5 ${style}`}>
      {text}{link.problem ? ` (${link.problem})` : ''}
    </div>
  );
}

// Whether that server has the key that signs the Chrome extension.
const EXTENSION_KEYS = {
  ok:         ['text-green-700 bg-green-50', 'Has the extension key'],
  missing:    ['text-amber-700 bg-amber-50', 'No extension key yet. ClassGuard adds it by itself within a few minutes.'],
  different:  ['text-red-700 bg-red-50',     'Has another extension key than the primary. Chromebooks would not update from this server.'],
  unreadable: ['text-red-700 bg-red-50',     'The extension key in this server\'s settings file can\'t be read'],
};
const COPY_PROBLEMS = {
  waiting:       () => 'Gets no changes right now, because its source for the database is gone. It looks for the new primary by itself.',
  two_primaries: c => `Two servers say they are the primary: ${c.names.join(' and ')}. Until only one does, this server doesn't switch to either. Turn off the one that shouldn't be, or add it to the cluster again.`,
  needs_copy:    c => `Can't go on copying from ${c.primary}. To get a fresh copy, open this server at its own address and use Join a Primary Cluster here on High Availability. That replaces the data stored on it.`,
};
function CopyProblem({ copy }) {
  const text = COPY_PROBLEMS[copy?.state]?.(copy);
  if (!text) return null;
  return <p role="alert" className="mt-2 text-xs rounded px-2 py-1 bg-red-50 text-red-700">{text}</p>;
}

function ExtensionKeyStatus({ status }) {
  const [style, text] = EXTENSION_KEYS[status?.state] || [];
  if (!text) return null;
  return (
    <div className={`mt-2 mr-2 inline-flex items-center text-xs rounded px-2 py-0.5 ${style}`}>
      {status.reason ? `No extension key yet. ${status.reason}` : text}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add Server Modal
// ---------------------------------------------------------------------------
function AddServerModal({ onClose, qc }) {
  const [label, setLabel]   = useState('');
  const [invite, setInvite] = useState(null);
  const [copied, setCopied] = useState(false);

  const create = useMutation({
    mutationFn: () => api.post('/ha/invites', { label: label.trim() || null, ha_role: 'standby', expires_hours: 168 }),
    onSuccess: (data) => {
      setInvite(data);
      qc.invalidateQueries({ queryKey: ['ha-invites'] });
    },
  });

  const primaryUrl = window.location.origin;

  function copyToken() {
    navigator.clipboard.writeText(invite?.token || '').then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg p-6">
        <h3 className="font-bold text-slate-900 text-lg mb-4">Add a Server to the Cluster</h3>

        {!invite ? (
          <>
            <div className="space-y-4 mb-6">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-1">Label <span className="text-slate-400 font-normal">(optional)</span></label>
                <input
                  className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-500"
                  placeholder="e.g. Secondary — Building B"
                  value={label}
                  onChange={e => setLabel(e.target.value)}
                />
              </div>
            </div>
            {create.error && <p role="alert" className="text-sm text-red-600 mb-3">{create.error.message}</p>}
            <div className="flex justify-end gap-2">
              <button onClick={onClose} className="btn-secondary text-sm">Cancel</button>
              <button
                onClick={() => create.mutate()}
                disabled={create.isPending}
                className="btn-primary text-sm"
              >
                {create.isPending ? 'Generating…' : 'Generate Invite Token'}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="bg-green-50 border border-green-200 rounded-lg px-4 py-3 mb-4 text-sm text-green-800">
              Invite token generated — valid for <strong>7 days</strong>, single-use. Copy it now: it isn't shown again. It gives full access to this cluster, so only share it with whoever sets up the new server.
            </div>

            <p className="text-sm text-slate-600 mb-3">
              Install ClassGuard on the new server and open <strong>that server's own</strong> address. Go
              to <strong>High Availability → Join a Primary Cluster</strong> and enter these two values:
            </p>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Primary URL</label>
                <div className="bg-slate-900 text-green-300 text-xs rounded-lg p-3 break-all">{primaryUrl}</div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Invite Token</label>
                <div className="relative">
                  <pre className="bg-slate-900 text-green-300 text-xs rounded-lg p-3 pr-20 max-h-32 overflow-y-auto whitespace-pre-wrap break-all">
                    {invite.token}
                  </pre>
                  <button
                    onClick={copyToken}
                    className="absolute top-2 right-2 text-xs bg-slate-700 hover:bg-slate-600 text-slate-200 px-2 py-1 rounded"
                  >
                    {copied ? '✓ Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>

            <p className="text-xs text-slate-500 mt-3">
              Use the button to copy all of it: it also holds this server's certificate, so the new server knows
              it's talking to the right one. Both servers need the same version of ClassGuard.
              The new server then appears in this list by itself. You can revoke the token from the Pending Invites section below if unused.
            </p>

            <div className="flex justify-end mt-4">
              <button onClick={onClose} className="btn-primary text-sm">Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Change Role Modal
// ---------------------------------------------------------------------------
function ChangeRoleModal({ node, onClose, qc }) {
  const [newRole, setNewRole] = useState(node.ha_role);

  const updateRole = useMutation({
    mutationFn: ha_role => api.put(`/ha/nodes/${node.node_id}/role`, { ha_role }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['ha-nodes'] }); onClose(); },
  });

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-sm p-6">
        <h3 className="font-bold text-slate-900 mb-4">Change Role — {node.hostname}</h3>
        <div className="flex flex-col gap-2 mb-4">
          {['primary', 'standby', 'replica'].map(r => (
            <label key={r} className="flex items-center gap-2 text-sm cursor-pointer">
              <input type="radio" name="ha_role" value={r} checked={newRole === r} onChange={() => setNewRole(r)} />
              <RoleBadge role={r} />
            </label>
          ))}
        </div>
        <p className="text-xs text-slate-500 mb-4">
          Changing to <strong>primary</strong> does not demote other primaries automatically — coordinate to avoid split-brain.
        </p>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="btn-secondary text-sm">Cancel</button>
          <button
            onClick={() => updateRole.mutate(newRole)}
            disabled={updateRole.isPending}
            className="btn-primary text-sm"
          >
            {updateRole.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Firewall / Ports reference — built after a real host-firewall lockdown
// (ufw + fail2ban) on classguard-1 surfaced that nobody had this written
// down anywhere: which ports are pure LAN traffic between nodes, vs. which
// (if any) actually need forwarding through the district's edge
// router/firewall for something outside this network to reach the server.
// Pulls live values (VIP, peer node, VPN enabled) where possible so this
// doesn't silently go stale as the deployment changes; the rest is fixed
// reference content describing what ClassGuard itself needs, since this
// tool has no visibility into the actual router/edge firewall config.
// ---------------------------------------------------------------------------
function PortRow({ port, label, note }) {
  return (
    <tr className="border-b border-slate-50 last:border-0">
      <td className="py-2 pr-4 font-mono text-xs text-slate-700 whitespace-nowrap">{port}</td>
      <td className="py-2 pr-4 text-sm text-slate-800">{label}</td>
      <td className="py-2 text-xs text-slate-500">{note}</td>
    </tr>
  );
}

function FirewallSection() {
  const { data: vrrp = {} } = useQuery({
    queryKey: ['ha-vrrp'],
    queryFn:  () => api.get('/ha/vrrp'),
  });
  const { data: nodes = [] } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
  });
  const { data: vpnConfig = {} } = useQuery({
    queryKey: ['vpn-config'],
    queryFn:  () => api.get('/vpn/config').catch(() => ({})),
  });
  const { data: tlsConfig = {} } = useQuery({
    queryKey: ['tls-config'],
    queryFn:  () => api.get('/tls'),
  });

  const vip = vrrp.vip_address || '<VIP not configured yet — see above>';
  const usesHttp01 = tlsConfig.provider === 'http01';
  const peer = nodes.find(n => n.ha_role !== 'primary') || nodes[1];
  const peerLabel = peer ? `${peer.hostname} (${peer.api_url?.replace(/^https?:\/\//, '') || '?'})` : 'the other node';

  return (
    <div className="mb-8">
      <h2 className="font-semibold text-slate-800 mb-3">Firewall / Ports Reference</h2>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-1">Between cluster nodes (LAN-internal)</h3>
        <p className="text-xs text-slate-500 mb-3">
          classguard-1 and {peerLabel} must be able to reach each other on these — they should be on the same
          network segment (VRRP's multicast heartbeat doesn't route across subnets without extra config).
          None of this needs to leave your network.
        </p>
        <table className="w-full text-left">
          <tbody>
            <PortRow port="protocol 112 (VRRP)" label="Failover heartbeat (keepalived)" note="Multicast 224.0.0.18 — must not be filtered by any switch ACL between nodes" />
            <PortRow port="TCP 5432" label="PostgreSQL streaming replication" note={`Currently restricted to ${peer?.api_url?.replace(/^https?:\/\//, '') || 'the peer node'} only via ufw`} />
            <PortRow port="TCP 8001" label="DHCP servers copying each other's leases" note="Encrypted, and only the two servers can use it" />
            <PortRow port="TCP 80" label="Inter-node API calls (update scheduling, log/event forwarding, health checks)" note="Plain HTTP — internal traffic only, never exposed to the internet" />
          </tbody>
        </table>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm mb-4">
        <h3 className="text-sm font-semibold text-slate-700 mb-1">Router / edge firewall — inbound from outside your network</h3>
        <p className="text-xs text-slate-500 mb-3">
          Forward these to the virtual IP (<code className="bg-slate-100 px-1 rounded">{vip}</code>), not a
          single node's own address — that way port-forwards keep working through a failover.
        </p>
        <table className="w-full text-left">
          <tbody>
            <PortRow
              port="UDP 500 + UDP 4500"
              label="VPN (IKEv2 + NAT-T)"
              note={vpnConfig.enabled ? `Needed — VPN is enabled. Forward to ${vip}.` : 'Not needed right now — VPN is disabled in Settings'}
            />
            <PortRow
              port="TCP 80 + 443"
              label="Admin UI / Chrome extension sync for off-campus devices"
              note={
                usesHttp01
                  ? 'Required right now — TLS is set to HTTP-01 validation (Settings above), which needs Let\'s Encrypt to reach this server directly on 80/443 to renew. Switching to a DNS-01 provider (Cloudflare/Route53) would remove this requirement.'
                  : 'Optional — only forward this if students/staff need extension policy sync or you need remote admin access from outside. Many districts intentionally leave this LAN/VPN-only.'
              }
            />
          </tbody>
        </table>
      </div>

      <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
        <h3 className="text-sm font-semibold text-amber-900 mb-1.5">Do not forward these</h3>
        <p className="text-xs text-amber-800">
          SSH (22), PostgreSQL (5432), DNS (53), DHCP (67) — these are LAN-only by design. SSH especially:
          if you need remote shell access, use the VPN above rather than exposing 22 to the internet.
        </p>
        <p className="text-xs text-amber-800 mt-2">
          {usesHttp01
            ? 'Your TLS setup currently uses HTTP-01 validation, which is the one exception — see the 80/443 row above, that one does need forwarding for certificate renewal.'
            : "TLS certificate renewal uses DNS-01 validation here, which needs no inbound port at all — don't forward anything just for Let's Encrypt to keep working."}
        </p>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main Page
// ---------------------------------------------------------------------------
export default function HaPage() {
  const qc = useQueryClient();
  const isSuperAdmin = useAuth().user?.role === 'superadmin';
  const [showAdd, setShowAdd]       = useState(false);
  const [roleModal, setRoleModal]   = useState(null);

  const { data: nodes = [], isLoading, dataUpdatedAt } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
    refetchInterval: 15_000,
  });

  const { data: summary = [] } = useQuery({
    queryKey: ['ha-summary'],
    queryFn:  () => api.get('/ha/summary'),
    refetchInterval: 30_000,
  });

  const { data: invites = [] } = useQuery({
    queryKey: ['ha-invites'],
    queryFn:  () => api.get('/ha/invites'),
    enabled:  isSuperAdmin,
    refetchInterval: 30_000,
  });

  const removeNode = useMutation({
    mutationFn: nodeId => api.delete(`/ha/nodes/${nodeId}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ha-nodes'] }),
  });

  const revokeInvite = useMutation({
    mutationFn: id => api.delete(`/ha/invites/${id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['ha-invites'] }),
  });

  const onlineCount  = nodes.filter(n => n.healthy).length;
  const primaryCount = summary.find(s => s.ha_role === 'primary')?.count || 0;
  const standbyCount = summary.find(s => s.ha_role === 'standby')?.count || 0;

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-start justify-between mb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">High Availability</h1>
          <p className="text-slate-500 text-sm mt-0.5">Multi-server cluster management and health monitoring</p>
        </div>
        {isSuperAdmin && (
          <button onClick={() => setShowAdd(true)} className="btn-primary text-sm">
            + Add Server
          </button>
        )}
      </div>

      <PromoteSection />
      <AutoPromoteSection />

      {/* Summary cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
        {[
          { label: 'Total Nodes',   value: nodes.length,  color: 'slate' },
          { label: 'Online',        value: onlineCount,   color: 'green' },
          { label: 'Primary',       value: primaryCount,  color: 'blue'  },
          { label: 'Standby',       value: standbyCount,  color: 'green' },
        ].map(c => (
          <div key={c.label} className="bg-white border border-slate-200 rounded-xl p-4 shadow-sm text-center">
            <div className={`text-3xl font-bold text-${c.color}-600`}>{c.value}</div>
            <div className="text-xs text-slate-500 mt-1">{c.label}</div>
          </div>
        ))}
      </div>

      <SharedAddressStatus />

      {removeNode.error && <p className="text-red-600 text-sm mb-3">{removeNode.error.message}</p>}
      {removeNode.data?.data?.still_copying && (
        <div className="bg-red-50 border border-red-300 rounded-xl p-4 mb-6 text-sm text-red-900">
          <b>{removeNode.variables} is removed, but may still copy the database.</b> Turn that server off, or take it off the network.
        </div>
      )}

      {/* Cluster nodes */}
      <div className="flex items-center justify-between mb-3">
        <h2 className="font-semibold text-slate-800">Cluster Nodes</h2>
        <span className="text-xs text-slate-400">
          Last probed: {dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString() : '—'} · auto-refreshes every 15s
        </span>
      </div>

      {isLoading && <p className="text-sm text-slate-400">Loading nodes…</p>}

      <div className="flex flex-col gap-3 mb-8">
        {[...nodes].sort(byFailover).map((n, i) => (
          <div key={n.id}
            className={`bg-white border rounded-xl p-5 shadow-sm ${n.healthy ? 'border-slate-200' : 'border-red-200 bg-red-50/30'}`}>
            <div className="flex items-start gap-4">
              <div className="text-2xl">{n.ha_role === 'primary' ? '🖥️' : '🔄'}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-mono text-slate-400">#{i + 1}</span>
                  <span className="font-semibold text-slate-900">{n.hostname}</span>
                  <RoleBadge role={n.ha_role} />
                  <StatusDot healthy={n.healthy} secondsSinceSeen={n.seconds_since_seen} />
                  {n.probe?.version && <span className="text-xs text-slate-400">v{n.probe.version}</span>}
                </div>
                <div className="mt-1 text-xs text-slate-500 font-mono">{n.api_url || <span className="text-amber-500">No API URL — health probing disabled</span>}</div>
                <div className="mt-2 grid grid-cols-2 md:grid-cols-4 gap-3 text-xs text-slate-500">
                  <div><span className="font-medium">Node ID:</span> {n.node_id || n.id.slice(0, 8)}</div>
                  <div><span className="font-medium">Failover priority:</span> {n.ha_role === 'primary' ? 'Primary, always first' : n.failover_priority ?? 100}</div>
                  <div><span className="font-medium">Last seen:</span> {n.seconds_since_seen == null ? 'Never' : n.seconds_since_seen < 60 ? 'Just now' : `${Math.round(n.seconds_since_seen / 60)}m ago`}</div>
                  <div><span className="font-medium">Database lag:</span> {formatBytes(n.db_lag_bytes)}</div>
                </div>
                <LinkStatus link={n.link} />
                <ExtensionKeyStatus status={n.extension_key} />
                <CopyProblem copy={n.copy} />
                {n.healthy && n.probe && (
                  <div className="mt-2 inline-flex items-center gap-1 text-xs text-green-600 bg-green-50 rounded px-2 py-0.5">
                    /health: {n.probe.status}
                  </div>
                )}
              </div>
              {isSuperAdmin && <div className="flex flex-col gap-1 items-end flex-shrink-0">
                <button
                  onClick={() => setRoleModal(n)}
                  className="text-xs text-primary-600 hover:underline"
                >
                  Change Role
                </button>
                <button
                  onClick={() => { if (confirm(`Remove node "${n.hostname}" from the cluster?`)) removeNode.mutate(n.node_id || n.id); }}
                  className="text-xs text-red-500 hover:underline"
                >
                  Remove
                </button>
              </div>}
            </div>
          </div>
        ))}

        {!isLoading && nodes.length === 0 && (
          <div className="text-center py-12 text-slate-400 text-sm border border-dashed border-slate-200 rounded-xl">
            No nodes registered yet.{' '}
            {isSuperAdmin && <button onClick={() => setShowAdd(true)} className="text-primary-600 hover:underline">Add the first server →</button>}
          </div>
        )}
      </div>

      {/* Pending invites */}
      {invites.length > 0 && (
        <div className="mb-8">
          <h2 className="font-semibold text-slate-800 mb-3">Pending Invites</h2>
          <div className="flex flex-col gap-2">
            {invites.map(inv => (
              <div key={inv.id} className="bg-amber-50 border border-amber-200 rounded-xl px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-medium text-slate-800 text-sm">{inv.label || 'Unnamed invite'}</span>
                    <RoleBadge role={inv.ha_role} />
                  </div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Created by {inv.created_by_name || 'admin'} · expires {new Date(inv.expires_at).toLocaleDateString()}
                  </div>
                </div>
                <button
                  onClick={() => { if (confirm('Revoke this invite token?')) revokeInvite.mutate(inv.id); }}
                  className="text-xs text-red-500 hover:underline flex-shrink-0"
                >
                  Revoke
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <JoinClusterSection />

      <DbReplicationSection />

      <VrrpSection />

      <TlsSection />

      <FirewallSection />

      {/* Setup guide */}
      <div className="bg-blue-50 border border-blue-200 rounded-xl p-5">
        <h3 className="font-semibold text-blue-900 mb-2">How to add a server</h3>
        <ol className="text-sm text-blue-800 space-y-1.5 list-decimal list-inside">
          <li>On <strong>this</strong> (primary) server, click <strong>+ Add Server</strong> above and generate an invite token.</li>
          <li>Open the <strong>new</strong> server at its own address, go to High Availability → <strong>Join a Primary Cluster</strong>, and enter this server's URL and the token. Both servers need the same version.</li>
          <li>The new server replaces everything stored on it with a copy from this one and restarts as a standby. That takes a few minutes, and it appears in the Cluster Nodes list above.</li>
          <li>DNS and DHCP don't need the virtual IP: every server answers DNS on its own address, and your router sends DHCP requests to both servers. Configure a VRRP virtual IP below for this site and Wi-Fi sign-in.</li>
        </ol>
      </div>

      {showAdd  && <AddServerModal onClose={() => setShowAdd(false)} qc={qc} />}
      {roleModal && <ChangeRoleModal node={roleModal} onClose={() => setRoleModal(null)} qc={qc} />}
    </div>
  );
}
