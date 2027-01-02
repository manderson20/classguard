import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiAlertOutline } from '@mdi/js';
import api from '../../lib/api';
import { EMPTY, many, shortPage, toPage, toSite } from '../../lib/filters';
import Chips from './Chips';

const KINDS = [
  ['allow', 'Allow Only These Websites', 'Everything else is blocked.'],
  ['block', 'Block These Websites', 'Everything else follows school filtering.'],
];
const TABS = [1, 2, 3, 4, 5, 6, 8, 10, 15, 20];

const Title = ({ children, note }) => (
  <div className="text-sm font-semibold text-slate-800 mb-2">{children}{note && <span className="font-normal text-slate-500"> {note}</span>}</div>
);

// A list to pick from, with what is picked shown above it.
function Picks({ label, options, picked, onChange, empty }) {
  const left = options.filter(o => !picked.some(p => p.id === o.id));
  return (
    <div>
      <select className="input" aria-label={label} value="" onChange={e => onChange([...picked, options.find(o => o.id === e.target.value)])}>
        <option value="">{options.length ? 'Choose One to Add' : empty}</option>
        {left.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
      </select>
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1.5 mt-2">
          {picked.map(p => (
            <button key={p.id} type="button" onClick={() => onChange(picked.filter(x => x.id !== p.id))} aria-label={`Remove ${p.name}`}
              className="bg-slate-100 text-slate-800 text-sm rounded-md px-2.5 py-1 pointer-coarse:py-2.5 text-left hover:bg-rose-50 hover:text-rose-700">{p.name} ✕</button>
          ))}
        </div>
      )}
    </div>
  );
}

const and = names => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

function Summary({ filter, categories, shut }) {
  const allow = filter.kind === 'allow';
  const works = filter.allowed_domains.length - shut.length;
  const lines = [
    allow
      ? (filter.allowed_domains.length ? `${many(works, 'website')} ${works === 1 ? 'works' : 'work'} and everything else is blocked` : null)
      : (filter.blocked_domains.length ? `${many(filter.blocked_domains.length, 'website')} ${filter.blocked_domains.length === 1 ? 'is' : 'are'} blocked` : null),
    !allow && filter.blocked_categories.length ? `${and(categories.map(c => c.name))} websites are blocked` : null,
    filter.open_urls.length ? `${and(filter.open_urls.map(shortPage))} ${filter.open_urls.length === 1 ? 'opens' : 'open'} by ${filter.open_urls.length === 1 ? 'itself' : 'themselves'}` : null,
    filter.max_tabs ? `No more than ${many(filter.max_tabs, 'tab')}` : null,
    filter.mac_apps.length ? `${and(filter.mac_apps.map(a => a.name))} ${filter.mac_apps.length === 1 ? 'closes' : 'close'} on computers with the ClassGuard app` : null,
  ].filter(Boolean);
  return (
    <aside className="card p-5 text-sm text-slate-700">
      <h2 className="font-bold text-slate-900">What Students Will Get</h2>
      {lines.length === 0 && <p className="mt-3 text-slate-500">Nothing yet.</p>}
      {lines.map(t => <p key={t} className="flex gap-2 mt-3"><Icon path={mdiCheck} size={0.7} className="text-emerald-600 flex-shrink-0" />{t}</p>)}
      <div className="border-t border-slate-100 mt-5 pt-4 text-slate-500">
        {shut.length > 0 && (
          <p className="flex gap-2 mb-3 text-amber-800">
            <Icon path={mdiAlertOutline} size={0.7} className="flex-shrink-0" />Your school blocks {and(shut)}. {shut.length === 1 ? 'It stays' : 'They stay'} blocked until your school opens {shut.length === 1 ? 'it' : 'them'}.
          </p>
        )}
        {allow
          ? 'Sites your school blocks stay blocked, even if they are on this list. Google sign-in and the sites your district always allows stay open.'
          : 'Everything your school blocks stays blocked too.'}
      </div>
    </aside>
  );
}

