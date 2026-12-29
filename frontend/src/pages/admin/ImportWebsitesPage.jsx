import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import AddCategory from '../../components/AddCategory';
import ImportBlocking from '../../components/ImportBlocking';
import SiteLink from '../../components/SiteLink';
import { siteBlocked, toRequest } from '../../lib/importBlocking';
import { loadProgress, saveProgress, clearProgress } from '../../lib/importProgress';
import { decodeFile, parseTable, findHeaderRow, detectColumns, matchCategory, toCount } from '../../lib/siteList';

const SELECT = 'border border-slate-300 rounded-lg px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-primary-500';
const STEPS = ['Choose a file', 'Check the columns', 'Categorize', 'Choose what’s blocked', 'Confirm'];
const VIEW = { tab: 'ready', search: '', only: '', page: 0 };
const BLOCKING = { policyIds: null, choices: {} };
const PAGE_SIZE = 100;
const LOOKUP_BATCH = 20; // the server's limit per request
const n = v => v.toLocaleString();
const rules = v => `${n(v)} policy rule${v === 1 ? '' : 's'}`;
const sites = v => `${n(v)} site${v === 1 ? '' : 's'}`;

const TABS = [
  { key: 'ready', label: 'Ready to import',     help: 'These get the category shown. Change any that look wrong. You choose what’s blocked in the next step.' },
  { key: 'check', label: 'Needs your check',    help: 'ClassGuard isn’t sure about these. Pick a category to move a site to Ready. Sites that stay here aren’t imported.' },
  { key: 'leave', label: 'Skipped',             help: 'Nothing is saved for these. ClassGuard skips sites that are usually only partly blocked, and your own. Pick a category to include one.' },
  { key: 'done',  label: 'Already categorized', help: 'ClassGuard already has a category for these. Pick a different one to replace it on this server.' },
];

function startRow(r) {
  const state = r.group === 'suggest' ? (r.suggestion.sure ? 'ready' : 'check')
    : r.group === 'unknown' ? 'check'
    : r.group === 'leave' ? 'leave' : 'done';
  return { ...r, state, slug: state === 'done' ? r.current.slug : r.suggestion?.slug || '' };
}

