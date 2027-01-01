import { useState, Fragment } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import api from '../../lib/api';
import { blockReason } from '../../lib/blockReason';
import WhyBlockedTrace from '../../components/WhyBlockedTrace';
import PageHeader from '../../components/page/PageHeader';
import Pager from '../../components/page/Pager';
import Status from '../../components/page/Status';

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch { return null; }
}

const ACTIONS = { allowed: ['good', 'Allowed'], blocked: ['bad', 'Blocked'] };

function toLocalInput(date) {
  const d = new Date(date);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export default function BrowserHistoryPage() {
  const [searchParams] = useSearchParams();

  const [filters, setFilters] = useState({
    student_id: searchParams.get('student_id') || '',
    url:        '',
    action:     '',
    from:       toLocalInput(Date.now() - 86400_000),
    to:         toLocalInput(Date.now()),
  });
  const [page, setPage] = useState(1);
  const [whyKey, setWhyKey] = useState(null);

  const { data, isLoading, error } = useQuery({
    queryKey: ['browser-history', filters, page],
    queryFn: () => {
      const p = new URLSearchParams({
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
        from:  new Date(filters.from).toISOString(),
        to:    new Date(filters.to).toISOString(),
        page,
        limit: 50,
      });
      return api.get(`/extension/browser-history?${p}`);
    },
    keepPreviousData: true,
  });

  const { results = [], total = 0 } = data || {};
  const totalPages = Math.ceil(total / 50);

  function handleFilter(key, value) {
    setFilters(f => ({ ...f, [key]: value }));
    setPage(1);
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Browser History">Pages students opened, reported by the Chrome extension</PageHeader>

      {/* Filters */}
      <div className="card p-4 mb-5">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <div>
            <label className="label">From</label>
            <input type="datetime-local" className="input text-xs" value={filters.from}
              onChange={e => handleFilter('from', e.target.value)} />
          </div>
          <div>
            <label className="label">To</label>
            <input type="datetime-local" className="input text-xs" value={filters.to}
              onChange={e => handleFilter('to', e.target.value)} />
          </div>
          <div>
            <label className="label">URL Contains</label>
            <input className="input" placeholder="facebook.com" value={filters.url}
              onChange={e => handleFilter('url', e.target.value)} />
          </div>
          <div>
            <label className="label">Action</label>
            <select className="input" value={filters.action} onChange={e => handleFilter('action', e.target.value)}>
              <option value="">All</option>
              <option value="allowed">Allowed</option>
              <option value="blocked">Blocked</option>
            </select>
          </div>
          <div>
            <label className="label">Student ID</label>
            <input className="input font-mono text-xs" placeholder="uuid…" value={filters.student_id}
              onChange={e => handleFilter('student_id', e.target.value)} />
          </div>
        </div>
      </div>

      <p className="text-sm text-slate-500 mb-3">{isLoading ? 'Loading…' : `${total.toLocaleString()} ${total === 1 ? 'result' : 'results'}`}</p>

      {error && <p role="alert" className="text-red-600 text-sm mb-3">{error.message}</p>}

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Time</th><th>Student</th><th>Page</th><th>Action</th><th /></tr>
          </thead>
          <tbody>
            {results.map(row => (
              <Fragment key={row.id}>
              <tr>
                <td className="text-slate-500 whitespace-nowrap">{new Date(row.visited_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'medium' })}</td>
                <td className="md:max-w-48">
                  <div className="truncate text-slate-900">{row.student_name || row.user_id?.slice(0, 8) || '—'}</div>
                  {row.student_email && <div className="text-xs text-slate-500 truncate">{row.student_email}</div>}
                </td>
                <td className="md:max-w-md">
                  <a href={row.url} target="_blank" rel="noreferrer" title={row.url}
                    className="block! min-w-0 max-w-full pointer-coarse:py-2 text-slate-900 hover:text-primary-700 hover:underline">
                    <span className="block truncate">{row.title || row.url}</span>
                    {row.title && <span className="block text-xs text-slate-500 truncate">{row.url}</span>}
                  </a>
                </td>
                <td>
                  {row.action ? <Status kind={ACTIONS[row.action]?.[0] || 'info'}>{ACTIONS[row.action]?.[1] || row.action}</Status> : <span className="text-slate-500">Not recorded</span>}
                  {row.block_reason && <div className="text-xs text-slate-500 mt-0.5">{blockReason(row.block_reason)}</div>}
                </td>
                <td className="text-right">
                  {row.action === 'blocked' && hostnameOf(row.url) && (
                    <button className="btn-secondary btn-sm" aria-expanded={whyKey === row.id} onClick={() => setWhyKey(whyKey === row.id ? null : row.id)}>Why?</button>
                  )}
                </td>
              </tr>
              {whyKey === row.id && (
                <WhyBlockedTrace studentId={row.user_id} domain={hostnameOf(row.url)} colSpan={5} />
              )}
              </Fragment>
            ))}
            {!isLoading && results.length === 0 && (
              <tr><td colSpan={5} className="py-8! text-center! text-slate-500">No pages match your filters.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={totalPages} onChange={setPage} />
    </div>
  );
}
