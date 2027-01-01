import { useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mdiBookmarkOutline, mdiCheckCircleOutline, mdiCloseCircleOutline, mdiFormatListBulleted, mdiPlus } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Choice, From, Icon, count } from './levels';

// The Websites tab of a policy: everything that blocks or allows websites in it,
// from its own lists and from the levels above.

const INPUT  = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';
const SELECT = INPUT.replace('w-full', 'w-24') + ' bg-white';
const BTN_P  = 'px-3 py-1.5 rounded-lg text-sm font-medium bg-primary-600 text-white hover:bg-primary-700 transition-colors disabled:opacity-40';
const BTN_S  = 'px-3 py-1.5 rounded-lg text-sm font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-40';
const LINK = 'text-sm font-medium text-primary-600 hover:underline disabled:opacity-40';
const RULE_TYPE_COLOR = {
  allow: 'bg-green-100 text-green-700 border border-green-200',
  deny:  'bg-red-100 text-red-700 border border-red-200',
};
const SHOWN = 300;

function refresh(qc, policyId) {
  qc.invalidateQueries({ queryKey: ['policy', policyId] });
  qc.invalidateQueries({ queryKey: ['policy-map'] });
  qc.invalidateQueries({ queryKey: ['policy-inheritance'] });
}

const ErrorNote = ({ error }) => (error ? <p role="alert" className="text-red-700 text-sm">{error.message}</p> : null);
const some = names => (names.length > 1 ? `${names[0]} and ${(names.length - 1).toLocaleString()} more` : names[0]);

// One source of blocked or allowed websites. `children` is what Edit or View shows.
function Source({ icon = mdiFormatListBulleted, name, text, total, from, mine, action, remove, children }) {
  const [open, setOpen] = useState(false);
  return (
    <li className={mine ? 'bg-blue-50/60' : ''}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3">
        <Icon path={icon} className="text-slate-500" />
        <span className="flex-1 min-w-[12rem]">
          <span className="block text-sm font-medium text-slate-900 break-words">{name}</span>
          {text && <span className="block text-xs text-slate-600 break-words">{text}</span>}
        </span>
        <span className="text-sm text-slate-700 w-32">{total}</span>
        <span className="w-32">{from}</span>
        <span className="w-16 text-right">
          {children ? <button className={LINK} aria-expanded={open} aria-label={`${open ? 'Close' : action} ${name}`} onClick={() => setOpen(!open)}>{open ? 'Close' : action}</button>
            : remove && <button className={LINK} aria-label={`Remove ${name}`} disabled={remove.pending} onClick={remove.run}>Remove</button>}
        </span>
      </div>
      {open && children && <div className="px-4 pb-4">{children}</div>}
    </li>
  );
}

// A list of websites with a search. rows: [{ key, name, note, end }]
function Sites({ rows, total = rows.length }) {
  const [search, setSearch] = useState('');
  const text = search.trim().toLowerCase();
  const found = rows.filter(r => r.name.toLowerCase().includes(text));
  return (
    <div className="bg-white rounded-lg border border-slate-200">
      {rows.length > 10 && <div className="p-2 border-b border-slate-100"><input type="search" aria-label="Find a Website" placeholder="Find a Website" className={INPUT} value={search} onChange={e => setSearch(e.target.value)} /></div>}
      <ul className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
        {found.slice(0, SHOWN).map(r => (
          <li key={r.key} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <span className="flex-1 min-w-[10rem] text-sm text-slate-800 break-all">{r.name}{r.note}</span>{r.end}
          </li>
        ))}
        {!found.length && <li className="p-4 text-sm text-slate-600">{rows.length ? 'Nothing Found' : 'No Websites'}</li>}
      </ul>
      {(found.length > SHOWN || total > rows.length) && <p className="px-3 py-2 border-t border-slate-100 text-xs text-slate-600">And {(Math.max(found.length, text ? 0 : total) - Math.min(found.length, SHOWN)).toLocaleString()} more. Search to find one.</p>}
    </div>
  );
}