function Steps({ step }) {
  return (
    <ol className="flex flex-wrap gap-x-6 gap-y-2 mb-6 text-sm">
      {STEPS.map((label, i) => (
        <li key={label} aria-current={i === step ? 'step' : undefined}
          className={`flex items-center gap-2 ${i === step ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
          <span className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold
            ${i === step ? 'bg-primary-600 text-white' : i < step ? 'bg-primary-100 text-primary-700' : 'bg-slate-100 text-slate-500'}`}>
            {i < step ? '✓' : i + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  );
}

const ErrorNote = ({ children }) => (
  <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{children}</p>
);

// ---------------------------------------------------------------------------
// Step 1: pick a file, and see or undo past imports
// ---------------------------------------------------------------------------
function ChooseFile({ onFile, error, canEdit }) {
  const input = useRef(null);
  const [over, setOver] = useState(false);
  if (!canEdit) return <p className="text-sm text-slate-500">You can see past imports, but your role can’t import a list.</p>;
  return (
    <div className="space-y-3">
      <div
        onDragOver={e => { e.preventDefault(); setOver(true); }}
        onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); if (e.dataTransfer.files[0]) onFile(e.dataTransfer.files[0]); }}
        className={`border-2 border-dashed rounded-xl px-6 py-10 text-center ${over ? 'border-primary-500 bg-primary-50' : 'border-slate-300 bg-white'}`}>
        <p className="font-medium text-slate-800">Drop a CSV file here</p>
        <p className="text-sm text-slate-500 mt-1 mb-4">
          Any list with a column of websites works, such as a blocked sites report from GoGuardian or another filter.
        </p>
        <button className="btn-primary text-sm" onClick={() => input.current.click()}>Choose file</button>
        <input ref={input} type="file" accept=".csv,.tsv,.txt,text/csv,text/plain" className="hidden" aria-label="Website list file"
          onChange={e => { if (e.target.files[0]) onFile(e.target.files[0]); e.target.value = ''; }} />
      </div>
      <p className="text-xs text-slate-500">
        The file is read in your browser. Only the site names, and the counts and categories you choose, are sent to ClassGuard.
      </p>
      {error && <ErrorNote>{error}</ErrorNote>}
    </div>
  );
}

function PastImports({ canUndo }) {
  const qc = useQueryClient();
  const { data = [] } = useQuery({ queryKey: ['category-imports'], queryFn: () => api.get('/category-imports') });
  const [confirming, setConfirming] = useState(null);
  const undo = useMutation({
    mutationFn: id => api.delete(`/category-imports/${id}`),
    onSuccess: () => {
      setConfirming(null);
      for (const key of ['category-imports', 'categories', 'cat-domains', 'cat-lookup']) qc.invalidateQueries({ queryKey: [key] });
    },
  });
  if (!data.length && !undo.data) return null;
  return (
    <section className="mt-8">
      <h2 className="font-semibold text-slate-800 mb-2">Past imports</h2>
      {undo.error && <ErrorNote>{undo.error.message}</ErrorNote>}
      {undo.data && (
        <p role="status" className="text-sm text-green-700 mb-2">
          Undone. {sites(undo.data.undone)} went back to how {undo.data.undone === 1 ? 'it was' : 'they were'}.
          {undo.data.rules_undone > 0 && ` ${rules(undo.data.rules_undone)} also went back.`}
          {undo.data.rules_kept > 0 && ` ${rules(undo.data.rules_kept)} changed since then and stayed.`}
          {undo.data.kept > 0 && ` ${sites(undo.data.kept)} changed since the import and stayed as ${undo.data.kept === 1 ? 'it is' : 'they are'}.`}
        </p>
      )}
      {data.length > 0 && <ul className="card divide-y divide-slate-100">
        {data.map(i => (
          <li key={i.id} className="flex flex-wrap items-center gap-3 px-4 py-3 text-sm">
            <div className="flex-1 min-w-0">
              <div className="font-medium text-slate-800 truncate">{i.name}</div>
              <div className="text-xs text-slate-500">
                {sites(i.site_count)}{i.rule_count > 0 && ` and ${rules(i.rule_count)}`}, {new Date(i.created_at).toLocaleString()}{i.created_by_name && ` by ${i.created_by_name}`}
              </div>
            </div>
            {canUndo && (confirming === i.id ? (
              <div className="flex items-center gap-2">
                <span className="text-slate-600">Put {i.rule_count > 0 ? 'these sites and policy rules' : 'these sites'} back to how they were?</span>
                <button className="btn-danger btn-sm" disabled={undo.isPending} onClick={() => undo.mutate(i.id)}>{undo.isPending ? 'Undoing…' : 'Undo import'}</button>
                <button className="btn-secondary btn-sm" onClick={() => setConfirming(null)}>Keep</button>
              </div>
            ) : (
              <button className="btn-secondary btn-sm" onClick={() => { undo.reset(); setConfirming(i.id); }}>Undo</button>
            ))}
          </li>
        ))}
      </ul>}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Step 2: which column is which
// ---------------------------------------------------------------------------
function CheckColumns({ file, categories, onBack, onNext, busy, error }) {
  const [headerRow, setHeaderRow] = useState(() => findHeaderRow(file.table));
  const guess = useMemo(() => detectColumns(file.table, headerRow), [file.table, headerRow]);
  const { headers, rows } = guess;
  const [changed, setChanged] = useState({});
  const pick = { site: guess.site, count: guess.count, category: guess.category, ...changed };
  const [mapping, setMapping] = useState({});
  const fileCategories = useMemo(() => {
    if (pick.category < 0) return [];
    const counts = new Map();
    for (const r of rows) { const v = r[pick.category]; if (v) counts.set(v, (counts.get(v) || 0) + 1); }
    return [...counts].sort((a, b) => b[1] - a[1]).slice(0, 200);
  }, [rows, pick.category]);
  const mapped = name => mapping[name] ?? matchCategory(name, categories);

  const next = () => onNext(rows.map(r => ({
    host: r[pick.site] || '',
    count: pick.count < 0 ? 0 : toCount(r[pick.count]),
    ...(pick.category >= 0 && r[pick.category] ? { slug: mapped(r[pick.category]) || undefined } : {}),
  })).filter(s => s.host), pick.count < 0 ? null : headers[pick.count]);

  const field = (key, label, none) => (
    <label className="block">
      <span className="label">{label}</span>
      <select className={`${SELECT} w-full`} value={pick[key]} onChange={e => setChanged(p => ({ ...p, [key]: Number(e.target.value) }))}>
        <option value={-1}>{none}</option>
        {headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </select>
    </label>
  );
  const role = i => (i === pick.site ? 'Website' : i === pick.count ? 'Count' : i === pick.category ? 'Category' : 'Not used');

  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-600"><strong>{file.name}</strong> has {n(rows.length)} rows.</p>
      <p className="text-sm text-slate-600">
        {guess.site < 0
          ? <strong className="text-amber-700">ClassGuard couldn’t tell which column has the websites. Choose it below.</strong>
          : 'These are ClassGuard’s guesses. Change any that are wrong.'}
      </p>
      <div className="grid sm:grid-cols-3 gap-4">
        {field('site', 'Website column', 'Choose…')}
        {field('count', 'Block count column (optional)', 'None')}
        {field('category', 'Category column (optional)', 'None')}
      </div>
      <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
        Column names are in
        <select className={`${SELECT} max-w-md`} value={headerRow} onChange={e => setHeaderRow(Number(e.target.value))}>
          <option value={-1}>no row, the file has none</option>
          {file.table.slice(0, Math.max(10, headerRow + 1)).map((r, i) => <option key={i} value={i}>row {i + 1}: {r.filter(Boolean).join(', ').slice(0, 60)}</option>)}
        </select>
      </label>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-left">
            <tr>{headers.map((h, i) => (
              <th key={i} className="px-3 py-2 font-medium text-slate-700">
                {h}<div className={`text-xs font-normal ${role(i) === 'Not used' ? 'text-slate-500' : 'text-primary-700'}`}>{role(i)}</div>
              </th>
            ))}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {rows.slice(0, 5).map((r, i) => (
              <tr key={i}>{headers.map((_, j) => <td key={j} className="px-3 py-1.5 text-slate-600 max-w-xs truncate">{r[j]}</td>)}</tr>
            ))}
          </tbody>
        </table>
      </div>
      {fileCategories.length > 0 && (
        <div className="card p-4">
          <h2 className="font-semibold text-slate-800">Match the file’s categories to ClassGuard’s</h2>
          <p className="text-sm text-slate-500 mb-3">Where you choose “Let ClassGuard suggest”, each site is looked at on its own.</p>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 max-h-80 overflow-y-auto">
            {fileCategories.map(([name, count]) => (
              <label key={name} className="flex items-center justify-between gap-3 text-sm">
                <span className="truncate">{name} <span className="text-slate-500">({n(count)})</span></span>
                <select className={SELECT} value={mapped(name)} onChange={e => setMapping(m => ({ ...m, [name]: e.target.value }))}>
                  <option value="">Let ClassGuard suggest</option>
                  {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                </select>
              </label>
            ))}
          </div>
        </div>
      )}
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex gap-2">
        <button className="btn-secondary text-sm" onClick={onBack}>Back</button>
        <button className="btn-primary text-sm" disabled={pick.site < 0 || busy} onClick={next}>{busy ? 'Checking sites…' : 'Find categories'}</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 3: categorize
// ---------------------------------------------------------------------------
// view: the tab, search, filter and page, kept with the saved progress.
function Review({ rows, setRows, view, setView, invalid, countLabel, categories, canAdd, onBack, onNext }) {
  const { tab, search, only, page } = view;
  const show = patch => setView(v => ({ ...v, page: 0, ...patch }));
  const [selected, setSelected] = useState(new Set());
  const [lookup, setLookup] = useState(null); // { done, total, found, running, error }
  const stop = useRef(false);
  useEffect(() => () => { stop.current = true; }, []);

  const nameOf = useMemo(() => Object.fromEntries(categories.map(c => [c.slug, c.name])), [categories]);
  const counts = useMemo(() => rows.reduce((a, r) => ({ ...a, [r.state]: (a[r.state] || 0) + 1 }), {}), [rows]);
  const inTab = rows.filter(r => r.state === tab);
  const shown = inTab.filter(r => (!search || r.host.includes(search.trim().toLowerCase())) && (!only || (only === 'none' ? !r.slug : r.slug === only)));
  const lastPage = Math.max(0, Math.ceil(shown.length / PAGE_SIZE) - 1);
  const at = Math.min(page, lastPage);
  const visible = shown.slice(at * PAGE_SIZE, (at + 1) * PAGE_SIZE);
  const toLookUp = rows.filter(r => r.state === 'check' && !r.lookedUp);
  const picked = shown.filter(r => selected.has(r.host));

  const change = (hosts, patch) => {
    const set = new Set(hosts);
    setRows(all => all.map(r => (set.has(r.host) ? { ...r, ...(typeof patch === 'function' ? patch(r) : patch) } : r)));
    setSelected(s => new Set([...s].filter(h => !set.has(h))));
  };
  const setCategory = (hosts, slug) => change(hosts, slug ? { slug, state: 'ready' } : { slug: '', state: 'check' });
  const skip = hosts => change(hosts, { state: 'leave', reason: 'You skipped it' });
  const switchTab = key => { show({ tab: key, only: '' }); setSelected(new Set()); };

  async function runLookup() {
    const queue = toLookUp.map(r => r.host);
    stop.current = false;
    let done = 0, found = 0;
    setLookup({ done, found, total: queue.length, running: true });
    try {
      while (queue.length && !stop.current) {
        const results = new Map((await api.post('/category-imports/lookup', { hosts: queue.splice(0, LOOKUP_BATCH) })).map(r => [r.host, r]));
        setRows(all => all.map(r => {
          const hit = results.get(r.host);
          // Someone may have picked a category while the lookup was running.
          if (!hit || r.state !== 'check') return r;
          const next = { ...r, lookedUp: true, title: hit.title };
          // A weaker hint from the address stays unless the page gave a better one.
          if (!hit.slug || (r.slug && !hit.sure)) return { ...next, note: hit.note };
          return { ...next, slug: hit.slug, suggestion: hit, state: hit.sure ? 'ready' : 'check' };
        }));
        done += results.size;
        found += [...results.values()].filter(r => r.slug).length;
        setLookup(l => ({ ...l, done, found }));
      }
      setLookup(l => ({ ...l, running: false }));
    } catch (err) {
      setLookup(l => ({ ...l, running: false, error: err.message }));
    }
  }

  const why = r => {
    if (r.state === 'leave') return r.reason || '';
    if (r.state === 'done') return r.group === 'manual' ? 'Set by hand on this server' : `Listed as ${nameOf[r.current.slug] || r.current.slug}${r.current.via !== r.host ? ` through ${r.current.via}` : ''}`;
    if (r.slug && r.slug === r.suggestion?.slug) return r.suggestion.why;
    if (r.slug) return 'You chose this';
    return r.note || 'No category found';
  };

  return (
    <div className="space-y-4">
      <div role="tablist" className="flex flex-wrap gap-2">
        {TABS.map(t => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} onClick={() => switchTab(t.key)}
            className={`rounded-lg border px-4 py-2 text-left ${tab === t.key ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
            <span className="block text-lg font-bold text-slate-900">{n(counts[t.key] || 0)}</span>
            <span className="block text-xs text-slate-600">{t.label}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-slate-600">{TABS.find(t => t.key === tab).help}</p>
        <div className="flex gap-2 ml-auto">
          {onBack && <button className="btn-secondary text-sm" onClick={onBack}>Back</button>}
          <button className="btn-primary text-sm" disabled={!(counts.ready || counts.done) || lookup?.running} onClick={onNext}>
            {counts.ready ? `Continue with ${sites(counts.ready)}` : 'Continue'}
          </button>
        </div>
      </div>

      {tab === 'check' && (toLookUp.length > 0 || lookup) && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 text-sm text-blue-800 flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[16rem]">
            {lookup ? (
              <>
                <span role="status">
                  {lookup.running ? `Reading home pages: ${n(lookup.done)} of ${n(lookup.total)}.` : `Read ${n(lookup.done)} home pages.`}
                  {` Found a category for ${n(lookup.found)}.`}
                </span>
                {lookup.error && <span className="text-red-700"> It stopped: {lookup.error}</span>}
                <div className="h-1.5 bg-blue-100 rounded mt-2"><div className="h-1.5 bg-blue-600 rounded" style={{ width: `${(100 * lookup.done) / (lookup.total || 1)}%` }} /></div>
              </>
            ) : `ClassGuard can read the home page of these ${sites(toLookUp.length)} to suggest categories. Your server visits each site directly. No outside lookup service is used.`}
          </div>
          {lookup?.running
            ? <button className="btn-secondary text-sm" onClick={() => { stop.current = true; }}>Stop</button>
            : toLookUp.length > 0 && <button className="btn-primary text-sm" onClick={runLookup}>{lookup ? `Look up the other ${n(toLookUp.length)}` : 'Look up sites'}</button>}
        </div>
      )}

      <div className="sticky top-0 z-20 flex flex-wrap items-center gap-2 bg-slate-100 border-b border-slate-200 -mx-2 px-2 py-2">
        <input className="input !w-56" placeholder="Search sites" aria-label="Search sites" value={search} onChange={e => show({ search: e.target.value })} />
        <select className={SELECT} aria-label="Show category" value={only} onChange={e => show({ only: e.target.value })}>
          <option value="">All categories</option>
          <option value="none">No category yet</option>
          {categories.filter(c => inTab.some(r => r.slug === c.slug)).map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
        </select>
        <span className="text-sm text-slate-500">{sites(shown.length)}</span>
        {canAdd && !picked.length && <AddCategory />}
        {picked.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 ml-auto">
            <span className="text-sm font-medium">{n(picked.length)} selected</span>
            <select className={SELECT} value="" aria-label="Set category for selected sites" onChange={e => setCategory(picked.map(r => r.host), e.target.value)}>
              <option value="" disabled>Set category…</option>
              {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
            </select>
            {tab === 'check' && picked.some(r => r.slug) && (
              <button className="btn-secondary btn-sm" onClick={() => change(picked.filter(r => r.slug).map(r => r.host), { state: 'ready' })}>Use suggested categories</button>
            )}
            {(tab === 'ready' || tab === 'check') && <button className="btn-secondary btn-sm" onClick={() => skip(picked.map(r => r.host))}>Skip these sites</button>}
            <button className="btn-secondary btn-sm" onClick={() => setSelected(new Set())}>Clear</button>
          </div>
        )}
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-left text-slate-600">
            <tr>
              <th className="px-3 py-2 w-8">
                <input type="checkbox" aria-label={`Select all ${shown.length} sites`} checked={shown.length > 0 && picked.length === shown.length}
                  onChange={e => setSelected(new Set(e.target.checked ? shown.map(r => r.host) : []))} />
              </th>
              <th className="px-3 py-2">Site</th>
              {countLabel && <th className="px-3 py-2 text-right">{countLabel}</th>}
              <th className="px-3 py-2">Category</th>
              <th className="px-3 py-2">Why</th>
              <th className="px-3 py-2"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {visible.map(r => (
              <tr key={r.host}>
                <td className="px-3 py-1.5">
                  <input type="checkbox" aria-label={`Select ${r.host}`} checked={selected.has(r.host)}
                    onChange={() => setSelected(s => { const next = new Set(s); if (!next.delete(r.host)) next.add(r.host); return next; })} />
                </td>
                <td className="px-3 py-1.5">
                  <SiteLink host={r.host} />
                  {r.title && <div className="text-xs text-slate-500">{r.title}</div>}
                </td>
                {countLabel && <td className="px-3 py-1.5 text-right tabular-nums">{n(r.count)}</td>}
                <td className="px-3 py-1.5">
                  <select className={SELECT} aria-label={`Category for ${r.host}`} value={r.slug} onChange={e => setCategory([r.host], e.target.value)}>
                    <option value="">Choose…</option>
                    {categories.map(c => <option key={c.slug} value={c.slug}>{c.name}</option>)}
                  </select>
                </td>
                <td className="px-3 py-1.5 text-xs text-slate-500">{why(r)}</td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  {r.slug && (tab === 'check' || tab === 'leave') && <button className="text-xs text-primary-700 hover:underline mr-3" onClick={() => change([r.host], { state: 'ready' })}>Use this category</button>}
                  {(tab === 'ready' || tab === 'check') && <button className="text-xs text-slate-600 hover:underline" onClick={() => skip([r.host])}>Skip this site</button>}
                </td>
              </tr>
            ))}
            {!visible.length && <tr><td colSpan={6} className="px-3 py-8 text-center text-slate-500">No sites here</td></tr>}
          </tbody>
        </table>
      </div>
      {lastPage > 0 && (
        <div className="flex items-center gap-3 text-sm">
          <button className="btn-secondary btn-sm" disabled={at === 0} onClick={() => show({ page: at - 1 })}>Previous</button>
          <span>Page {at + 1} of {lastPage + 1}</span>
          <button className="btn-secondary btn-sm" disabled={at === lastPage} onClick={() => show({ page: at + 1 })}>Next</button>
        </div>
      )}
      {invalid.length > 0 && (
        <details className="text-sm text-slate-600">
          <summary className="cursor-pointer">{n(invalid.length)} {invalid.length === 1 ? 'row isn’t a website and was' : 'rows aren’t websites and were'} skipped</summary>
          <ul className="mt-2 ml-5 list-disc">{invalid.slice(0, 100).map(i => <li key={i.value}><span className="font-mono">{i.value}</span>: {i.reason}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Step 5: what will happen, then import
// ---------------------------------------------------------------------------
function effect(c) {
  const except = c.allowed_by.length ? `, except ${c.allowed_by.join(', ')}` : '';
  if (c.blocked_default) return `Blocked for everyone by default${except}`;
  return c.blocked_by.length ? `Blocked by ${c.blocked_by.join(', ')}` : 'Not blocked by any policy';
}

function Outcome({ rows, policies, choices }) {
  if (!policies.length) return 'You have no policies yet';
  const by = policies.map(p => ({ name: p.name, blocked: rows.filter(r => siteBlocked(p, r, choices)).length }));
  const all = by.filter(p => p.blocked === rows.length), none = by.filter(p => !p.blocked), some = by.filter(p => p.blocked && p.blocked < rows.length);
  return (
    <div className="space-y-0.5">
      {all.length > 0 && <div className="text-red-700">Blocked in {all.map(p => p.name).join(', ')}</div>}
      {some.map(p => <div key={p.name} className="text-red-700">{n(p.blocked)} of {n(rows.length)} blocked in {p.name}</div>)}
      {none.length > 0 && <div className="text-slate-600">Not blocked in {none.map(p => p.name).join(', ')}</div>}
    </div>
  );
}

// policies: null when this person can't change policies.
function Confirm({ rows, categories, policies, blocking, name, setName, onBack, onImport, busy, error }) {
  const ready = rows.filter(r => r.state === 'ready');
  const request = policies ? toRequest(rows, blocking.choices, blocking.policyIds || []) : [];
  const choices = Object.fromEntries(request.map(b => [b.policy_id, b]));
  const chosen = r => request.some(b => b.sites[r.host] || b.categories[r.slug]);
  const known = rows.filter(r => r.state !== 'ready' && chosen(r));
  const listed = [...ready, ...known];
  const groups = categories.map(c => ({ ...c, rows: listed.filter(r => r.slug === c.slug) }))
    .filter(c => c.rows.length).sort((a, b) => b.rows.length - a.rows.length);
  const changed = (policies || []).filter(p => choices[p.id]);
  return (
    <div className="space-y-5">
      <p className="text-sm text-slate-700">
        Importing saves these categories on this server as set by hand, ahead of the downloaded lists.{' '}
        {!policies ? 'It doesn’t change any policy. Your role can’t edit policies, so ask someone who can if a category should be blocked.'
          : changed.length ? <>It also changes <strong>{changed.map(p => p.name).join(', ')}</strong> as you chose.</>
          : 'You made no blocking choices, so no policy changes.'}
        {' '}Nothing happens until you click Import.
      </p>
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs text-left text-slate-600"><tr><th className="px-4 py-2">Category</th><th className="px-4 py-2 text-right">Sites</th><th className="px-4 py-2">After you import</th></tr></thead>
          <tbody className="divide-y divide-slate-100">
            {groups.map(g => (
              <tr key={g.slug}>
                <td className="px-4 py-2 font-medium text-slate-800 align-top">{g.name}</td>
                <td className="px-4 py-2 text-right tabular-nums align-top">{n(g.rows.length)}</td>
                <td className="px-4 py-2">{policies ? <Outcome rows={g.rows} policies={policies} choices={choices} /> : effect(g)}</td>
              </tr>
            ))}
            {!groups.length && <tr><td colSpan={3} className="px-4 py-8 text-center text-slate-500">Nothing to import. Go back and choose a category or what to block.</td></tr>}
          </tbody>
        </table>
      </div>
      {known.length > 0 && <p className="text-sm text-slate-600">{sites(known.length)} already had a category from a downloaded list. Because you chose what to block for {known.length === 1 ? 'it' : 'them'}, that category is saved as your own too.</p>}
      <label className="block max-w-md">
        <span className="label">Name for this import</span>
        <input className="input" maxLength={200} value={name} onChange={e => setName(e.target.value)} />
      </label>
      {error && <ErrorNote>{error}</ErrorNote>}
      <div className="flex gap-2">
        <button className="btn-secondary text-sm" onClick={onBack} disabled={busy}>Back</button>
        <button className="btn-primary text-sm" disabled={busy || !listed.length} onClick={() => onImport({
          sites: [...ready.map(r => ({ host: r.host, slug: r.slug })), ...known.map(r => ({ host: r.host, slug: r.slug, keep: true }))],
          blocking: request,
        })}>
          {busy ? 'Importing…' : `Import ${sites(listed.length)}`}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
export default function ImportWebsitesPage() {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const canEdit = can('category_import.edit');
  const [step, setStep] = useState(0);
  const [file, setFile] = useState(null);
  const [fileError, setFileError] = useState('');
  const [name, setName] = useState('');
  const [rows, setRows] = useState([]);
  const [invalid, setInvalid] = useState([]);
  const [countLabel, setCountLabel] = useState(null);
  const [view, setView] = useState(VIEW);
  const [blocking, setBlocking] = useState(BLOCKING);
  const [resumed, setResumed] = useState(null); // when the restored import was saved
  const [loaded, setLoaded] = useState(false);
  const canBlock = can('policies.edit');
  // Step 4 and 5 also cover sites that already had a category, so what's
  // blocked can be decided for the whole list.
  const listed = useMemo(() => rows.filter(r => r.state === 'ready' || (r.state === 'done' && r.slug)), [rows]);
  const policies = useQuery({
    queryKey: ['import-policies', listed.map(r => r.host)],
    queryFn: () => api.post('/category-imports/policies', { hosts: listed.map(r => r.host) }),
    enabled: canBlock && step >= 3 && step < 5,
  });
  const { data: categories = [] } = useQuery({ queryKey: ['category-import-options'], queryFn: () => api.get('/category-imports/options') });

  const analyze = useMutation({
    mutationFn: list => api.post('/category-imports/analyze', { sites: list }),
    onSuccess: r => { setRows(r.rows.map(startRow)); setInvalid(r.invalid); setView(VIEW); setBlocking(BLOCKING); setResumed(null); setStep(2); },
  });
  const save = useMutation({
    mutationFn: body => api.post('/category-imports', { name, ...body }),
    onSuccess: () => {
      for (const key of ['category-imports', 'category-import-options', 'categories', 'cat-domains', 'cat-lookup', 'cat-policy-rules', 'policies', 'policy', 'import-policies']) qc.invalidateQueries({ queryKey: [key] });
      setStep(5);
    },
  });

  // A review can take a while, so it's saved in this browser and picked up
  // again after a reload or a closed tab.
  useEffect(() => {
    let gone = false;
    loadProgress(user.id).then((p) => {
      if (gone) return;
      if (p && canEdit) {
        setName(p.name); setRows(p.rows); setInvalid(p.invalid); setCountLabel(p.countLabel);
        setView(p.view); setBlocking(p.blocking); setStep(p.step); setResumed(p.savedAt);
      }
      setLoaded(true);
    });
    return () => { gone = true; };
  }, [user.id, canEdit]);
  useEffect(() => {
    if (!loaded || step < 2 || step > 4) return undefined;
    const t = setTimeout(() => saveProgress(user.id, { step, name, rows, invalid, countLabel, view, blocking }), 300);
    return () => clearTimeout(t);
  }, [loaded, user.id, step, name, rows, invalid, countLabel, view, blocking]);
  useEffect(() => { if (step === 5) clearProgress(user.id); }, [step, user.id]);

  const startOver = () => {
    clearProgress(user.id);
    setRows([]); setFile(null); setResumed(null); setStep(0);
  };

  async function readFile(f) {
    setFileError('');
    try {
      if (f.size > 20 * 1024 * 1024) throw new Error('That file is over 20 MB. Split it and import it in parts.');
      if (/\.(xlsx?|ods|numbers|pdf)$/i.test(f.name)) throw new Error('That’s a spreadsheet or PDF. Save it as CSV first, then choose the CSV file.');
      const table = parseTable(decodeFile(await f.arrayBuffer()));
      if (!table.length) throw new Error('That file is empty.');
      setFile({ table, name: f.name });
      setName(f.name.replace(/\.[^.]+$/, ''));
      analyze.reset();
      save.reset();
      setStep(1);
    } catch (err) {
      setFileError(err.message);
    }
  }

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-slate-900">Import Website List</h1>
      <p className="text-slate-500 text-sm mt-0.5 mb-5">
        Turn a list of sites from another filter into categories your policies can use. These categories belong to this server only.
      </p>
      {canEdit && step < 5 && <Steps step={step} />}
      {step >= 2 && step < 5 && (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-slate-600 mb-4">
          {resumed ? `Picked up where you left off (saved ${new Date(resumed).toLocaleString()}).` : 'Your progress is saved in this browser.'}
          <button className="text-primary-700 hover:underline" onClick={startOver}>Start over</button>
        </p>
      )}
      {step === 0 && loaded && <><ChooseFile onFile={readFile} error={fileError} canEdit={canEdit} /><PastImports canUndo={can('category_import.delete')} /></>}
      {step === 1 && (
        <CheckColumns file={file} categories={categories} busy={analyze.isPending} error={analyze.error?.message}
          onBack={() => setStep(0)} onNext={(list, label) => { setCountLabel(label); analyze.mutate(list); }} />
      )}
      {step === 2 && (
        <Review rows={rows} setRows={setRows} view={view} setView={setView} invalid={invalid} countLabel={countLabel} categories={categories}
          canAdd={can('categories.edit')} onBack={file ? () => setStep(1) : null} onNext={() => setStep(canBlock ? 3 : 4)} />
      )}
      {(step === 3 || step === 4) && canBlock && !policies.data && (policies.error
        ? <div className="space-y-3"><ErrorNote>{policies.error.message}</ErrorNote><button className="btn-secondary text-sm" onClick={() => setStep(2)}>Back</button></div>
        : <p className="text-sm text-slate-500">Loading your policies…</p>)}
      {step === 3 && policies.data && (
        <ImportBlocking rows={listed} categories={categories} policies={policies.data} choices={blocking.choices}
          policyIds={blocking.policyIds || []} onChange={setBlocking} onBack={() => setStep(2)} onNext={() => setStep(4)} />
      )}
      {step === 4 && (!canBlock || policies.data) && (
        <Confirm rows={listed} categories={categories} policies={canBlock ? policies.data : null} blocking={blocking} name={name} setName={setName}
          busy={save.isPending} error={save.error?.message} onBack={() => setStep(canBlock ? 3 : 2)} onImport={save.mutate} />
      )}
      {step === 5 && (
        <div className="card p-6">
          <h2 className="text-lg font-semibold text-slate-900">{sites(save.data.saved)} imported</h2>
          <p className="text-sm text-slate-600 mt-1 mb-4">
            {save.data.unchanged > 0 && `${sites(save.data.unchanged)} already had that category. `}
            {save.data.rules > 0 && `${rules(save.data.rules)} saved. Blocking changes reach devices within about two minutes. `}
            You can undo {save.data.rules > 0 ? 'all of this' : 'this import'} from this page at any time.
          </p>
          {save.data.still_open.map(o => (
            <div key={o.policy} className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-2.5 text-sm mb-4">
              {sites(o.sites.length)} you chose to block {o.sites.length === 1 ? 'stays' : 'stay'} open in {o.policy}, because an allow rule covers {o.sites.length === 1 ? 'it' : 'them'}:{' '}
              {o.sites.slice(0, 20).join(', ')}{o.sites.length > 20 && ` and ${n(o.sites.length - 20)} more`}
            </div>
          ))}
          <div className="flex flex-wrap gap-2">
            {can('policies.view') && <Link className="btn-primary text-sm" to="/admin/policies">Open Policies</Link>}
            <button className="btn-secondary text-sm" onClick={startOver}>Done</button>
          </div>
        </div>
      )}
    </div>
  );
}
