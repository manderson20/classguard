import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiAccountGroupOutline, mdiChartBar, mdiLanConnect, mdiShieldOutline } from '@mdi/js';
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer } from 'recharts';
import api from '../../lib/api';
import { mayOpen } from '../../lib/access';
import { useAuth } from '../../contexts/AuthContext';
import Avatar from '../../components/Avatar';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';

// One box of the dashboard, with its link or button beside the title.
function Box({ title, action, children }) {
  return (
    <section className="card p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="font-semibold text-slate-900">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

const LINK = 'inline-flex items-center text-sm font-medium text-primary-700 hover:underline disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:-my-2.5';

// Basic upstream internet/DNS connectivity status — for a district running
// without a separate NMS (Zabbix etc.) to get a quick answer to "is it DNS,
// or the internet connection itself" without digging through logs. See
// backend/src/services/internetHealth.js for what's actually checked.
function InternetHealthCard({ data, onCheckNow, checking }) {
  const latest  = data?.latest;
  const history = data?.history || [];

  const lines = latest && [
    ['DNS Resolution', latest.dns_ok, latest.dns_ok ? `${latest.dns_latency_ms}ms via ${latest.dns_server}` : latest.dns_error],
    ['Internet Connectivity', latest.ip_ok, latest.ip_ok ? `${latest.ip_latency_ms}ms via ${latest.ip_target}` : latest.ip_error],
  ];

  return (
    <Box title="Internet Health" action={
      <button type="button" onClick={onCheckNow} disabled={checking} className={LINK}>{checking ? 'Checking…' : 'Check Now'}</button>
    }>
      {!latest ? <p className="text-slate-500 text-sm py-4 text-center">No checks yet</p> : (
        <>
          <ul className="space-y-3 text-sm">
            {lines.map(([label, ok, detail]) => (
              <li key={label} className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                  <span className="block text-slate-800">{label}</span>
                  {detail && <span className="block text-xs text-slate-500 break-words">{detail}</span>}
                </span>
                <Status kind={ok ? 'good' : 'bad'}>{ok ? 'OK' : 'Down'}</Status>
              </li>
            ))}
          </ul>
          {history.length > 1 && (
            <div className="flex gap-0.5 flex-wrap mt-4">
              {history.slice().reverse().map(h => (
                <span
                  key={h.id}
                  title={`${new Date(h.checked_at).toLocaleTimeString()}: DNS ${h.dns_ok ? 'OK' : 'down'}, Internet ${h.ip_ok ? 'OK' : 'down'}`}
                  className={`w-2.5 h-4 rounded-sm ${h.dns_ok && h.ip_ok ? 'bg-green-400' : 'bg-red-400'}`}
                />
              ))}
            </div>
          )}
          <p className="text-xs text-slate-500 mt-3">Last checked {new Date(latest.checked_at).toLocaleTimeString()}</p>
        </>
      )}
    </Box>
  );
}

function transformTrend(rows) {
  const map = {};
  rows.forEach(r => {
    const key = r.bucket;
    if (!map[key]) map[key] = { t: new Date(key).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }), allowed: 0, blocked: 0 };
    map[key][r.action] = parseInt(r.count, 10);
  });
  return Object.values(map);
}

