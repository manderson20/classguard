import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import Pager from '../../components/page/Pager';
import Status from '../../components/page/Status';

// What Chat Audit, Device View Audit and Impersonation Audit have in common.

const PAGE = 50;

export function Person({ name, email }) {
  return (
    <>
      <span className="font-semibold text-slate-900 break-words">{name || email || '—'}</span>
      {name && email && <span className="block text-xs text-slate-500 break-all">{email}</span>}
    </>
  );
}

// A filter that finds someone by name or email address.
export function PersonFilter({ label, value, onChange }) {
  return <input type="search" className="input sm:w-60!" placeholder={`${label}: Name or Email`} aria-label={`${label}, name or email`} value={value} onChange={e => onChange(e.target.value)} />;
}

const readable = key => key.replace(/_/g, ' ').replace(/^./, c => c.toUpperCase());
const details = d => Object.entries(d || {}).filter(([, v]) => v !== null && v !== '')
  .map(([k, v]) => `${readable(k)}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join(', ');

// A page with what one person did with another person's account or device.
// people: [[parameter, 'Column'], …], first who did it. Each entry has
// <parameter>_name and _email. actions: { key: [kind, 'Name'] }.
export function ActionAudit({ title, children, path, people, actions }) {
  const [filters, setFilters] = useState({});
  const [page, setPage] = useState(1);
  const set = (name, value) => { setFilters(f => ({ ...f, [name]: value })); setPage(1); };

  const { data, isLoading, error } = useQuery({
    queryKey: ['audit', path, filters, page],
    queryFn: () => {
      const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v.trim()));
      params.set('limit', PAGE);
      params.set('offset', (page - 1) * PAGE);
      return api.get(`${path}?${params}`);
    },
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const entries = data?.entries || [];
  const total = data?.total || 0;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title={title}>{children}</PageHeader>
      <div className="grid sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4">
        {people.map(([key, label]) => <PersonFilter key={key} label={label} value={filters[key] || ''} onChange={v => set(key, v)} />)}
        <select className="input sm:w-56!" aria-label="Action" value={filters.action || ''} onChange={e => set('action', e.target.value)}>
          <option value="">All Actions</option>
          {Object.entries(actions).map(([key, [, text]]) => <option key={key} value={key}>{text}</option>)}
        </select>
        {data && <span className="text-sm text-slate-500">{total.toLocaleString()} {total === 1 ? 'entry' : 'entries'}</span>}
      </div>
      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Time</th>{people.map(([key, label]) => <th key={key}>{label}</th>)}<th>Action</th><th>Detail</th></tr></thead>
          <tbody>
            {!entries.length && !error && <EmptyRow loading={isLoading} columns={5}>No entries match these filters.</EmptyRow>}
            {entries.map(e => {
              const [kind, text] = actions[e.action] || ['off', e.action];
              return (
                <tr key={e.id}>
                  <td className="whitespace-nowrap">{new Date(e.created_at).toLocaleString()}</td>
                  {people.map(([key, label]) => (
                    <td key={key} data-label={label}><Person name={e[`${key}_name`]} email={e[`${key}_email`]} /></td>
                  ))}
                  <td><Status kind={kind}>{text}</Status></td>
                  <td className="text-xs text-slate-500 break-all min-w-48">{e.method && e.path ? <span className="font-mono">{e.method} {e.path}</span> : details(e.detail)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={Math.ceil(total / PAGE)} onChange={setPage} />
    </div>
  );
}
