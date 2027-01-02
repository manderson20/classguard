import { useState } from 'react';
import { Link } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Icon } from '@mdi/react';
import { mdiChevronRight } from '@mdi/js';
import api from '../../../lib/api';
import Choice from '../../../components/page/Choice';
import EmptyRow from '../../../components/page/EmptyRow';
import Numbers from '../../../components/page/Numbers';
import Filters from './Filters';

const day = (date) => new Date(`${date}T12:00`).toLocaleDateString([], { month: 'short', day: 'numeric' });

function Share({ value, of, text }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-primary-100">
        <span className="block h-full rounded-full bg-primary-600" style={{ width: `${of ? Math.min(100, (value / of) * 100) : 0}%` }} />
      </span>
      <span className="w-20 text-right text-sm tabular-nums text-slate-700">{text}</span>
    </div>
  );
}

function Box({ title, note, className, children }) {
  return (
    <section className={`card p-5 ${className}`}>
      <h2 className="font-semibold text-slate-900">{title}</h2>
      <p className="mb-4 text-sm text-slate-500">{note}</p>
      {children}
    </section>
  );
}

function change({ uses, before }) {
  if (before === null) return '—';
  if (!before) return uses ? 'New' : '—';
  const percent = Math.round(((uses - before) / before) * 100);
  return `${percent > 0 ? '+' : percent < 0 ? '−' : ''}${Math.abs(percent)}%`;
}

export default function OverviewTab({ search, params, show, time }) {
  const [list, setList] = useState('features');
  const { data, isLoading, error } = useQuery({
    queryKey: ['usage', String(search)], queryFn: () => api.get(`/analytics/usage?${search}`), placeholderData: keepPreviousData,
  });
  if (error) return <p role="alert" className="card p-5 text-sm text-red-700">{error.message}</p>;
  const feature = (key) => data?.features.find(f => f.key === key);
  const people = (more) => `?${new URLSearchParams({ ...Object.fromEntries(search), tab: 'people', ...more })}`;
  const diff = data?.used_before == null ? null : data.used - data.used_before;

  return (
    <>
      <Filters time={time} schools={data?.schools} params={params} show={show} />
      <Numbers items={[
        ['Staff Who Used It', data?.used, { note: data && `of ${data.staff.toLocaleString()}${diff ? `, ${Math.abs(diff)} ${diff > 0 ? 'more' : 'fewer'} than before` : ''}` }],
        ['Classes Started', feature('live_class')?.uses, { note: 'By staff, not by the schedule' }],
        ['ClassPulse Sessions', feature('classpulse')?.uses, { note: data && `${feature('classpulse').staff} staff` }],
        ['Haven’t Used It', data && data.staff - data.used, { note: 'See who', to: people({ unused: '1' }) }],
      ]} />

      <div className="mb-6 grid gap-5 lg:grid-cols-5">
        <Box title="Staff Using ClassGuard Each Week" note="This school year" className={data?.buildings.length ? 'min-w-0 lg:col-span-3' : 'min-w-0 lg:col-span-5'}>
          <ResponsiveContainer width="100%" height={220}>
            <BarChart data={data?.weeks || []} margin={{ top: 4, right: 4, left: -24, bottom: 0 }} barCategoryGap="20%">
              <CartesianGrid vertical={false} stroke="#e2e8f0" />
              <XAxis dataKey="week" tickFormatter={day} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={{ stroke: '#cbd5e1' }} minTickGap={24} />
              <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: '#64748b' }} tickLine={false} axisLine={false} />
              <Tooltip cursor={{ fill: '#f1f5f9' }} labelFormatter={week => `Week of ${day(week)}`} formatter={value => [value, 'Staff']} />
              <Bar dataKey="staff" fill="#2563eb" radius={[4, 4, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            </BarChart>
          </ResponsiveContainer>
        </Box>
        {!!data?.buildings.length && (
          <Box title="By Building" note="Staff who used it" className="lg:col-span-2">
            <div className="max-h-56 space-y-4 overflow-y-auto">
              {data.buildings.map(b => (
                <div key={b.id}>
                  <div className="mb-1 text-sm font-medium text-slate-800">{b.name}</div>
                  <Share value={b.used} of={b.staff} text={`${b.used} of ${b.staff}`} />
                </div>
              ))}
            </div>
          </Box>
        )}
      </div>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">{list === 'features' ? 'Features' : 'Pages'}</h2>
        <Choice label="Show" options={[['features', 'Features'], ['pages', 'Pages']]} value={list} onChange={setList} />
      </div>
      {list === 'pages' && (
        <p className="mb-3 text-sm text-slate-500">
          {data?.pages_since ? `Counted since ${day(data.pages_since)}.` : 'ClassGuard counts pages from now on.'}
        </p>
      )}
      <div className="table-card table-stack">
        {list === 'features' ? (
          <table key="features">
            <thead><tr><th>Feature</th><th className="w-72">Staff Who Used It</th><th>How Much</th><th title="Compared with the same number of days before">Change</th></tr></thead>
            <tbody>
              {!data && <EmptyRow loading={isLoading} columns={4} />}
              {data?.features.map(f => (
                <tr key={f.key}>
                  <td className="font-medium">
                    <Link to={people({ feature: f.key })} className="inline-flex items-center gap-1 text-slate-900 hover:text-primary-700 hover:underline">
                      {f.name}<Icon path={mdiChevronRight} size={0.7} className="text-slate-400" />
                    </Link>
                  </td>
                  <td data-label="Staff"><Share value={f.staff} of={data.staff} text={f.staff.toLocaleString()} /></td>
                  <td data-label="How Much">{f.uses.toLocaleString()} {f.unit[f.uses === 1 ? 0 : 1]}</td>
                  <td data-label="Change">{change(f)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <table key="pages">
            <thead><tr><th>Page</th><th className="w-72">Staff Who Opened It</th><th>Times Opened</th></tr></thead>
            <tbody>
              {!data?.pages.length && <EmptyRow loading={isLoading} columns={3}>No pages counted in this time.</EmptyRow>}
              {data?.pages.map(p => (
                <tr key={p.page}>
                  <td className="font-medium text-slate-900">{p.page}</td>
                  <td data-label="Staff"><Share value={p.staff} of={data.staff} text={p.staff.toLocaleString()} /></td>
                  <td data-label="Times Opened">{p.uses.toLocaleString()}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}
