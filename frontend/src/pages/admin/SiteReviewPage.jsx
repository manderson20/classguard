import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import AuthedImage from '../../components/AuthedImage';

const TABS = [
  { key: 'review',  label: 'Needs review', empty: 'Nothing to review', help: 'ClassGuard found warning signs but wasn’t sure enough to block these. Students can still open them until you decide.' },
  { key: 'blocked', label: 'Blocked',      empty: 'No sites blocked yet', help: 'Blocked automatically, or by a person on this page. Allow a site to undo it.' },
  { key: 'allowed', label: 'Allowed',      empty: 'No sites allowed yet', help: 'A person allowed these, so ClassGuard doesn’t check them again.' },
];

const LEVELS = [
  { key: 'careful',  label: 'Careful',  help: 'Blocks only near-certain sites, and asks you about fewer.' },
  { key: 'balanced', label: 'Balanced', help: 'Blocks clear cases, and asks you about the rest. Recommended.' },
  { key: 'strict',   label: 'Strict',   help: 'Blocks on less evidence, so expect more sites blocked by mistake.' },
];

const when = v => new Date(v).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function Settings({ settings, canEdit }) {
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: next => api.put('/site-reviews/settings', { ...settings, ...next }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['site-review-options'] }),
  });
  const level = LEVELS.find(l => l.key === settings.level);
  const disabled = !canEdit || save.isPending;
  return (
    <div className="card p-4 mb-6">
      <label className="flex items-start gap-3">
        <input type="checkbox" className="mt-1" checked={settings.enabled} disabled={disabled}
          onChange={e => save.mutate({ enabled: e.target.checked })} />
        <span>
          <span className="block text-sm font-medium text-slate-900">Check unknown websites automatically</span>
          <span className="block text-sm text-slate-500">
            When a student opens a site with no category, ClassGuard looks at its address, home page and wording for the categories that student’s policy blocks.
          </span>
        </span>
      </label>
      {settings.enabled && (
        <div className="mt-3 pl-7 flex flex-wrap items-center gap-x-3 gap-y-1">
          <label htmlFor="site-check-level" className="text-sm font-medium text-slate-700">How strict</label>
          <select id="site-check-level" className="input text-sm w-auto" value={settings.level} disabled={disabled}
            onChange={e => save.mutate({ level: e.target.value })}>
            {LEVELS.map(l => <option key={l.key} value={l.key}>{l.label}</option>)}
          </select>
          <span className="text-sm text-slate-500">{level?.help}</span>
        </div>
      )}
      {save.error && <p role="alert" className="text-sm text-red-600 mt-2">{save.error.message}</p>}
    </div>
  );
}

function Site({ site, categories, canEdit, onDone }) {
  const [category, setCategory] = useState(categories.some(c => c.slug === site.category) ? site.category : '');
  const [showPicture, setShowPicture] = useState(false);
  const decide = useMutation({
    mutationFn: action => api.patch(`/site-reviews/${site.id}`, { action, category }),
    onSuccess:  (result, action) => onDone(result, action),
  });
  const unchanged = site.status === 'blocked' && category === site.category;

  return (
    <li className="card p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="font-mono text-sm font-semibold text-slate-900 break-all">{site.host}</h2>
        {site.status !== 'allowed' && site.category_name && (
          <span className="text-sm text-slate-600">{site.status === 'review' ? `Possibly ${site.category_name}` : site.category_name}</span>
        )}
      </div>

      {site.reasons.length > 0 && (
        <ul className="mt-2 text-sm text-slate-700 list-disc pl-5 space-y-0.5">
          {site.reasons.map(r => <li key={r}>{r}</li>)}
        </ul>
      )}

      <p className="mt-2 text-xs text-slate-500">
        {site.decided_at
          ? `${site.status === 'allowed' ? 'Allowed' : 'Blocked'} by ${site.decided_by_name || 'a removed account'} on ${when(site.decided_at)}`
          : `${site.status === 'blocked' ? 'Blocked automatically' : 'Flagged'} on ${when(site.first_seen_at)}`}
        {site.student_name && <>. First opened by <Link className="text-primary-700 hover:underline" to={`/admin/users/${site.student_id}`}>{site.student_name}</Link></>}
        {site.visits > 1 && `. ${site.visits.toLocaleString()} visits, last ${when(site.last_seen_at)}`}
      </p>

      {site.screenshot_id && (
        <div className="mt-3">
          <button className="text-sm font-medium text-primary-700 hover:underline" aria-expanded={showPicture}
            onClick={() => setShowPicture(v => !v)}>
            {showPicture ? 'Hide screenshot' : 'Show screenshot'}
          </button>
          {showPicture && (
            <AuthedImage src={`/api/v1/extension/screenshots/${site.screenshot_id}/image`} alt={`Student screen showing ${site.host}`}
              className="mt-2 w-full max-w-2xl min-h-40 rounded-lg border border-slate-200" />
          )}
        </div>
      )}

      {canEdit && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <select aria-label={`Category for ${site.host}`} className="input text-sm w-auto" value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">Choose a category</option>
            {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
          </select>
          {!unchanged && (
            <button className="btn-primary text-sm disabled:opacity-50" disabled={!category || decide.isPending} onClick={() => decide.mutate('block')}>
              {site.status === 'blocked' ? 'Change category' : 'Block'}
            </button>
          )}
          {site.status !== 'allowed' && (
            <button className="btn-secondary text-sm" disabled={decide.isPending} onClick={() => decide.mutate('allow')}>Allow</button>
          )}
        </div>
      )}
      {decide.error && <p role="alert" className="text-sm text-red-600 mt-2">{decide.error.message}</p>}
    </li>
  );
}

