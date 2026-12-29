import { useState, Fragment } from 'react';
import { useQuery, useMutation } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import api from '../../lib/api';
import WhyBlockedTrace from '../../components/WhyBlockedTrace';

function AllowDomainModal({ domain, onClose }) {
  const { data: policies = [], isLoading } = useQuery({
    queryKey: ['policies-list'],
    queryFn:  () => api.get('/policies'),
  });
  const [selected, setSelected] = useState(() => new Set());
  const [done, setDone] = useState(false);

  const toggle = id => setSelected(s => {
    const next = new Set(s);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const apply = useMutation({
    mutationFn: () => Promise.all(
      [...selected].map(id => api.post(`/policies/${id}/rules`, { domain, rule_type: 'allow' }))
    ),
    onSuccess: () => setDone(true),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <div className="bg-white rounded-xl shadow-xl p-6 max-w-sm w-full mx-4">
        {done ? (
          <>
            <h2 className="font-semibold text-slate-900 mb-2">Done</h2>
            <p className="text-sm text-slate-500 mb-5">
              <span className="font-mono">{domain}</span> added to the allow list for {selected.size} polic{selected.size === 1 ? 'y' : 'ies'}.
            </p>
            <div className="flex justify-end">
              <button className="btn-primary" onClick={onClose}>Close</button>
            </div>
          </>
        ) : (
          <>
            <h2 className="font-semibold text-slate-900 mb-1">Allow this domain</h2>
            <p className="text-sm text-slate-500 mb-4 font-mono break-all">{domain}</p>
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Apply to</p>
            {isLoading ? (
              <p className="text-sm text-slate-400">Loading policies…</p>
            ) : (
              <div className="max-h-60 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100 mb-4">
                {policies.map(p => (
                  <label key={p.id} className="flex items-center gap-2 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
                    <input type="checkbox" className="w-4 h-4 rounded" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                    <span className="flex-1 truncate">{p.name}</span>
                    {p.is_default && <span className="text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">default</span>}
                    {p.is_network_policy && <span className="text-xs bg-blue-100 text-blue-600 px-1.5 py-0.5 rounded">network floor</span>}
                  </label>
                ))}
                {policies.length === 0 && (
                  <p className="text-sm text-slate-400 px-3 py-4 text-center">No policies found</p>
                )}
              </div>
            )}
            {apply.isError && (
              <p className="text-sm text-red-600 mb-3">{apply.error.message}</p>
            )}
            <div className="flex gap-3 justify-end">
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
              <button
                className="btn-primary"
                onClick={() => apply.mutate()}
                disabled={selected.size === 0 || apply.isPending}
              >
                {apply.isPending ? 'Adding…' : `Add to ${selected.size || ''} polic${selected.size === 1 ? 'y' : 'ies'}`}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function ResolveRow({ domain, colSpan = 5 }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['dns-resolve', domain],
    queryFn:  () => api.get(`/dns/resolve?domain=${encodeURIComponent(domain)}`),
    staleTime: 30_000,
  });

  return (
    <tr className="bg-slate-50">
      <td colSpan={colSpan} className="px-4 py-2.5 text-xs">
        {isLoading ? (
          <span className="text-slate-400">Looking up {domain} via 1.1.1.1 / 8.8.8.8…</span>
        ) : error ? (
          <span className="text-red-500">Lookup failed: {error.message}</span>
        ) : data.error && data.a.length === 0 && data.aaaa.length === 0 ? (
          <span className="text-amber-600">{domain}: {data.error}</span>
        ) : (
          <span className="text-slate-600">
            <strong className="font-mono">{domain}</strong> currently resolves to:{' '}
            {data.cname.length > 0 && <span className="font-mono text-slate-500">CNAME {data.cname.join(', ')} → </span>}
            {[...data.a, ...data.aaaa].map(ip => (
              <span key={ip} className="font-mono bg-white border border-slate-200 rounded px-1.5 py-0.5 mr-1">{ip}</span>
            ))}
            <span className="text-slate-400 ml-2">(live public lookup — not ClassGuard's own DNS)</span>
          </span>
        )}
      </td>
    </tr>
  );
}

const ACTION_COLORS = {
  allowed: 'badge-green',
  blocked: 'badge-red',
  unknown: 'badge-slate',
  dry_run_blocked: 'badge-yellow',
};

function toLocalInput(date) {
  const d = new Date(date);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

export default function DnsLogs() {
  const [searchParams] = useSearchParams();

  const [filters, setFilters] = useState({
    student_id: '',
    domain:     '',
    action:     searchParams.get('action') || '',
    from:       toLocalInput(Date.now() - 86400_000),
    to:         toLocalInput(Date.now()),
  });
  const [page, setPage] = useState(1);
  const [lookupKey, setLookupKey] = useState(null);
  const [whyKey, setWhyKey] = useState(null);
  const [allowDomain, setAllowDomain] = useState(null);
  // 'list' is the original per-query log, unchanged. 'unique' collapses
  // the same filters down to one row per blocked domain -- for working
  // through "what's actually showing up blocked, does it need to be
  // allowed" without scrolling past hundreds of rows for one popular site.
  const [view, setView] = useState('list');

  const { data, isLoading, error } = useQuery({
    queryKey: ['dns-logs', view, filters, page],
    queryFn: () => {
      const p = new URLSearchParams({
        ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)),
        from:  new Date(filters.from).toISOString(),
        to:    new Date(filters.to).toISOString(),
        page,
        limit: 50,
      });
      return api.get(view === 'unique' ? `/dns/logs/unique-domains?${p}` : `/dns/logs?${p}`);
    },
    keepPreviousData: true,
  });

  const { results = [], total = 0 } = data || {};
  const totalPages = Math.ceil(total / 50);

  function handleFilter(key, value) {
    setFilters(f => ({ ...f, [key]: value }));
    setPage(1);
  }

  function handleViewChange(next) {
    setView(next);
    setPage(1);
    setLookupKey(null);
    setWhyKey(null);
    // The unique-domains view is blocked-only by definition -- force the
    // action filter to match so switching back to "list" doesn't silently
    // carry over a filter the user never actually chose.
    if (next === 'unique' && filters.action !== 'blocked') {
      setFilters(f => ({ ...f, action: 'blocked' }));
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-5 flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">DNS Query Logs</h1>
          <p className="text-slate-500 text-sm mt-0.5">Powered by TimescaleDB — up to 4M+ queries/day</p>
        </div>
        <div className="flex gap-1 bg-slate-100 rounded-lg p-1">
          <button
            onClick={() => handleViewChange('list')}
            className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors
              ${view === 'list' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            All queries
          </button>
          <button
            onClick={() => handleViewChange('unique')}
            className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors
              ${view === 'unique' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
          >
            Unique blocked domains
          </button>
        </div>
      </div>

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
            <label className="label">Domain</label>
            <input className="input" placeholder="facebook.com" value={filters.domain}
              onChange={e => handleFilter('domain', e.target.value)} />
          </div>
          <div>
            <label className="label">Action</label>
            <select
              className="input disabled:bg-slate-50 disabled:text-slate-400"
              value={view === 'unique' ? 'blocked' : filters.action}
              onChange={e => handleFilter('action', e.target.value)}
              disabled={view === 'unique'}
              title={view === 'unique' ? 'Unique blocked domains is always blocked-only' : undefined}
            >
              <option value="">All</option>
              <option value="allowed">Allowed</option>
              <option value="blocked">Blocked</option>
              <option value="dry_run_blocked">Would have been blocked</option>
              <option value="unknown">Unknown</option>
            </select>
          </div>
          <div>
            <label className="label">Student ID</label>
            <input className="input font-mono text-xs" placeholder="uuid…" value={filters.student_id}
              onChange={e => handleFilter('student_id', e.target.value)} />
          </div>
        </div>
      </div>

      {/* Results header */}
      <div className="flex items-center justify-between mb-3 text-sm text-slate-600">
        <span>
          {isLoading ? 'Loading…' : `${total.toLocaleString()} results`}
          {total > 0 && ` · page ${page} of ${totalPages}`}
        </span>
        <div className="flex gap-2">
          <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>← Prev</button>
          <button className="btn-secondary btn-sm" disabled={page >= totalPages} onClick={() => setPage(p => p + 1)}>Next →</button>
        </div>
      </div>

      {error && <div className="card p-4 text-red-600 text-sm mb-4">Error: {error.message}</div>}

      {/* Table */}
      {view === 'unique' ? (
      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Domain</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Blocked count</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">First seen</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Last seen</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Last reason</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.map((row) => (
              <Fragment key={row.domain}>
                <tr className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700 max-w-xs truncate">
                    <button
                      onClick={() => setLookupKey(lookupKey === row.domain ? null : row.domain)}
                      className="hover:underline hover:text-primary-600"
                      title="Look up what this domain resolves to right now"
                    >
                      {row.domain}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-600 font-semibold">{parseInt(row.count, 10).toLocaleString()}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">{new Date(row.first_seen).toLocaleString()}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">{new Date(row.last_seen).toLocaleString()}</td>
                  <td className="px-4 py-2.5 text-xs text-slate-400 max-w-[160px] truncate" title={row.last_block_reason || ''}>
                    {row.last_block_reason || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      className="text-xs text-primary-600 hover:underline whitespace-nowrap"
                      onClick={() => setAllowDomain(row.domain)}
                      title="Add this domain to the allow list on one or more policies"
                    >
                      + Allow
                    </button>
                  </td>
                </tr>
                {lookupKey === row.domain && <ResolveRow domain={row.domain} colSpan={6} />}
              </Fragment>
            ))}
            {!isLoading && results.length === 0 && (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-slate-400 text-sm">
                  No blocked domains match your filters
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      ) : (
      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Time</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">User / Device</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Domain</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Type</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {results.map((row, i) => {
              const key = row.id ?? i;
              return (
              <Fragment key={key}>
                <tr className="hover:bg-slate-50">
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-500 whitespace-nowrap">
                    {new Date(row.queried_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 max-w-[160px]">
                    {row.user_id ? (
                      <>
                        <div className="text-xs truncate">{row.student_name || row.user_id.slice(0, 8)}</div>
                        {row.student_email && <div className="text-xs text-slate-400 truncate">{row.student_email}</div>}
                      </>
                    ) : (
                      <>
                        <div className="text-xs truncate">{row.device_name || row.source_ip || '—'}</div>
                        {row.device_name && row.source_ip && <div className="text-xs text-slate-400 font-mono truncate">{row.source_ip}</div>}
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-slate-700 max-w-xs truncate">
                    <button
                      onClick={() => setLookupKey(lookupKey === key ? null : key)}
                      className="hover:underline hover:text-primary-600"
                      title="Look up what this domain resolves to right now"
                    >
                      {row.domain}
                    </button>
                  </td>
                  <td className="px-4 py-2.5 text-xs text-slate-400">{row.query_type || 'A'}</td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      <span className={ACTION_COLORS[row.action] || 'badge-slate'}>{row.action === 'dry_run_blocked' ? 'would block' : row.action}</span>
                      {row.action === 'blocked' && (
                        <>
                          <button
                            className="text-xs text-slate-500 hover:underline whitespace-nowrap"
                            onClick={() => setWhyKey(whyKey === key ? null : key)}
                            title="Show why this was blocked"
                          >
                            Why?
                          </button>
                          <button
                            className="text-xs text-primary-600 hover:underline whitespace-nowrap"
                            onClick={() => setAllowDomain(row.domain)}
                            title="Add this domain to the allow list on one or more policies"
                          >
                            + Allow
                          </button>
                        </>
                      )}
                    </div>
                  </td>
                </tr>
                {lookupKey === key && <ResolveRow domain={row.domain} />}
                {whyKey === key && <WhyBlockedTrace studentId={row.user_id} domain={row.domain} colSpan={5} />}
              </Fragment>
              );
            })}
            {!isLoading && results.length === 0 && (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-slate-400 text-sm">
                  No log entries match your filters
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      )}

      {allowDomain && (
        <AllowDomainModal domain={allowDomain} onClose={() => setAllowDomain(null)} />
      )}
    </div>
  );
}