export default function AdminDashboard() {
  const queryClient = useQueryClient();
  const { user, can } = useAuth();

  const { data: dns, isLoading: dnsLoading } = useQuery({
    queryKey:        ['dns-summary'],
    queryFn:         () => api.get('/dns/summary?hours=24'),
    refetchInterval: 60_000,
  });

  const { data: health, isPending: healthPending } = useQuery({
    queryKey:        ['health'],
    queryFn:         () => fetch('/health').then(r => r.json()),
    refetchInterval: 30_000,
  });

  const { data: internet } = useQuery({
    queryKey:        ['internet-health'],
    queryFn:         () => api.get('/internet-health/status'),
    refetchInterval: 60_000,
    retry:           false,
    enabled:         can('internet_monitoring.view'),
  });

  const checkInternetNow = useMutation({
    mutationFn: () => api.post('/internet-health/check'),
    onSuccess:  () => queryClient.invalidateQueries({ queryKey: ['internet-health'] }),
  });

  const logs = mayOpen(user, '/admin/dns/logs');
  const trend = dns ? transformTrend(dns.hourly_trend || []) : [];
  const blocked = dns?.top_blocked_domains || [];
  const students = (dns?.top_active_students || []).slice(0, 10);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Dashboard">Last 24 hours · auto-refreshes every minute</PageHeader>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mb-5 text-sm">
        <span className="font-semibold text-slate-700">System:</span>
        {healthPending ? <Status kind="wait">Checking…</Status>
          : <Status kind={health?.status === 'ok' ? 'good' : 'bad'}>{health?.status === 'ok' ? 'All systems operational' : 'Degraded'}</Status>}
        {health?.node && <span className="text-slate-500">Node: {health.node}</span>}
        {health?.version && <span className="text-slate-500">v{health.version}</span>}
      </div>

      {dns?.no_policies_since && (
        <div role="alert" className="mb-5 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <strong>The DNS filter hasn&apos;t been able to get its policies since {new Date(dns.no_policies_since).toLocaleTimeString([], { timeStyle: 'short' })}.</strong>{' '}
          Sites that only a policy blocks may open on devices without ClassGuard&apos;s Chrome extension. Downloaded blocklists still block.
          Restart the server if this stays.
        </div>
      )}

      <Numbers items={[
        ['Total Queries', dnsLoading ? '…' : dns?.total],
        ['Allowed', dnsLoading ? '…' : dns?.allowed, { tone: 'text-green-700' }],
        ['Blocked', dnsLoading ? '…' : dns?.blocked, { tone: 'text-red-700' }],
        ['Block Rate', dnsLoading ? '…' : `${dns?.block_rate ?? 0}%`, { note: 'of all queries' }],
      ]} />

      <div className="grid lg:grid-cols-3 gap-5 items-start">
        <div className="grid gap-5 lg:col-span-2 min-w-0">
          <Box title="Query Trend (24h)" action={
            <span className="flex gap-4 text-xs text-slate-600">
              {[['Allowed', 'bg-green-500'], ['Blocked', 'bg-red-500']].map(([name, color]) => (
                <span key={name} className="flex items-center gap-1.5"><span className={`w-2.5 h-2.5 rounded-sm ${color}`} />{name}</span>
              ))}
            </span>
          }>
            {trend.length === 0 ? (
              <div className="h-40 flex items-center justify-center text-slate-500 text-sm">No data yet</div>
            ) : (
            <ResponsiveContainer width="100%" height={230}>
              <AreaChart data={trend} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <defs>
                  <linearGradient id="gAllowed" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#22c55e" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="gBlocked" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%"  stopColor="#ef4444" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <XAxis dataKey="t" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
                <YAxis tick={{ fontSize: 10 }} width={40} />
                <Tooltip />
                <Area type="monotone" dataKey="allowed" stroke="#22c55e" fill="url(#gAllowed)" strokeWidth={2} />
                <Area type="monotone" dataKey="blocked" stroke="#ef4444" fill="url(#gBlocked)" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
            )}
          </Box>

          {students.length > 0 && (
            <Box title="Most Active Students (24h)" action={logs && <Link to="/admin/dns/logs" className={LINK}>View Logs</Link>}>
              <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
                {students.map(s => (
                  <li key={s.user_id}>
                    <Link to={`/admin/users/${s.user_id}`} className="flex items-center gap-3 p-2 -mx-2 rounded-lg hover:bg-slate-50 text-sm">
                      <Avatar name={s.student_name} />
                      <span className="min-w-0">
                        <span className="block font-medium text-slate-900 truncate">{s.student_name || 'Unknown'}</span>
                        <span className="block text-xs text-slate-500">{parseInt(s.count).toLocaleString()} queries</span>
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </Box>
          )}
        </div>

        <div className="grid gap-5 min-w-0">
          {can('internet_monitoring.view') && (
            <InternetHealthCard data={internet} onCheckNow={() => checkInternetNow.mutate()} checking={checkInternetNow.isPending} />
          )}

          <Box title="Top Blocked Domains" action={logs && <Link to="/admin/dns/logs?action=blocked" className={LINK}>View All</Link>}>
            {blocked.length === 0 ? <p className="text-slate-500 text-sm py-4 text-center">No blocked queries</p> : (
              <ol className="divide-y divide-slate-100 -my-2 text-sm">
                {blocked.map(d => (
                  <li key={d.domain} className="flex items-center justify-between gap-3 py-2">
                    <span className="truncate text-slate-800" title={d.domain}>{d.domain}</span>
                    <span className="font-semibold text-slate-700">{parseInt(d.count).toLocaleString()}</span>
                  </li>
                ))}
              </ol>
            )}
          </Box>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5">
        {[
          { to: '/admin/dns/stats',  icon: mdiChartBar,            label: 'DNS Statistics' },
          { to: '/admin/users',      icon: mdiAccountGroupOutline, label: 'Manage Users' },
          { to: '/admin/blocklists', icon: mdiShieldOutline,       label: 'Blocklists' },
          { to: '/admin/ipam',       icon: mdiLanConnect,          label: 'IP Management' },
        ].filter(item => mayOpen(user, item.to)).map(item => (
          <Link key={item.to} to={item.to} className="card p-4 flex items-center gap-3 text-sm font-medium text-slate-800 hover:bg-slate-50">
            <Icon path={item.icon} size={0.9} className="text-primary-600 flex-shrink-0" />{item.label}
          </Link>
        ))}
      </div>
    </div>
  );
}
