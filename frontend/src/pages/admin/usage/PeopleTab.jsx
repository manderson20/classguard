import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';
import Avatar from '../../../components/Avatar';
import Choice from '../../../components/page/Choice';
import EmptyRow from '../../../components/page/EmptyRow';
import Pager from '../../../components/page/Pager';
import Filters, { Pick } from './Filters';

const SIZE = 50;
const SORTS = [['name', 'Name'], ['last', 'Last Used'], ['classes', 'Classes Started'], ['devices', 'Device Activity']];
const byName = (a, b) => (a.full_name || a.email).localeCompare(b.full_name || b.email);
const ORDER = {
  name: byName,
  last: (a, b) => new Date(b.last_used_at || 0) - new Date(a.last_used_at || 0) || byName(a, b),
  classes: (a, b) => (b.uses.live_class || 0) - (a.uses.live_class || 0) || byName(a, b),
  devices: (a, b) => (b.device_activity ?? -1) - (a.device_activity ?? -1) || byName(a, b),
};

function lastUsed(at) {
  if (!at) return 'Never';
  const date = new Date(at), midnight = new Date().setHours(0, 0, 0, 0);
  if (date >= midnight) return 'Today';
  if (date >= midnight - 86_400_000) return 'Yesterday';
  return date.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function PeopleTab({ search, params, show, time }) {
  const [find, setFind] = useState('');
  const [sort, setSort] = useState('name');
  const { data, isLoading, error } = useQuery({
    queryKey: ['usage-people', String(search)], queryFn: () => api.get(`/analytics/usage/people?${search}`), placeholderData: keepPreviousData,
  });
  if (error) return <p role="alert" className="card p-5 text-sm text-red-700">{error.message}</p>;
  const feature = data?.features.find(f => f.key === params.get('feature'));
  const unused  = !feature && params.get('unused') === '1';
  const words   = find.trim().toLowerCase();
  const found = (data?.people || [])
    .filter(p => (!unused || !p.used) && (!feature || p.uses[feature.key]) && (!words || `${p.full_name} ${p.email}`.toLowerCase().includes(words)))
    .sort(feature ? (a, b) => b.uses[feature.key] - a.uses[feature.key] || byName(a, b) : ORDER[sort]);
  const pages = Math.max(1, Math.ceil(found.length / SIZE));
  const page  = Math.min(pages, Math.max(1, Number(params.get('page')) || 1));
  const extra   = feature && !['live_class', 'classpulse'].includes(feature.key); // those have a column already
  const columns = extra ? 8 : 7;

  return (
    <>
      <Filters time={time} schools={data?.schools} params={params} show={show}>
        <Pick label="Feature" all="All Features" options={data?.features.map(f => [f.key, f.name])} value={feature?.key}
          onChange={key => show({ feature: key, unused: '', page: '' })} />
      </Filters>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <input type="search" className="input sm:w-72!" placeholder="Name or email" aria-label="Name or email" value={find}
          onChange={e => { setFind(e.target.value); if (params.get('page')) show({ page: '' }); }} />
        {!feature && (
          <>
            <Choice label="Show" options={[['', 'Everyone'], ['1', 'Haven’t Used It']]} value={unused ? '1' : ''} onChange={value => show({ unused: value, page: '' })} />
            <label className="flex items-center gap-2 text-sm text-slate-600">
              Sort By
              <select className="input w-auto!" value={sort} onChange={e => setSort(e.target.value)}>
                {SORTS.map(([key, name]) => <option key={key} value={key}>{name}</option>)}
              </select>
            </label>
          </>
        )}
        {data && <span className="text-sm text-slate-500">{found.length.toLocaleString()} {found.length === 1 ? 'person' : 'people'}</span>}
      </div>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th>Name</th><th>Building</th><th>Last Used</th>
              {extra && <th>{feature.name}</th>}
              <th>Classes Started</th><th>ClassPulse Sessions</th><th>Uses Most</th>
              <th title="How much of their scheduled periods students were active on a device">Device Activity</th>
            </tr>
          </thead>
          <tbody>
            {!found.length && <EmptyRow loading={isLoading} columns={columns}>{unused && !words ? 'Everyone used ClassGuard in this time.' : 'No one found.'}</EmptyRow>}
            {found.slice((page - 1) * SIZE, page * SIZE).map(p => (
              <tr key={p.id}>
                <td>
                  <div className="flex items-center gap-3">
                    <Avatar photoUrl={p.photo_url} name={p.full_name} email={p.email} />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{p.full_name || '—'}</div>
                      <div className="break-all text-xs text-slate-500">{p.email}</div>
                      {p.classes > 0 && <div className="text-xs text-slate-500">{p.classes} {p.classes === 1 ? 'class' : 'classes'}, {p.students} {p.students === 1 ? 'student' : 'students'}</div>}
                    </div>
                  </div>
                </td>
                <td data-label="Building">{p.schools.join(', ') || '—'}</td>
                <td data-label="Last Used" className="whitespace-nowrap">{lastUsed(p.last_used_at)}</td>
                {extra && <td data-label={feature.name}>{p.uses[feature.key].toLocaleString()} {feature.unit[p.uses[feature.key] === 1 ? 0 : 1]}</td>}
                <td data-label="Classes Started">{(p.uses.live_class || 0).toLocaleString()}</td>
                <td data-label="ClassPulse Sessions">{(p.uses.classpulse || 0).toLocaleString()}</td>
                <td data-label="Uses Most">{p.most.join(', ') || '—'}</td>
                <td data-label="Device Activity">{p.device_activity == null ? '—' : `${p.device_activity}%`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={pages} onChange={n => show({ page: String(n) })} />
    </>
  );
}