// Type or paste websites, and for blocks also pick a downloaded blocklist.
function AddPanel({ type, policyId, district, lists, onClose }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const [picked, setPicked] = useState([]);
  const [inLessons, setInLessons] = useState(false);
  const domains = [...new Set(text.split(/[\s,;]+/).map(t => t.replace(/^https?:\/\//i, '').replace(/\/$/, '')).filter(Boolean))];
  const add = useMutation({
    mutationFn: async () => {
      for (const id of picked) await api.post(`/policies/${policyId}/blocklists`, { source_id: id });
      if (!domains.length) return null;
      if (type === 'allow' && district) {
        for (const domain of domains) await api.post('/policies/allow-list', { domain, ...(inLessons && { in_lessons: true }) }); // never switches it off for one that is there already
        return null;
      }
      const result = await api.post(`/policies/${policyId}/rules/import`, domains.map(domain => ({ domain, rule_type: type })));
      if (result.skipped) throw new Error(`Added ${result.imported}. ${count(result.skipped, 'website')} could not be read.`);
    },
    onSuccess: onClose,
    onSettled: () => { refresh(qc, policyId); qc.invalidateQueries({ queryKey: ['allow-list'] }); },
  });
  return (
    <form className="p-4 border-b border-slate-200 bg-slate-50 space-y-3" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
      {lists?.length > 0 && (
        <fieldset>
          <legend className="label">Blocklists</legend>
          <div className="grid sm:grid-cols-2 gap-1">
            {lists.map(l => (
              <label key={l.id} className="flex items-center gap-2 text-sm text-slate-800">
                <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={picked.includes(l.id)} onChange={e => setPicked(old => (e.target.checked ? [...old, l.id] : old.filter(id => id !== l.id)))} />
                {l.name} <span className="text-xs text-slate-600">{count(l.domain_count || 0, 'website')}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <div>
        <label htmlFor={`add-${type}`} className="label">Websites</label>
        <textarea id={`add-${type}`} rows={3} autoFocus className={INPUT} placeholder="example.com, one or many" value={text} onChange={e => setText(e.target.value)} />
        <p className="text-xs text-slate-600 mt-1">A website covers everything under it: example.com also covers www.example.com.</p>
      </div>
      {type === 'allow' && district && (
        <label className="flex items-center gap-2 text-sm text-slate-800">
          <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={inLessons} onChange={e => setInLessons(e.target.checked)} />Stays Open in Lessons
        </label>
      )}
      <ErrorNote error={add.error} />
      <div className="flex gap-2">
        <button className={BTN_P} disabled={(!domains.length && !picked.length) || add.isPending}>{add.isPending ? 'Adding…' : 'Add'}</button>
        <button type="button" className={BTN_S} onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function Box({ type, title, add, children, ...panel }) {
  const [adding, setAdding] = useState(false);
  const { can } = useAuth();
  return (
    <section className="card overflow-hidden" aria-label={title}>
      <div className="flex flex-wrap items-center gap-2 px-4 py-3 border-b border-slate-200">
        <Icon path={type === 'deny' ? mdiCloseCircleOutline : mdiCheckCircleOutline} size={0.95} className={type === 'deny' ? 'text-red-600' : 'text-green-700'} />
        <h2 className="text-base font-semibold text-slate-900 flex-1">{title}</h2>
        {can('policies.edit') && <button className={`${LINK} inline-flex items-center gap-1`} aria-expanded={adding} onClick={() => setAdding(!adding)}><Icon path={mdiPlus} size={0.7} />{add}</button>}
      </div>
      {adding && <AddPanel type={type} {...panel} onClose={() => setAdding(false)} />}
      <ul className="divide-y divide-slate-100">{children}</ul>
    </section>
  );
}

// The websites typed into this policy, and into each level above it.
function TypedIn({ type, policy, policyId, map }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const remove = useMutation({ mutationFn: id => api.delete(`/policies/${policyId}/rules/${id}`), onSuccess: () => refresh(qc, policyId) });
  const own = (policy.domainRules || []).filter(r => r.rule_type === type);
  const above = map?.on ? map.levels.slice(0, map.start).map((level, at) => ({
    level, at, sites: [
      ...map.sites.filter(s => s.from === at && !s.always && s.allow === (type === 'allow')).map(s => s.host),
      ...map.pages.filter(p => p.from === at && p.allow === (type === 'allow')).map(p => p.pattern)],
  })).filter(l => l.sites.length) : [];
  const final = at => type === 'deny' && map.levels[at].kind === 'district';
  return (<>
    {above.map(({ level, at, sites }) => (
      <Source key={`${level.kind} ${level.id} ${level.target}`} name="Websites Typed In" text={some(sites)} total={count(sites.length, 'website')} from={<From data={map} at={at} final={final(at)} />} action="View">
        <Sites rows={sites.map(s => ({ key: s, name: s }))} />
      </Source>
    ))}
    {own.length > 0 && (
      <Source mine={!map?.district} name="Websites Typed In" text={some(own.map(r => r.domain))} total={count(own.length, 'website')} from={<span className="badge-blue text-xs">Set Here</span>} action={can('policies.edit') ? 'Edit' : 'View'}>
        <ErrorNote error={remove.error} />
        <Sites rows={own.map(r => ({
          key: r.id, name: r.domain, note: <SiteNote map={map} host={r.domain} />,
          end: can('policies.edit') && <button className="text-xs text-red-600 hover:underline disabled:opacity-40" aria-label={`Remove ${r.domain}`} disabled={remove.isPending} onClick={() => remove.mutate(r.id)}>Remove</button>,
        }))} />
      </Source>
    )}
  </>);
}

function Blocklists({ policy, policyId, map }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const remove = useMutation({ mutationFn: id => api.delete(`/policies/${policyId}/blocklists/${id}`), onSuccess: () => refresh(qc, policyId) });
  const own = new Set((policy.blocklists || []).map(b => b.source_id));
  return (<>
    {remove.error && <li className="px-4 py-2"><ErrorNote error={remove.error} /></li>}
    {map.blocklists.filter(b => own.has(b.id) || (map.on && b.from !== null)).map((b) => {
      const inherited = map.on && b.from !== null && b.from < map.start;
      return (
        <Source key={b.id} mine={!inherited && !map.district} name={b.name} text="Downloaded Blocklist" total={count(b.domain_count || 0, 'website')}
          from={inherited ? <From data={map} at={b.from} final={map.levels[b.from].kind === 'district'} /> : <span className="badge-blue text-xs">Set Here</span>}
          remove={own.has(b.id) && can('policies.edit') ? { run: () => remove.mutate(b.id), pending: remove.isPending } : null} />
      );
    })}
  </>);
}

// What the Global Allowlist was: websites the District policy allows for everyone.
function DistrictAllowList({ map }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const edit = map.district && can('policies.edit');
  const { data: list = [], error } = useQuery({ queryKey: ['allow-list'], queryFn: () => api.get('/policies/allow-list') });
  const done = { onSuccess: () => { qc.invalidateQueries({ queryKey: ['allow-list'] }); qc.invalidateQueries({ queryKey: ['policy-map'] }); qc.invalidateQueries({ queryKey: ['policy-inheritance'] }); } };
  const mark = useMutation({ mutationFn: ({ domain, on }) => api.patch(`/policies/allow-list/${encodeURIComponent(domain)}`, { in_lessons: on }), ...done });
  const remove = useMutation({ mutationFn: domain => api.delete(`/policies/allow-list/${encodeURIComponent(domain)}`), ...done });
  const problem = error || mark.error || remove.error;
  if (!list.length && !problem) return null;
  return (
    <Source name="District Allow List" text="Open at Every Level" total={count(list.length, 'website')} action={edit ? 'Edit' : 'View'}
      from={<span className="text-xs text-slate-600">{map.district ? 'For Everyone' : 'From District'}</span>}>
      <ErrorNote error={problem} />
      <Sites rows={list.map(r => ({
        key: r.domain, name: r.domain, note: r.notes && <span className="block text-xs text-slate-600">{r.notes}</span>,
        end: (<>
          {edit ? (
            <label className="flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={r.in_lessons} disabled={mark.isPending} onChange={e => mark.mutate({ domain: r.domain, on: e.target.checked })} />
              Stays Open in Lessons<span className="sr-only">: {r.domain}</span>
            </label>
          ) : r.in_lessons && <span className="text-xs text-slate-600">Stays Open in Lessons</span>}
          {edit && <button className="text-xs text-red-600 hover:underline disabled:opacity-40" aria-label={`Remove ${r.domain}`} disabled={remove.isPending} onClick={() => remove.mutate(r.domain)}>Remove</button>}
        </>),
      }))} />
    </Source>
  );
}

// What to do when Google refuses. `setup` lists the steps still missing there.
function BookmarksProblem({ message, setup }) {
  const { scope, clientId, api: googleApi } = setup || {};
  return (
    <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800">
      <strong>{message}</strong>
      {setup && (
        <ol className="list-decimal list-inside mt-2 space-y-2 text-slate-700">
          {scope && (
            <li>
              In <a href="https://admin.google.com/ac/owl/domainwidedelegation" target="_blank" rel="noreferrer" className="text-primary-600 underline">Google Admin</a>,
              open Security → Access and data control → API controls → Manage Domain Wide Delegation.
              Edit the entry with {clientId ? <>client ID <code className="select-all">{clientId}</code></> : "your service account's client ID"},
              and add this scope. Keep the ones that are there.
              <code className="block select-all bg-slate-800 text-green-300 text-xs rounded p-2 mt-1 break-all">{scope}</code>
            </li>
          )}
          {googleApi && (
            <li>
              Open the <a href={googleApi.url} target="_blank" rel="noreferrer" className="text-primary-600 underline">{googleApi.name}</a> in
              Google Cloud and select Enable. If it says Manage, it is already on.
            </li>
          )}
          <li>Wait a few minutes, then select Sync Now again.</li>
        </ol>
      )}
    </div>
  );
}

const BOOKMARKS = 'managed_bookmarks';
// The bookmarks students get in Google Admin, as allowed websites. Each student
// gets the ones of their own organizational unit.
function Bookmarks({ policy, policyId, map }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const edit = can('policies.edit');
  const { data: google, error } = useQuery({ queryKey: ['policy-bookmarks'], queryFn: () => api.get('/policies/bookmarks') });
  const inherits = policy.inherits || [];
  const value = !map.district && inherits.includes(BOOKMARKS) ? 'inherit' : policy.allow_bookmarks ? 'on' : 'off';
  const save = useMutation({
    mutationFn: to => api.patch(`/policies/${policyId}`, {
      ...(to === 'inherit' ? {} : { allow_bookmarks: to === 'on' }),
      inherits: [...inherits.filter(n => n !== BOOKMARKS), ...(to === 'inherit' ? [BOOKMARKS] : [])],
    }),
    onSuccess: () => { refresh(qc, policyId); qc.invalidateQueries({ queryKey: ['policy-bookmarks'] }); },
  });
  const sync = useMutation({ mutationFn: () => api.post('/policies/bookmarks/sync'), onSuccess: () => { qc.invalidateQueries({ queryKey: ['policy-bookmarks'] }); qc.invalidateQueries({ queryKey: ['policy-map'] }); } });
  const row = map.settings.find(s => s.name === BOOKMARKS);
  const on = value === 'inherit' ? !!row?.values.allow_bookmarks : value === 'on';
  const problem = sync.data?.error || google?.error;
  const { unit } = map.bookmarks;
  const total = google?.units.find(u => u.ou === unit)?.sites.length;
  const state = !on ? 'Off' : !google?.synced_at ? 'On, Not Synced' : total ? `On, ${count(total, 'website')}` : 'On';
  const mine = !map.district && value !== 'inherit';
  return (
    <Source icon={mdiBookmarkOutline} mine={mine} name="Google Managed Bookmarks" total={state} action={edit ? 'Edit' : 'View'}
      text={problem ? 'The Last Sync Failed' : google?.synced_at ? `Synced ${new Date(google.synced_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}` : 'The Bookmarks Students Get in Google Admin'}
      from={map.district || mine ? <span className="badge-blue text-xs">Set Here</span> : map.on && row ? <From data={map} at={row.from} /> : null}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <Choice label="Google Managed Bookmarks" value={value} disabled={!edit || save.isPending} onChange={to => save.mutate(to)}
            options={[...(map.district ? [] : [['inherit', 'Inherit']]), ['on', 'On'], ['off', 'Off']]} />
          {edit && <button className={BTN_S} disabled={sync.isPending} onClick={() => sync.mutate()}>{sync.isPending ? 'Reading From Google…' : 'Sync Now'}</button>}
        </div>
        {on && !map.on && <p className="text-sm text-amber-900">Starts when Policy Inheritance is on.</p>}
        <p className="text-sm text-slate-600">Each student gets the bookmarks of their own OU. A home page opens the whole website, a longer address only that page.</p>
        <ErrorNote error={error || save.error || sync.error} />
        {problem && <BookmarksProblem message={problem} setup={sync.data?.setup} />}
        {google?.units.map(({ ou, sites }) => (
          <details key={ou} open={ou === unit}>
            <summary className="cursor-pointer text-sm font-medium text-slate-800">{ou} ({count(sites.length, 'website')})</summary>
            <div className="mt-2"><Sites rows={sites.map(s => ({ key: s.domain, name: s.domain, note: <span className="block text-xs text-slate-600">{s.urls.join(', ')}</span> }))} /></div>
          </details>
        ))}
        {google?.synced_at && !google.units.length && <p className="text-sm text-slate-600">Google Admin has no managed bookmarks for any OU.</p>}
      </div>
    </Source>
  );
}

function ImportExport({ policy, policyId }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [message, setMessage] = useState('');
  const [ggOpen, setGgOpen] = useState(false);
  const fileRef = useRef();
  const importRules = useMutation({
    mutationFn: rows => api.post(`/policies/${policyId}/rules/import`, rows),
    onSuccess: (data) => { refresh(qc, policyId); setMessage(`Imported ${count(data.imported, 'website')}${data.skipped ? `, ${data.skipped} skipped` : ''}`); },
  });
  const readFile = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const rows = (await file.text()).split('\n').map(l => l.trim()).filter(l => l && !l.startsWith('domain')).map((line) => {
      const [domain, type] = line.split(',').map(v => v.trim());
      return { domain, rule_type: type || 'deny' };
    }).filter(r => r.domain);
    importRules.mutate(rows);
  };
  const save = async () => {
    const res = await fetch(`/api/v1/policies/${policyId}/rules/export`, { headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}` } });
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a'); a.href = url; a.download = 'policy_rules.csv'; a.click();
    URL.revokeObjectURL(url);
  };
  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {can('policies.edit') && <button className={BTN_S} title="Columns: domain, rule_type (allow or deny)" onClick={() => fileRef.current?.click()}>Import CSV</button>}
        <input ref={fileRef} type="file" accept=".csv,.txt" className="hidden" onChange={readFile} />
        <button className={BTN_S} onClick={save} disabled={!policy.domainRules?.length}>Export CSV</button>
        {can('policies.edit') && <button className={BTN_S} onClick={() => setGgOpen(true)}>Import from GoGuardian</button>}
      </div>
      {importRules.error ? <ErrorNote error={importRules.error} /> : message && <p role="status" className="text-sm text-green-700 mt-2">{message}</p>}
      {ggOpen && <GoGuardianImportModal policyId={policyId} onClose={() => setGgOpen(false)} />}
    </div>
  );
}

export default function PolicyWebsites({ policy, policyId, map }) {
  if (!map) return <p className="text-sm text-slate-600">Loading…</p>;
  const own = new Set((policy.blocklists || []).map(b => b.source_id));
  const unused = map.blocklists.filter(b => !own.has(b.id) && !(map.on && b.from !== null && b.from < map.start));
  const onNetwork = ['network', 'subnet'].includes(map.assignments?.find(a => a.id === map.assignment)?.kind);
  const typed = type => policy.domainRules?.some(r => r.rule_type === type) || (map.on && map.sites.some(s => !s.always && s.allow === (type === 'allow')));
  const noBlocks = !typed('deny') && !own.size && !(map.on && map.blocklists.some(b => b.from !== null));
  return (
    <div className="space-y-5">
      {!map.on && <p className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-900">While inheritance is off, every active blocklist applies to everyone.</p>}
      <Box type="deny" title="Blocked" add="Add Blocklist or Websites" policyId={policyId} lists={unused}>
        <Blocklists policy={policy} policyId={policyId} map={map} />
        <TypedIn type="deny" policy={policy} policyId={policyId} map={map} />
        {noBlocks && <li className="p-4 text-sm text-slate-600">No Websites Blocked</li>}
      </Box>
      <Box type="allow" title="Allowed" add="Add Websites" policyId={policyId} district={map.district}>
        <DistrictAllowList map={map} />
        {!onNetwork && <Bookmarks policy={policy} policyId={policyId} map={map} />}
        <TypedIn type="allow" policy={policy} policyId={policyId} map={map} />
      </Box>
      <ImportExport policy={policy} policyId={policyId} />
      <UrlRulesSection policy={policy} policyId={policyId} />
    </div>
  );
}

// Beside a rule of this policy: what the levels above say about the same website.
function SiteNote({ map, host }) {
  if (!map?.on) return null;
  const closed = map.closed.find(c => c.host === host.toLowerCase());
  if (closed) return <span className="block text-xs text-red-700">Stays Blocked by the District Policy</span>;
  const row = map.sites.find(s => s.host === host.toLowerCase());
  if (!row?.above || row.above.allow === row.allow || row.above.from === undefined) return null;
  return <span className="block text-xs text-slate-600">{map.levels[row.above.from].name} {row.above.allow ? 'allows' : 'blocks'} it</span>;
}

// ---------------------------------------------------------------------------
// URL-path rules — extension-only, since DNS never sees a path. Shown below
// the domain rules in the same tab since they're both "rule lists for this
// policy", just enforced at different layers.
// ---------------------------------------------------------------------------
function UrlRulesSection({ policy, policyId }) {
  const qc = useQueryClient();
  const [pattern,  setPattern]  = useState('');
  const [type,      setType]    = useState('deny');
  const rules = policy.urlRules || [];

  const addRule = useMutation({
    mutationFn: () => api.post(`/policies/${policyId}/url-rules`, { pattern: pattern.trim(), rule_type: type }),
    onSuccess:  () => { setPattern(''); refresh(qc, policyId); },
  });

  const deleteRule = useMutation({
    mutationFn: ruleId => api.delete(`/policies/${policyId}/url-rules/${ruleId}`),
    onSuccess:  () => refresh(qc, policyId),
  });

  return (
    <div className="mt-8 pt-6 border-t border-slate-200 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-700">Page Addresses</h3>
        <p className="text-xs text-slate-400 mt-1">
          Only Chrome checks these. Use <code className="bg-slate-100 px-1 rounded">*</code> as a wildcard, as in <code className="bg-slate-100 px-1 rounded">*.example.com/games/*</code>.
        </p>
      </div>

      <div className="flex gap-2 items-center">
        <select className={SELECT} value={type} onChange={e => setType(e.target.value)}>
          <option value="allow">Allow</option>
          <option value="deny">Block</option>
        </select>
        <input className={INPUT} placeholder="youtube.com/watch*v=BUjeVodnbzA"
          value={pattern} onChange={e => setPattern(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && pattern && addRule.mutate()} />
        <button className={BTN_P + ' whitespace-nowrap'} disabled={!pattern.trim() || addRule.isPending}
          onClick={() => addRule.mutate()}>
          Add Rule
        </button>
      </div>
      {addRule.error && <p className="text-red-600 text-sm">{addRule.error.message}</p>}

      {rules.length === 0 ? (
        <div className="text-center py-6 text-slate-400 text-sm">
          No Page Addresses Yet
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Action</th>
                <th className="px-4 py-2 text-left">Pattern</th>
                <th className="px-4 py-2 text-left">Source</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded font-semibold ${RULE_TYPE_COLOR[r.rule_type]}`}>
                      {r.rule_type === 'deny' ? 'Block' : 'Allow'}
                    </span>
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-800 break-all">{r.pattern}</td>
                  <td className="px-4 py-2 text-xs text-slate-400">
                    {r.source === 'goguardian_import' ? 'GoGuardian import' : 'Manual'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => deleteRule.mutate(r.id)}
                      className="text-xs text-red-500 hover:underline">Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2 text-xs text-slate-400 border-t border-slate-100">
            {rules.length} rule{rules.length === 1 ? '' : 's'}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GoGuardian CSV import — upload, preview classification (domain vs URL-path
// rules, anything skipped), then confirm before writing.
// ---------------------------------------------------------------------------
function GoGuardianImportModal({ policyId, onClose }) {
  const qc = useQueryClient();
  const [file,    setFile]    = useState(null);
  const [preview, setPreview] = useState(null);
  const [error,   setError]   = useState('');
  const [busy,    setBusy]    = useState(false);
  const [done,    setDone]    = useState(null);

  const runRequest = async (previewMode) => {
    const form = new FormData();
    form.append('file', file);
    const token = localStorage.getItem('cg_token');
    const res = await fetch(
      `${import.meta.env.VITE_API_URL || ''}/api/v1/policies/${policyId}/import-goguardian${previewMode ? '?preview=1' : ''}`,
      { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  };

  const handlePreview = async () => {
    if (!file) { setError('Choose a CSV file first'); return; }
    setError(''); setBusy(true);
    try {
      setPreview(await runRequest(true));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setError(''); setBusy(true);
    try {
      const result = await runRequest(false);
      setDone(result);
      refresh(qc, policyId);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-semibold text-slate-800">Import from GoGuardian</h3>

        {!done ? (
          <>
            <p className="text-sm text-slate-500">
              Upload a GoGuardian filter-policy CSV export (<code className="bg-slate-100 px-1 rounded">action,url,...</code>).
              Domain-only rows become DNS + extension rules; anything with a URL path or an un-collapsible
              wildcard becomes an extension-only URL-path rule, since DNS can't see a path.
            </p>
            <input type="file" accept=".csv,.txt"
              onChange={e => { setFile(e.target.files[0] || null); setPreview(null); setError(''); }}
              className="block w-full text-sm" />

            {error && <p className="text-red-600 text-sm">{error}</p>}

            {preview && (
              <div className="border border-slate-200 rounded-lg p-3 text-sm space-y-1 bg-slate-50">
                <p><strong>{preview.totalRows}</strong> rows read</p>
                <p><strong>{preview.domainRules.length}</strong> domain rules (DNS + extension)</p>
                <p><strong>{preview.urlRules.length}</strong> URL-path rules (extension only)</p>
                {preview.skipped.length > 0 && (
                  <p className="text-amber-600"><strong>{preview.skipped.length}</strong> rows skipped (e.g. bare IP addresses)</p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button className={BTN_S} onClick={onClose}>Cancel</button>
              {!preview ? (
                <button className={BTN_P} disabled={!file || busy} onClick={handlePreview}>
                  {busy ? 'Reading…' : 'Preview'}
                </button>
              ) : (
                <button className={BTN_P} disabled={busy} onClick={handleConfirm}>
                  {busy ? 'Importing…' : `Import ${preview.domainRules.length + preview.urlRules.length} rules`}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-green-600">
              Imported {done.domainImported} domain rules and {done.urlImported} URL-path rules
              {done.skipped ? ` (${done.skipped} skipped)` : ''}.
            </p>
            <div className="flex justify-end">
              <button className={BTN_P} onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