// save(filter) returns a promise; the page shows what comes next.
export default function FilterEditor({ filter: start, back, backLabel, save, actions }) {
  const [filter, setFilter] = useState(() => ({ ...EMPTY, ...start }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const set = change => setFilter(f => ({ ...f, ...change }));
  const allow = filter.kind === 'allow';

  const { data: options = { categories: [], apps: [] } } = useQuery({
    queryKey: ['filter-options'], queryFn: () => api.get('/scenes/options'), staleTime: 300_000,
  });
  const categories = options.categories.map(c => ({ id: c.slug, name: c.name }));
  const picked = filter.blocked_categories.map(slug => categories.find(c => c.id === slug) || { id: slug, name: slug });
  const apps = [...options.apps, ...filter.mac_apps.filter(a => !options.apps.some(o => o.id === a.id))];

  const sites = allow ? filter.allowed_domains : [];
  const { data: check } = useQuery({
    queryKey: ['filter-check', sites], queryFn: () => api.post('/scenes/check', { domains: sites }), enabled: sites.length > 0, placeholderData: p => p,
  });
  const shut = (check?.blocked || []).filter(h => sites.includes(h));

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try { await save(filter); } catch (err) { setError(err.message); setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="p-6 max-w-7xl mx-auto">
      <button type="button" onClick={back} className="tap text-sm text-primary-700 font-semibold mb-1 hover:underline">{backLabel}</button>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-5">
        <h1 className="text-2xl font-bold text-slate-900">{start.id ? start.name : 'New Filter'}</h1>
        <div className="flex gap-2">
          {actions}
          <button type="submit" className="btn-primary" disabled={busy || !filter.name.trim()}>{busy ? 'Saving…' : 'Save Filter'}</button>
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2 mb-4">{error}</p>}
      <div className="grid lg:grid-cols-[1fr_20rem] gap-5 items-start">
        <div className="card p-5 space-y-6">
          <div>
            <Title>Name</Title>
            <input className="input" aria-label="Name" maxLength={120} autoFocus={!start.id} placeholder="Plate tectonics research" value={filter.name} onChange={e => set({ name: e.target.value })} />
          </div>
          <div>
            <Title>What should this filter do?</Title>
            <div className="grid sm:grid-cols-2 gap-3">
              {KINDS.map(([kind, title, text]) => (
                <label key={kind} className={`rounded-xl border-2 p-3 cursor-pointer ${filter.kind === kind ? 'border-primary-600 bg-primary-50' : 'border-slate-200 hover:border-slate-300'}`}>
                  <input type="radio" name="kind" className="sr-only" checked={filter.kind === kind} onChange={() => set({ kind })} />
                  <span className="block text-sm font-semibold text-slate-900">{title}</span>
                  <span className="block text-xs text-slate-500 mt-0.5">{text}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <Title>Websites</Title>
            <Chips label="Websites" placeholder="Add a website…" clean={toSite} marked={shut} markedText="Your school blocks this website"
              value={allow ? filter.allowed_domains : filter.blocked_domains}
              onChange={list => set(allow ? { allowed_domains: list } : { blocked_domains: list })} />
            <p className="text-xs text-slate-500 mt-1">Pages and parts of a website count too: google.com covers docs.google.com.</p>
          </div>
          {!allow && (
            <div>
              <Title>Kinds of Websites</Title>
              <Picks label="Kinds of Websites" options={categories} picked={picked} empty="No categories" onChange={list => set({ blocked_categories: list.map(c => c.id) })} />
            </div>
          )}
          <div>
            <Title>Open These for Everyone When Class Starts</Title>
            <Chips label="Open These for Everyone When Class Starts" placeholder="Add a website or a page…" clean={toPage} show={shortPage}
              value={filter.open_urls} onChange={open_urls => set({ open_urls })} />
          </div>
          <div className="grid sm:grid-cols-2 gap-5">
            <div>
              <Title>Most Tabs a Student Can Have Open</Title>
              <select className="input" aria-label="Most tabs a student can have open" value={filter.max_tabs || ''} onChange={e => set({ max_tabs: Number(e.target.value) || null })}>
                <option value="">No Limit</option>
                {[...new Set([...TABS, ...(filter.max_tabs ? [filter.max_tabs] : [])])].sort((a, b) => a - b).map(n => <option key={n} value={n}>{many(n, 'tab')}</option>)}
              </select>
            </div>
            <div>
              <Title>Apps to Block on Computers</Title>
              <Picks label="Apps to Block on Computers" options={apps} picked={filter.mac_apps} empty="No apps used on a student’s computer yet" onChange={list => set({ mac_apps: list.map(({ id, name }) => ({ id, name })) })} />
            </div>
          </div>
        </div>
        <Summary filter={filter} categories={picked} shut={shut} />
      </div>
    </form>
  );
}
