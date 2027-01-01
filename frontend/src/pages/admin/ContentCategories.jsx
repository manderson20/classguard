import { useState } from 'react';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import AddCategory from '../../components/AddCategory';
import Modal from '../../components/Modal';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import Pager from '../../components/page/Pager';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const PAGE = 50;
const capital = text => text?.replace(/^./, c => c.toUpperCase());

const RISK = { high: ['bad', 'High Risk'], medium: ['warn', 'Medium Risk'], low: ['off', 'Low Risk'] };
function Risk({ level }) {
  const [kind, text] = RISK[level] || RISK.low;
  return <Status kind={kind}>{text}</Status>;
}

const ErrorText = ({ error }) => (error ? <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p> : null);

// ---------------------------------------------------------------------------
// Categories, and the websites in one of them
// ---------------------------------------------------------------------------
function Category({ category, onBack }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const remove = useMutation({
    mutationFn: () => api.delete(`/categories/own/${category.slug}`),
    onSuccess: () => { onBack(); qc.invalidateQueries({ queryKey: ['categories'] }); },
  });
  const { data, isLoading, error } = useQuery({
    queryKey: ['cat-domains', category.slug, page, search],
    queryFn: () => api.get(`/categories/${category.slug}/domains?${new URLSearchParams({ page, limit: PAGE, ...(search.trim() && { search: search.trim() }) })}`),
    placeholderData: keepPreviousData,
  });
  const domains = data?.domains || [];

  return (
    <>
      <button type="button" onClick={onBack} className="text-sm text-primary-700 hover:underline pointer-coarse:min-h-11 mb-3">All Categories</button>
      <SectionHeader title={category.name} actions={category.is_custom && can('categories.delete') && (
        <button type="button" className="btn-secondary" disabled={remove.isPending} onClick={() => remove.mutate()}>Delete This Category</button>
      )}>
        {category.description}
        {category.is_custom && ' Your school added it. It can be deleted once no sites or policies use it.'}
      </SectionHeader>
      <ErrorText error={error || remove.error} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4">
        <input type="search" className="input sm:w-72!" placeholder="Search Domains…" aria-label="Search domains" value={search} onChange={e => { setSearch(e.target.value); setPage(1); }} />
        <Risk level={category.risk_level} />
        <span className="text-sm text-slate-500">{(category.domain_count || 0).toLocaleString()} domains</span>
      </div>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Domain</th><th>Source</th><th>Confidence</th><th>Override</th><th>Added</th></tr></thead>
          <tbody>
            {!domains.length && !error && <EmptyRow loading={isLoading} columns={5}>{search ? 'No domains match.' : 'No domains yet.'}</EmptyRow>}
            {domains.map(d => (
              <tr key={d.domain}>
                <td className="font-semibold text-slate-900 break-all">{d.domain}</td>
                <td data-label="Source">{capital(d.source)}</td>
                <td data-label="Confidence">{d.confidence}%</td>
                <td>{d.is_override && <Status kind="info">Manual</Status>}</td>
                <td data-label="Added">{new Date(d.created_at).toLocaleDateString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={Math.ceil((data?.total || 0) / PAGE)} onChange={setPage} />
    </>
  );
}

function CategoriesTab({ categories }) {
  const { can } = useAuth();
  const [selected, setSelected] = useState(null);
  const [search, setSearch] = useState('');
  if (selected) return <Category category={selected} onBack={() => setSelected(null)} />;

  const text  = search.trim().toLowerCase();
  const shown = categories.filter(c => c.name.toLowerCase().includes(text) || c.slug.includes(text));
  const sum   = [
    `${categories.length} categories`,
    `${categories.reduce((total, c) => total + Number(c.domain_count || 0), 0).toLocaleString()} domains`,
    `${categories.filter(c => c.is_blocked_default).length} blocked by default`,
  ].join(', ');

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <input type="search" className="input sm:w-72!" placeholder="Filter Categories…" aria-label="Filter categories" value={search} onChange={e => setSearch(e.target.value)} />
        {can('categories.edit') && <AddCategory />}
        <span className="text-sm text-slate-500">{sum}</span>
      </div>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Category</th><th>Risk</th><th>Domains</th><th>Default</th></tr></thead>
          <tbody>
            {!shown.length && <EmptyRow columns={4}>No categories match.</EmptyRow>}
            {shown.map(c => (
              <tr key={c.id} className="cursor-pointer" onClick={() => setSelected(c)}>
                <td>
                  <button type="button" className="font-semibold text-primary-700 hover:underline text-left">{c.name}</button>
                  <span className="block text-slate-500">{c.description}</span>
                </td>
                <td><Risk level={c.risk_level} /></td>
                <td data-label="Domains">{(c.domain_count || 0).toLocaleString()}</td>
                <td>{c.is_blocked_default && <span className="font-medium text-slate-900">Default Block</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Policy rules
// ---------------------------------------------------------------------------
const ACTION = { block: ['bad', 'Block'], allow: ['good', 'Allow'], monitor: ['off', 'Monitor'] };

function PolicyRulesTab({ categories }) {
  const { can } = useAuth();
  const mayEdit = can('categories.edit') || can('policies.edit');
  const [policyId, setPolicyId] = useState('');
  const [slug, setSlug]         = useState('');
  const [action, setAction]     = useState('block');

  const { data: policies = [] } = useQuery({ queryKey: ['policies-list'], queryFn: () => api.get('/policies'), select: d => d.policies || d });
  const { data: rules = [], refetch, isLoading, error } = useQuery({
    queryKey: ['cat-policy-rules', policyId],
    queryFn: () => api.get(`/categories/policy-rules${policyId ? `?policy_id=${policyId}` : ''}`),
  });
  const save   = useMutation({ mutationFn: body => api.put('/categories/policy-rules', body), onSuccess: () => refetch() });
  const remove = useMutation({ mutationFn: id => api.delete(`/categories/policy-rules/${id}`), onSuccess: () => refetch() });

  return (
    <>
      <p className="text-sm text-slate-600 mb-4">
        <strong>Block:</strong> the site doesn&apos;t open. <strong>Allow:</strong> it always opens, even if a blocklist has it.
      </p>
      <form className="grid sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4"
        onSubmit={e => { e.preventDefault(); save.mutate({ policy_id: policyId, category_slug: slug, action }, { onSuccess: () => setSlug('') }); }}>
        <select className="input sm:w-56!" aria-label="Policy" value={policyId} onChange={e => setPolicyId(e.target.value)}>
          <option value="">All Policies</option>
          {policies.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
        {mayEdit && policyId && (
          <>
            <select className="input sm:w-56!" aria-label="Category" value={slug} onChange={e => setSlug(e.target.value)}>
              <option value="">Select Category…</option>
              {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </select>
            <select className="input sm:w-28!" aria-label="Action" value={action} onChange={e => setAction(e.target.value)}>
              <option value="block">Block</option>
              <option value="allow">Allow</option>
            </select>
            <button className="btn-primary" disabled={!slug || save.isPending}>Add Rule</button>
          </>
        )}
        {mayEdit && !policyId && <span className="text-sm text-slate-500">Select a policy to add a rule to it.</span>}
      </form>
      <ErrorText error={error || save.error || remove.error} />
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Policy</th><th>Category</th><th>Action</th><th>Risk</th><th /></tr></thead>
          <tbody>
            {!rules.length && !error && <EmptyRow loading={isLoading} columns={5}>No category rules yet.</EmptyRow>}
            {rules.map(r => {
              const [kind, text] = ACTION[r.action];
              const set = to => ({ label: ACTION[to][1], onClick: () => save.mutate({ policy_id: r.policy_id, category_slug: r.slug, action: to }) });
              return (
                <tr key={r.id} className="relative">
                  <td className="max-md:pr-12!">{r.policy_name}</td>
                  <td className="font-semibold text-slate-900">{r.category_name}</td>
                  <td><Status kind={kind}>{text}</Status></td>
                  <td><Risk level={r.risk_level} /></td>
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    {mayEdit && <RowMenu label={`${r.category_name} in ${r.policy_name}`} items={[
                      r.action !== 'block' && set('block'),
                      r.action !== 'allow' && set('allow'),
                      { label: 'Remove', danger: true, onClick: () => remove.mutate(r.id) },
                    ]} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

// ---------------------------------------------------------------------------
// Domain lookup
// ---------------------------------------------------------------------------
function SetCategory({ domain, categories, onClose }) {
  const qc = useQueryClient();
  const [slug, setSlug] = useState('');
  const save = useMutation({
    mutationFn: () => api.post('/categories/override', { domain, category_slug: slug }),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['cat-lookup', domain] }); onClose(); },
  });
  return (
    <Modal title={`Set Category for ${domain}`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={!slug || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save Override'}</button>
      </>
    )}>
      <p className="text-sm text-slate-600 mb-3">Manual overrides take priority over all imported lists.</p>
      <select className="input" aria-label="Category" value={slug} onChange={e => setSlug(e.target.value)}>
        <option value="">Select Category…</option>
        {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
      </select>
      <div className="mt-3"><ErrorText error={save.error} /></div>
    </Modal>
  );
}

function DomainLookupTab({ categories }) {
  const qc = useQueryClient();
  const mayEdit = useAuth().can('categories.edit');
  const [typed, setTyped]     = useState('');
  const [domain, setDomain]   = useState('');
  const [setting, setSetting] = useState(false);
  const { data: result, isFetching, error } = useQuery({
    queryKey: ['cat-lookup', domain],
    queryFn:  () => api.get(`/categories/lookup?domain=${encodeURIComponent(domain)}`),
    enabled:  !!domain,
  });
  const undo = useMutation({
    mutationFn: () => api.post('/categories/override', { domain, remove: true }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['cat-lookup', domain] }),
  });
  const name = slug => categories.find(c => c.slug === slug)?.name || slug;

  return (
    <div className="max-w-2xl">
      <form onSubmit={e => { e.preventDefault(); setDomain(typed.trim()); }} className="flex gap-2 mb-4">
        <input className="input" aria-label="Domain" value={typed} onChange={e => setTyped(e.target.value)} placeholder="e.g. reddit.com or sub.example.com" />
        <button className="btn-primary flex-shrink-0" disabled={!typed.trim()}>Look Up</button>
      </form>
      <ErrorText error={error || undo.error} />
      {isFetching && !result && <p className="text-sm text-slate-500">Looking up…</p>}
      {result && (
        <div className="card p-4 sm:p-5 text-sm text-slate-600">
          <h2 className="text-lg font-bold text-slate-900 break-all">{result.domain}</h2>
          {result.category ? (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-1">
              <span className="font-semibold text-slate-900">{result.category_name || name(result.category)}</span>
              {result.risk_level && <Risk level={result.risk_level} />}
              {result.source && <span>Via {result.source}{result.confidence && `, ${result.confidence}% confidence`}</span>}
              {result.is_override && <Status kind="info">Manual Override</Status>}
            </p>
          ) : <p className="mt-1">No category. It isn&apos;t in any list.</p>}
          {mayEdit && (
            <div className="flex flex-wrap gap-2 mt-4">
              <button type="button" onClick={() => setSetting(true)} className="btn-secondary">{result.is_override ? 'Change Override' : 'Set Category'}</button>
              {result.is_override && <button type="button" onClick={() => undo.mutate()} disabled={undo.isPending} className="btn-secondary">Remove Override</button>}
            </div>
          )}
          {result.records?.length > 1 && (
            <div className="border-t border-slate-100 mt-4 pt-3">
              <h3 className="font-semibold text-slate-900 mb-1">All Records</h3>
              <ul className="divide-y divide-slate-100">
                {result.records.map((r, i) => (
                  <li key={i} className="flex flex-wrap gap-x-4 py-1.5">
                    <span className="break-all">{r.domain}</span>
                    <span className="font-medium text-slate-900">{name(r.slug)}</span>
                    <span>{r.source}, {r.confidence}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
      {setting && <SetCategory domain={domain} categories={categories} onClose={() => setSetting(false)} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------
const PHASE = {
  queued:           ['off',  'Queued'],
  downloading:      ['wait', 'Downloading…'],
  extracting:       ['wait', 'Extracting archive…'],
  parsing:          ['wait', 'Parsing domain files…'],
  importing:        ['wait', 'Importing to database…'],
  done:             ['good', 'Done'],
  error:            ['bad',  'Failed'],
  rebuilding_cache: ['wait', 'Building Redis cache…'],
  starting:         ['wait', 'Starting…'],
};

function Phase({ phase, domains, pairs, file_size_mb: size }) {
  const [kind, text] = PHASE[phase] || ['wait', phase];
  return (
    <Status kind={kind}>
      {text}
      {size && phase === 'extracting' && ` (${size} MB)`}
      {pairs && phase === 'importing' && ` (${pairs.toLocaleString()} domains)`}
      {phase === 'done' && domains != null && ` (${domains.toLocaleString()} domains)`}
    </Status>
  );
}

function SyncStatus({ status, listName }) {
  const { running, phase } = status;
  if (!running && phase !== 'done' && phase !== 'error') return null;
  // "done" only means the sync got to the end. Lists may have failed on the way.
  const lists  = Object.entries(status.sources || {});
  const failed = lists.filter(([, s]) => s.phase === 'error').map(([slug]) => listName(slug));
  const all    = failed.length > 0 && failed.length === lists.length;
  const [kind, title] = running ? ['wait', 'Sync in progress…']
    : phase === 'error' || all ? ['bad', failed.length ? `Sync failed: ${failed.join(', ')}` : 'Sync failed']
    : failed.length ? ['warn', `Sync finished, but ${failed.length} of ${lists.length} lists failed: ${failed.join(', ')}`]
    : ['good', 'Sync complete'];
  const at = time => new Date(time).toLocaleTimeString();

  return (
    <div role="status" className="card p-4 sm:p-5 mb-5 text-sm">
      <p className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <Status kind={kind}><span className="whitespace-normal">{title}</span></Status>
        <span className="text-slate-500">{status.started_at && `Started ${at(status.started_at)}`}{status.completed_at && `, finished ${at(status.completed_at)}`}</span>
      </p>
      <dl className="mt-3 grid sm:grid-cols-[auto_1fr] gap-x-6 sm:gap-y-1.5">
        {lists.map(([slug, s]) => (
          <div key={slug} className="contents">
            <dt className="text-slate-600">{listName(slug)}</dt>
            <dd className="min-w-0 max-sm:mb-2"><Phase {...s} />{s.error && <span className="block text-red-700 break-words">{s.error}</span>}</dd>
          </div>
        ))}
        {(phase === 'rebuilding_cache' || phase === 'done') && (
          <div className="contents"><dt className="text-slate-600">Cache</dt><dd><Phase phase={phase} domains={status.cache_size} /></dd></div>
        )}
      </dl>
      {!running && failed.length > 0 && (
        <p className="text-slate-600 mt-3">A list that failed keeps the websites it had, and is tried again every night.</p>
      )}
    </div>
  );
}

function SourcesTab() {
  const qc = useQueryClient();
  const mayEdit = useAuth().can('categories.edit');
  const { data, isLoading, error } = useQuery({ queryKey: ['cat-sources'], queryFn: () => api.get('/categories/sources') });
  const { data: status = {} } = useQuery({
    queryKey: ['cat-sync-status'],
    queryFn:  async () => {
      const before = qc.getQueryData(['cat-sync-status']);
      const now = await api.get('/categories/sync-status');
      if (before?.running && !now.running) { // just finished
        qc.invalidateQueries({ queryKey: ['cat-sources'] });
        qc.invalidateQueries({ queryKey: ['categories'] });
      }
      return now;
    },
    refetchInterval: q => (q.state.data?.running ? 2000 : 10000),
  });
  const sync = useMutation({
    mutationFn: source => api.post('/categories/sync', source ? { source } : {}),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['cat-sync-status'] }),
  });
  const classify = useMutation({ mutationFn: () => api.post('/categories/classify-recent', { limit: 1000 }) });
  const rebuild  = useMutation({
    mutationFn: () => api.post('/categories/rebuild-cache', {}),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['cat-sources'] }); qc.invalidateQueries({ queryKey: ['cat-sync-status'] }); },
  });
  const sources = data?.sources || [];
  const busy    = status.running || sync.isPending;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-slate-600">
          Lists sync every Sunday at 3:00 AM. The first sync can take several minutes.
          {data && <span className="block"><strong>Redis Cache:</strong> {(data.cacheSize || 0).toLocaleString()} domains available for real-time DNS filtering</span>}
        </p>
        {mayEdit && (
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => classify.mutate()} disabled={classify.isPending} className="btn-secondary">{classify.isPending ? 'Running…' : 'Run Keyword Classifier'}</button>
            <button type="button" onClick={() => rebuild.mutate()} disabled={rebuild.isPending} className="btn-secondary">{rebuild.isPending ? 'Rebuilding…' : 'Rebuild Redis Cache'}</button>
            <button type="button" onClick={() => sync.mutate(null)} disabled={busy} className="btn-primary">{status.running ? 'Sync Running…' : 'Sync All Sources'}</button>
          </div>
        )}
      </div>
      <ErrorText error={error || sync.error || classify.error || rebuild.error} />
      {classify.data && <p role="status" className="text-sm mb-4"><Status kind="good">Keyword classifier: {classify.data.classified} new domains classified.</Status></p>}
      {rebuild.data && <p role="status" className="text-sm mb-4"><Status kind="good">Redis cache rebuilt: {rebuild.data.cacheSize?.toLocaleString()} domains cached.</Status></p>}
      <SyncStatus status={status} listName={slug => sources.find(s => s.slug === slug)?.name || slug} />

      <div className="table-card table-stack mb-5">
        <table>
          <thead><tr><th>Source</th><th>Origin</th><th>Domains Imported</th><th>Last Synced</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!sources.length && !error && <EmptyRow loading={isLoading} columns={6}>No sources.</EmptyRow>}
            {sources.map(s => {
              const live = status.sources?.[s.slug];
              return (
                <tr key={s.id} className="relative">
                  <td className="md:max-w-xs max-md:pr-12!">
                    <span className="font-semibold text-slate-900">{s.name}</span>
                    <span className="block truncate text-xs text-slate-500" title={s.url}>{s.url}</span>
                  </td>
                  <td data-label="Origin">{s.origin || '—'}</td>
                  <td data-label="Domains Imported">{(s.domain_count || 0).toLocaleString()}</td>
                  <td data-label="Last Synced">{s.last_synced_at ? new Date(s.last_synced_at).toLocaleString() : 'Never'}</td>
                  <td className="md:max-w-xs">
                    {!s.is_active ? <Status kind="off">Disabled</Status> : live ? <Phase {...live} />
                      : s.last_error ? <Status kind="bad">Last Try Failed</Status>
                      : s.last_synced_at ? <Status kind="good">Up to Date</Status> : <Status kind="off">Not Synced</Status>}
                    {s.last_error && <span className="block text-xs text-red-700 break-words">{s.last_error}{s.last_failed_at && ` (${new Date(s.last_failed_at).toLocaleString()})`}</span>}
                  </td>
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    {mayEdit && <RowMenu label={s.name} items={[{ label: 'Sync Now', disabled: busy, onClick: () => sync.mutate(s.slug) }]} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="card p-4 sm:p-5">
        <h2 className="font-semibold text-slate-900 mb-2">How Categorization Works</h2>
        <ol className="text-sm text-slate-600 space-y-1.5 list-decimal pl-5">
          <li><strong className="text-slate-900">UT1 Blacklists (France):</strong> more than 5.6 million sites in 25 categories, updated weekly</li>
          <li><strong className="text-slate-900">Hagezi Blocklists (Germany):</strong> adult sites and a threat intelligence list</li>
          <li><strong className="text-slate-900">Phishing Army:</strong> phishing domains collected from several sources</li>
          <li><strong className="text-slate-900">Keyword Classifier:</strong> checks the names of new sites every day</li>
          <li><strong className="text-slate-900">Manual Overrides:</strong> set under Domain Lookup, ahead of all other sources</li>
        </ol>
      </div>
    </>
  );
}

const TABS = ['Categories', 'Policy Rules', 'Domain Lookup', 'Sources'];

export default function ContentCategories() {
  const { can } = useAuth();
  const [tab, setTab] = useState('Categories');
  const { data: categories, error } = useQuery({ queryKey: ['categories'], queryFn: () => api.get('/categories') });

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Content Categories" actions={can('category_import.view') && <Link to="/admin/import-websites" className="btn-secondary">Import Website List</Link>}>
        Block or allow kinds of websites for each policy.
      </PageHeader>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      <ErrorText error={error} />
      {!categories ? !error && <p className="text-sm text-slate-500">Loading categories…</p> : (
        <>
          {tab === 'Categories'    && <CategoriesTab categories={categories} />}
          {tab === 'Policy Rules'  && <PolicyRulesTab categories={categories} />}
          {tab === 'Domain Lookup' && <DomainLookupTab categories={categories} />}
          {tab === 'Sources'       && <SourcesTab />}
        </>
      )}
    </div>
  );
}
