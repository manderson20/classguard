import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mdiChevronDown, mdiChevronRight, mdiFolderOutline, mdiPencilOutline, mdiShieldOutline, mdiAccountGroupOutline, mdiAccountOutline } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Icon, PLACES, Result, count, setHere } from '../../components/policy/levels';
import PolicyCheck from '../../components/policy/PolicyCheck';
import PolicyInheritance from '../../components/policy/PolicyInheritance';

const ErrorNote = ({ error }) => (error ? <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{error.message}</p> : null);

// "Blocks 6 More, Allows 3, 2 Settings"
function summary(p) {
  if (p.open) return 'No Filtering';
  const blocks = p.sites + p.categories + p.blocklists;
  return [p.only_allowed && 'Only Allowed Websites Open', blocks && `Blocks ${blocks.toLocaleString()} More`, p.allows && `Allows ${p.allows.toLocaleString()}`,
    p.settings && `${p.settings} Setting${p.settings === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'Inherits Everything';
}

function PolicyTag({ policy }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="badge-blue text-xs">{policy.name}</span>
      <span className="text-xs text-slate-600">{summary(policy)}{policy.place !== 'any' && `, ${PLACES[policy.place]}`}</span>
    </span>
  );
}

function MoveDialog({ item, policies, onClose }) {
  const qc = useQueryClient();
  const [to, setTo] = useState(policies[0]?.id || '');
  const save = useMutation({
    mutationFn: () => api.post('/policies/map/move', { kind: item.kind, value: item.value, policy_id: to }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['policy-map'] }); qc.invalidateQueries({ queryKey: ['policy'] }); qc.invalidateQueries({ queryKey: ['policy-inheritance'] }); onClose(); },
  });
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="move-title" className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        <h2 id="move-title" className="text-lg font-bold text-slate-900">Move Down {item.name}</h2>
        <p className="text-sm text-slate-600 mt-2 mb-4">It stays blocked for the policy you choose, and lower levels can then allow it. It opens for students that policy doesn’t reach.</p>
        {policies.length ? (<>
          <label htmlFor="move-to" className="label">Block It In</label>
          <select id="move-to" autoFocus className="input w-full" value={to} onChange={e => setTo(e.target.value)}>
            {policies.map(p => <option key={p.id} value={p.id}>{p.name} ({p.where})</option>)}
          </select>
        </>) : <p className="text-sm text-slate-700">Assign a policy to an OU first.</p>}
        <div className="mt-3"><ErrorNote error={save.error} /></div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary disabled:opacity-50" disabled={!to || save.isPending}>{save.isPending ? 'Moving…' : 'Move Down'}</button>
        </div>
      </form>
    </div>
  );
}

// What applies at the chosen level.
function Panel({ node, map }) {
  const { can } = useAuth();
  const [onlyHere, setOnlyHere] = useState(false);
  const [place, setPlace] = useState('on_campus');
  const [moving, setMoving] = useState(null);
  const isDistrict = node === map.district;
  const byPlace = map.ous.some(o => o.policies.some(p => p.place !== 'any'));
  const { data, error, isLoading } = useQuery({
    queryKey: ['policy-map', isDistrict ? 'district' : node.path, byPlace && place],
    queryFn: () => api.get(isDistrict ? `/policies/map/policy/${node.id}` : `/policies/map/ou?path=${encodeURIComponent(node.path)}&place=${byPlace ? place : 'any'}`),
  });
  const here = data ? setHere(data) : 0;
  const policies = isDistrict ? [node] : node.policies;
  const targets = map.ous.flatMap(o => o.policies.map(p => ({ id: p.id, name: p.name, where: o.path }))).filter((p, i, all) => p.id !== map.district?.id && all.findIndex(x => x.id === p.id) === i);
  return (
    <section aria-label={node.name} className="card overflow-hidden">
      <div className="p-4 pb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {!isDistrict && <p className="text-xs text-slate-600 break-words">{[map.district?.name, ...node.path.split('/').filter(Boolean)].filter(Boolean).join(' › ')}</p>}
          <h2 className="text-lg font-bold text-slate-900 mt-0.5">{node.name}</h2>
          <p className="text-sm text-slate-600">{count(isDistrict ? map.students : node.students, 'student')}</p>
        </div>
        <span className="flex flex-col gap-1.5 items-end">
          {[...new Map(policies.map(p => [p.id, p])).values()].map(p => (
            <Link key={p.id} to={`/admin/policies/${p.id}`} className="btn-primary btn-sm inline-flex items-center gap-1"><Icon path={mdiPencilOutline} size={0.65} />
              {policies.length > 1 ? p.name : can('policies.edit') ? 'Edit Policy' : 'Open Policy'}</Link>
          ))}
        </span>
      </div>
      <div className="px-4 pb-3 flex flex-wrap gap-2 items-center">
        {!isDistrict && [[false, 'Everything'], [true, `Set Here (${here})`]].map(([v, text]) => (
          <button key={text} aria-pressed={onlyHere === v} onClick={() => setOnlyHere(v)}
            className={`rounded-full px-3 py-1 text-xs font-medium ${onlyHere === v ? 'bg-primary-600 text-white' : 'border border-slate-300 text-slate-700 hover:bg-slate-50'}`}>{text}</button>
        ))}
        {!isDistrict && byPlace && (
          <select aria-label="Location" className="input text-xs py-1 w-auto ml-auto" value={place} onChange={e => setPlace(e.target.value)}>
            <option value="on_campus">At School</option><option value="off_campus">Away From School</option>
          </select>
        )}
      </div>
      <div className="px-4"><ErrorNote error={error} /></div>
      {isLoading && <p className="px-4 pb-4 text-sm text-slate-600">Loading…</p>}
      {data && <Result data={data} onlyHere={onlyHere && !isDistrict} onMove={isDistrict && can('policies.edit') ? setMoving : undefined} />}
      {moving && <MoveDialog item={moving} policies={targets} onClose={() => setMoving(null)} />}
    </section>
  );
}

function Units({ map, search }) {
  const [params, setParams] = useSearchParams();
  const [closed, setClosed] = useState(() => new Set());
  const [all, setAll] = useState(false);
  const chosen = map.ous.find(o => o.path === params.get('ou')) || map.district;
  const choose = path => setParams(path ? { ou: path } : {}, { replace: true });
  const used = o => o.students > 0 || map.ous.some(x => x.policies.length && (x === o || x.path.startsWith(`${o.path}/`)));
  const text = search.trim().toLowerCase();
  const fits = o => [o.name, ...o.policies.map(p => p.name)].some(t => t.toLowerCase().includes(text));
  const listed = map.ous.filter(o => all || used(o));
  const inside = o => [...closed].some(path => o.path.startsWith(`${path}/`));
  const rows = text ? listed.filter(fits) : listed.filter(o => !inside(o));
  const hidden = map.ous.length - listed.length;
  const toggle = path => setClosed((old) => { const next = new Set(old); if (!next.delete(path)) next.add(path); return next; });
  const d = map.district;
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_30rem] gap-5 items-start">
      <div>
        {d && (<>
          <button onClick={() => choose(null)} aria-pressed={chosen === d}
            className={`card w-full text-left p-4 border-2 flex items-center gap-3 ${chosen === d ? 'border-primary-600' : 'border-slate-300 hover:border-primary-300'}`}>
            <Icon path={mdiShieldOutline} size={1} className="text-primary-600" />
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-slate-900">{d.name}</span>
              <span className="block text-xs text-slate-600">District Policy. Blocks {d.categories.toLocaleString()} {d.categories === 1 ? 'category' : 'categories'}, {count(d.sites, 'website')} and {count(d.blocklists, 'blocklist')} at every level.</span>
            </span>
            <span className="text-sm text-slate-600">{count(map.students, 'student')}</span>
          </button>
          <div className="ml-6 border-l-2 border-slate-300 h-4" />
        </>)}
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {rows.map((o) => {
            const parent = listed.some(x => x.path.startsWith(`${o.path}/`));
            return (
              <li key={o.path} className={`flex items-center gap-2 pr-4 ${chosen === o ? 'bg-primary-50 ring-2 ring-inset ring-primary-600' : 'hover:bg-slate-50'}`} style={{ paddingLeft: 12 + (text ? 0 : o.depth * 26) }}>
                {parent && !text
                  ? <button className="p-1 text-slate-500" aria-expanded={!closed.has(o.path)} aria-label={`${closed.has(o.path) ? 'Show' : 'Hide'} OUs in ${o.name}`} onClick={() => toggle(o.path)}><Icon path={closed.has(o.path) ? mdiChevronRight : mdiChevronDown} /></button>
                  : <span className="w-[26px]" />}
                <button className="flex-1 min-w-0 flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1 py-2.5 text-left" aria-pressed={chosen === o} title={o.path} onClick={() => choose(o.path)}>
                  <Icon path={mdiFolderOutline} className="text-slate-500" />
                  <span className="text-sm font-medium text-slate-900 flex-1 min-w-0 sm:flex-none sm:w-40 break-words">{o.name}</span>
                  <span className="flex flex-col gap-1 min-w-0 order-last w-full pl-7 sm:order-none sm:w-auto sm:pl-0 sm:flex-1">
                    {o.policies.map((p, i) => <PolicyTag key={i} policy={p} />)}
                    {!o.policies.length && <span className="text-xs text-slate-500">Inherits Everything</span>}
                  </span>
                  <span className="text-xs text-slate-600 whitespace-nowrap">{count(o.students, 'student')}</span>
                </button>
              </li>
            );
          })}
          {!rows.length && <li className="p-8 text-center text-sm text-slate-600">{text ? 'Nothing Found' : 'No OUs yet. Sync Google first.'}</li>}
        </ul>
        {(hidden > 0 || all) && <button className="mt-3 text-sm text-primary-600 hover:underline" onClick={() => setAll(!all)}>{all ? 'Hide OUs Without Students' : `Show ${count(hidden, 'OU')} Without Students`}</button>}
        {map.uncovered.total > 0 && (
          <details className="mt-3 text-sm text-slate-600">
            <summary className={map.uncovered.students.length ? 'cursor-pointer' : 'list-none'}>{count(map.uncovered.total, 'student')} in no OU with a policy</summary>
            <ul className="mt-2 space-y-1">
              {map.uncovered.students.map(s => <li key={s.id}><Link className="text-primary-600 hover:underline" to={`/admin/users/${s.id}`}>{s.name}</Link> {s.ou || 'No OU'}</li>)}
              {map.uncovered.students.length > 0 && map.uncovered.total > map.uncovered.students.length && <li>And {(map.uncovered.total - map.uncovered.students.length).toLocaleString()} more</li>}
            </ul>
          </details>
        )}
      </div>
      {chosen && <Panel key={chosen.path || 'district'} node={chosen} map={map} />}
    </div>
  );
}

function Groups({ map, search }) {
  const text = search.trim().toLowerCase();
  const fits = r => [r.name, r.policy.name].some(t => t?.toLowerCase().includes(text));
  const list = (title, rows, icon, empty) => (
    <section className="card overflow-hidden">
      <h2 className="px-4 py-3 font-semibold text-slate-900 border-b border-slate-100">{title}</h2>
      <ul className="divide-y divide-slate-100">
        {rows.filter(fits).map((r, i) => (
          <li key={i} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
            <Icon path={icon} className="text-slate-500" />
            <span className="text-sm font-medium text-slate-900 w-48 break-words">{r.name}</span>
            <span className="flex-1 min-w-[12rem]"><PolicyTag policy={r.policy} /></span>
            <span className="text-xs text-slate-600">{r.students === undefined ? '' : `Priority ${r.priority}, ${count(r.students, 'student')}`}</span>
            <Link className="text-sm text-primary-600 hover:underline" to={`/admin/policies/${r.policy.id}`}>Open Policy</Link>
          </li>
        ))}
        {!rows.filter(fits).length && <li className="p-6 text-center text-sm text-slate-600">{text ? 'Nothing Found' : empty}</li>}
      </ul>
    </section>
  );
  return (
    <div className="space-y-5">
      {list('Groups', map.groups, mdiAccountGroupOutline, 'No Group Has a Policy')}
      {list('Single Students', map.singles, mdiAccountOutline, 'No Student Has Their Own Policy')}
    </div>
  );
}

const TABS = [['units', 'Organizational Units'], ['groups', 'Groups and Students'], ['check', 'Check a Student'], ['inheritance', 'Inheritance']];

export default function PolicyMapPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const canMap = can('policies.view'), canInherit = can('policy_inheritance.view');
  const tabs = TABS.filter(([id]) => (id === 'inheritance' ? canInherit : canMap));
  const tab = tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : tabs[0][0];
  const { data: map, error, isLoading } = useQuery({ queryKey: ['policy-map', 'map'], queryFn: () => api.get('/policies/map'), enabled: canMap });
  return (
    <div className="p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Policy Map</h1>
          <p className="text-sm text-slate-600 mt-1">Each level inherits from the one above it. District blocks are final.</p>
        </div>
        {(tab === 'units' || tab === 'groups') && <input type="search" aria-label="Find" className="input w-72" placeholder="Find an OU, group or policy" value={search} onChange={e => setSearch(e.target.value)} />}
      </div>
      <div role="tablist" className="flex flex-wrap gap-x-6 border-b border-slate-200 mb-5">
        {tabs.map(([id, text]) => (
          <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'units' ? {} : { tab: id })}
            className={`pb-2.5 text-sm font-semibold -mb-px border-b-2 ${tab === id ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{text}</button>
        ))}
      </div>
      {map && !map.on && tab !== 'inheritance' && (
        <p className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-4 py-2.5 text-sm mb-5">
          Inheritance is off, so students get only their closest policy. {tab === 'check' ? '' : 'This map shows how it will work. '}
          {canInherit && <button className="font-medium underline" onClick={() => setParams({ tab: 'inheritance' })}>See What Would Change</button>}
        </p>
      )}
      <ErrorNote error={error} />
      {tab === 'inheritance' && <PolicyInheritance />}
      {tab === 'check' && map && <PolicyCheck on={map.on} />}
      {canMap && isLoading && <p className="text-sm text-slate-600">Loading…</p>}
      {map && !map.district && tab !== 'inheritance' && <p className="text-sm text-slate-700 mb-4">Choose a District policy first: open a policy and turn on “District Default Policy” under Settings.</p>}
      {map && tab === 'units' && <Units map={map} search={search} />}
      {map && tab === 'groups' && <Groups map={map} search={search} />}
    </div>
  );
}