export default function SiteReviewPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canEdit = can('site_reviews.edit');
  const [status, setStatus] = useState('review');
  const [page, setPage]     = useState(1);
  const [notice, setNotice] = useState('');

  const { data: options } = useQuery({ queryKey: ['site-review-options'], queryFn: () => api.get('/site-reviews/options') });
  const { data, isLoading, error } = useQuery({
    queryKey: ['site-reviews', status, page],
    queryFn:  () => api.get(`/site-reviews?status=${status}&page=${page}`),
    refetchInterval: 30_000,
  });
  const tab   = TABS.find(t => t.key === status);
  const total = data?.counts[status] || 0;
  const pages = Math.max(1, Math.ceil(total / (data?.pageSize || 25)));

  const onDone = ({ host, still_listed_as }, action) => {
    const listed = still_listed_as && options?.categories.find(c => c.slug === still_listed_as);
    setNotice(action === 'block' ? `${host} is blocked. Student devices pick it up within about two minutes.`
      : listed ? `${host} is allowed here, but a downloaded list also has it under ${listed.name}, so it’s still blocked. Change it under Categories.`
      : `${host} is allowed. Student devices pick it up within about two minutes.`);
    if (data?.results.length === 1 && page > 1) setPage(page - 1);
    qc.invalidateQueries({ queryKey: ['site-reviews'] });
    qc.invalidateQueries({ queryKey: ['site-review-count'] });
  };
  const choose = (key) => { setStatus(key); setPage(1); setNotice(''); };

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Site Review</h1>
        <p className="text-slate-500 text-sm mt-0.5">Websites that weren’t on any list when a student opened them.</p>
      </div>

      {options && <Settings settings={options.settings} canEdit={canEdit} />}

      <div className="flex flex-wrap gap-2 mb-3">
        {TABS.map(t => (
          <button key={t.key} aria-pressed={status === t.key} onClick={() => choose(t.key)}
            className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-colors ${
              status === t.key ? 'bg-primary-600 text-white border-primary-600' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
            {t.label}{data && ` (${data.counts[t.key].toLocaleString()})`}
          </button>
        ))}
      </div>
      <p className="text-sm text-slate-500 mb-4">{tab.help}</p>
      {notice && <p role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-2.5 text-sm mb-4">{notice}</p>}

      {error ? <p role="alert" className="text-sm text-red-600">{error.message}</p>
        : isLoading || !options ? <p className="text-sm text-slate-500">Loading…</p>
        : data.results.length === 0 ? <div className="card p-10 text-center text-slate-500">{tab.empty}</div>
        : (
          <ul className="space-y-3">
            {data.results.map(s => <Site key={`${s.id}-${s.status}-${s.category}`} site={s} categories={options.categories} canEdit={canEdit} onDone={onDone} />)}
          </ul>
        )}

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 mt-5 text-sm text-slate-600">
          <button className="btn-secondary text-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</button>
          Page {page} of {pages}
          <button className="btn-secondary text-sm" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}
