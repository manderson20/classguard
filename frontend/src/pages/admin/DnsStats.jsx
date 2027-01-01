import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  AreaChart, Area, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import api from '../../lib/api';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';

const PRESETS = [
  { label: '1h',  hours: 1,   bucket: '1hour' },
  { label: '24h', hours: 24,  bucket: '1hour' },
  { label: '7d',  hours: 168, bucket: '1day'  },
  { label: '30d', hours: 720, bucket: '1day'  },
];

function transformTrend(rows) {
  const map = {};
  rows.forEach(r => {
    const key = r.bucket;
    if (!map[key]) map[key] = { label: '', allowed: 0, blocked: 0, unknown: 0 };
    map[key].label = new Date(key).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    map[key][r.action] = parseInt(r.total_queries, 10);
  });
  return Object.values(map);
}

export default function DnsStats() {
  const [preset, setPreset] = useState(PRESETS[1]);

  const { data: summary, isLoading: sLoading } = useQuery({
    queryKey: ['dns-summary', preset.hours],
    queryFn:  () => api.get(`/dns/summary?hours=${preset.hours}`),
    refetchInterval: 60_000,
  });

  // The window is computed at fetch time, not render time: with from/to in
  // the query key, every render minted a new key, so each response re-rendered
  // into yet another fetch — the chart sat in its loading state forever while
  // the page hammered /dns/stats several times a second.
  const { data: trend = [], isLoading: tLoading } = useQuery({
    queryKey: ['dns-stats', preset.bucket, preset.hours],
    queryFn:  () => {
      const from = new Date(Date.now() - preset.hours * 3600_000).toISOString();
      const to   = new Date().toISOString();
      return api.get(`/dns/stats?bucket=${preset.bucket}&from=${from}&to=${to}`);
    },
    refetchInterval: 60_000,
  });

  const chartData  = transformTrend(trend);
  const topDomains = summary?.top_blocked_domains || [];
  const topStudents = summary?.top_active_students || [];

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader
        title="DNS Statistics"
        actions={
          <Choice label="Time period" options={PRESETS.map(p => [p.label, p.label])}
            value={preset.label} onChange={label => setPreset(PRESETS.find(p => p.label === label))} />
        }
      >
        How many website lookups were allowed and blocked.
      </PageHeader>

      {/* Summary cards */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mb-5">
        {[
          { label: 'Total Queries', value: summary?.total },
          { label: 'Allowed',       value: summary?.allowed },
          { label: 'Blocked',       value: summary?.blocked },
          { label: 'Block Rate',    value: summary ? `${summary.block_rate}%` : null },
          { label: 'Cache Hit Rate', value: summary?.cache_hit_rate != null ? `${summary.cache_hit_rate}%` : 'n/a' },
        ].map(c => (
          <div key={c.label} className="card p-4">
            <div className="text-2xl font-bold text-slate-900">
              {sLoading ? '…' : (typeof c.value === 'number' ? c.value.toLocaleString() : c.value) ?? '—'}
            </div>
            <div className="text-xs font-semibold text-slate-500 mt-0.5">{c.label}</div>
          </div>
        ))}
      </div>

      {/* Trend chart */}
      <div className="card p-5 mb-6">
        <h2 className="font-semibold text-slate-900 mb-4">Query Volume</h2>
        {tLoading ? (
          <div className="h-48 flex items-center justify-center text-slate-500 text-sm">Loading…</div>
        ) : chartData.length === 0 ? (
          <div className="h-48 flex items-center justify-center text-slate-500 text-sm">No data for this period</div>
        ) : (
          <ResponsiveContainer width="100%" height={220}>
            <AreaChart data={chartData} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
              <defs>
                <linearGradient id="gA" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#22c55e" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#22c55e" stopOpacity={0} />
                </linearGradient>
                <linearGradient id="gB" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#ef4444" stopOpacity={0.25} />
                  <stop offset="95%" stopColor="#ef4444" stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
              <XAxis dataKey="label" tick={{ fontSize: 10 }} interval="preserveStartEnd" />
              <YAxis tick={{ fontSize: 10 }} width={42} />
              <Tooltip />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Area type="monotone" dataKey="allowed" stroke="#22c55e" fill="url(#gA)" strokeWidth={2} />
              <Area type="monotone" dataKey="blocked" stroke="#ef4444" fill="url(#gB)" strokeWidth={2} />
              <Area type="monotone" dataKey="unknown" stroke="#94a3b8" fill="none" strokeDasharray="4 2" strokeWidth={1} />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top blocked domains */}
        <div className="card p-5">
          <h2 className="font-semibold text-slate-900 mb-4">Top Blocked Domains</h2>
          {topDomains.length === 0 ? (
            <div className="text-slate-500 text-sm py-6 text-center">No blocked queries in this period</div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={topDomains.slice(0, 8)} layout="vertical" margin={{ left: 8, right: 8 }}>
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="domain" tick={{ fontSize: 10 }} width={130} />
                <Tooltip />
                <Bar dataKey="count" fill="#ef4444" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>

        {/* Top active students */}
        <div className="card p-5">
          <h2 className="font-semibold text-slate-900 mb-4">Most Active Students</h2>
          {topStudents.length === 0 ? (
            <div className="text-slate-500 text-sm py-6 text-center">No student data in this period</div>
          ) : (
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={topStudents.slice(0, 8)} layout="vertical" margin={{ left: 8, right: 8 }}>
                <XAxis type="number" tick={{ fontSize: 10 }} />
                <YAxis type="category" dataKey="student_name" tick={{ fontSize: 10 }} width={110} />
                <Tooltip />
                <Bar dataKey="count" fill="#3b82f6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
}
