import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mdiChevronDown, mdiChevronRight, mdiFolderOutline, mdiPencilOutline, mdiShieldOutline, mdiAccountGroupOutline, mdiAccountOutline, mdiLaptop, mdiLanConnect } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Icon, PLACES, Result, count, setHere } from '../../components/policy/levels';
import Modal from '../../components/Modal';
import PageHeader from '../../components/page/PageHeader';
import PageChoice from '../../components/page/Choice';
import Tabs from '../../components/page/Tabs';
import PolicyCheck from '../../components/policy/PolicyCheck';
import PolicyInheritance from '../../components/policy/PolicyInheritance';

const ErrorNote = ({ error }) => (error ? <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{error.message}</p> : null);

// "Blocks 6 More, Allows 3, 2 Settings"
function summary(p) {
  if (p.open) return 'No Filtering';
  const blocks = p.sites + p.categories + p.blocklists;
  return [p.only_allowed && 'Only Allowed Websites Open', blocks && `Blocks ${blocks.toLocaleString()} More`, p.allows && `Allows ${p.allows.toLocaleString()}`,
    p.bookmarks && `Bookmarks ${p.bookmarks === 'on' ? 'On' : 'Off'}`, p.settings && `${p.settings} Setting${p.settings === 1 ? '' : 's'}`].filter(Boolean).join(', ') || 'Inherits Everything';
}

function PolicyTag({ policy }) {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className={`${policy.for_staff ? 'badge-purple' : 'badge-blue'} text-xs`}>{policy.for_staff && 'Staff: '}{policy.name}</span>
      <span className="text-xs text-slate-600">{summary(policy)}{policy.place && policy.place !== 'any' && `, ${PLACES[policy.place]}`}</span>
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
    <Modal title={`Move Down ${item.name}`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="move-down" className="btn-primary" disabled={!to || save.isPending}>{save.isPending ? 'Moving…' : 'Move Down'}</button>
      </>
    )}>
      <form id="move-down" onSubmit={e => { e.preventDefault(); if (to) save.mutate(); }}>
        <p className="text-sm text-slate-600 mb-4">It stays blocked for the policy you choose, and lower levels can then allow it. It opens at once where that policy doesn’t reach, or where a lower policy already allows it.</p>
        {policies.length ? (
          <label className="block"><span className="label">Block It In</span>
            <select autoFocus className="input" value={to} onChange={e => setTo(e.target.value)}>
              {policies.map(p => <option key={p.id} value={p.id}>{p.name} ({p.where})</option>)}
            </select>
          </label>
        ) : <p className="text-sm text-slate-700">Apply a policy to an OU or a network first.</p>}
        <div className="mt-3"><ErrorNote error={save.error} /></div>
      </form>
    </Modal>
  );
}

// How many people are in an OU. Staff are only counted where there are no students,
// or where a policy for staff makes it matter.
const who = o => [(o.students > 0 || !o.staff) && count(o.students, 'student'), o.staff > 0 && (!o.students || o.policies.some(p => p.for_staff)) && `${o.staff.toLocaleString()} staff`].filter(Boolean).join(', ');

// All School Networks, and each network under it. Networks with the DNS of the
// school but no policy are there too, as they are in IP Address Management.
const networkNodes = map => [
  { kind: 'network', subnet: '', name: 'All School Networks', depth: 0, policies: map.network.policy ? [map.network.policy] : [] },
  ...map.subnets.map(s => ({ ...s, kind: 'network', name: s.name || s.subnet, depth: s.depth + 1 })),
];

// What applies at the chosen level.
function Panel({ node, map }) {
  const { can } = useAuth();
  const [onlyHere, setOnlyHere] = useState(false);
  const [moving, setMoving] = useState(null);
  const isDistrict = node === map.district, network = node.kind === 'network';
  // In an OU, students and staff each have their own policies.
  const [params] = useSearchParams();
  const both = !isDistrict && !network && (node.staff > 0 || node.policies.some(p => p.for_staff));
  const [staff, setStaff] = useState(both && (params.get('for') === 'staff' || !node.students));
  const [picked, setPlace] = useState(null);
  const place = picked || (staff ? 'off_campus' : 'on_campus'); // at school, DNS filters staff already
  const byPlace = !network && !isDistrict && map.ous.some(o => o.policies.some(p => p.place !== 'any' && !!p.for_staff === staff));
  const { data, error, isLoading } = useQuery({
    queryKey: ['policy-map', isDistrict ? 'district' : network ? `network ${node.subnet}` : node.path, byPlace && place, staff],
    queryFn: () => api.get(isDistrict ? `/policies/map/policy/${node.id}` : network ? `/policies/map/network${node.subnet ? `?address=${encodeURIComponent(node.subnet)}` : ''}` : `/policies/map/ou?path=${encodeURIComponent(node.path)}&place=${byPlace ? place : 'any'}${staff ? '&for=staff' : ''}`),
  });
  const here = data && !data.unfiltered ? setHere(data) : 0;
  const policies = isDistrict ? [node] : node.policies.filter(p => !!p.for_staff === staff);
  const targets = [...map.ous.flatMap(o => o.policies.filter(p => !p.for_staff).map(p => ({ id: p.id, name: p.name, where: p.place && p.place !== 'any' ? `${o.path}, ${PLACES[p.place]}` : o.path }))), ...networkNodes(map).flatMap(n => n.policies.map(p => ({ id: p.id, name: p.name, where: n.subnet || n.name })))].filter((p, i, all) => p.id !== map.district?.id && all.findIndex(x => x.id === p.id) === i);
  return (
    <section aria-label={node.name} className="card overflow-hidden">
      <div className="p-4 pb-3 flex items-start justify-between gap-3">
        <div className="min-w-0">
          {!isDistrict && <p className="text-xs text-slate-600 break-words">{[map.district?.name, ...(network ? [node.subnet && 'All School Networks', node.subnet] : node.path.split('/'))].filter(Boolean).join(' › ')}</p>}
          <h2 className="text-lg font-bold text-slate-900 mt-0.5">{node.name}</h2>
          <p className="text-sm text-slate-600">{network ? 'Every device, staff and guests included' : isDistrict ? `Every network, ${count(map.students, 'student')}` : staff ? `${node.staff.toLocaleString()} staff, on school computers` : count(node.students, 'student')}</p>
        </div>
        <span className="flex flex-col gap-1.5 items-end">
          {[...new Map(policies.map(p => [p.id, p])).values()].map(p => (
            <Link key={p.id} to={`/admin/policies/${p.id}`} className="btn-primary btn-sm inline-flex items-center gap-1"><Icon path={mdiPencilOutline} size={0.65} />
              {policies.length > 1 ? p.name : can('policies.edit') ? 'Edit Policy' : 'Open Policy'}</Link>
          ))}
        </span>
      </div>
      <div className="px-4 pb-3 flex flex-wrap gap-2 items-center">
        {both && <div className="basis-full"><PageChoice label="Policies For" value={staff} onChange={setStaff} options={[[false, 'Students'], [true, 'Staff']]} /></div>}
        {!isDistrict && !data?.unfiltered && <PageChoice label="Show" value={onlyHere} onChange={setOnlyHere} options={[[false, 'Everything'], [true, `Set Here (${here})`]]} />}
        {byPlace && (
          <select aria-label="Location" className="input w-auto! sm:ml-auto" value={place} onChange={e => setPlace(e.target.value)}>
            <option value="on_campus">At School</option><option value="off_campus">Away From School</option>
          </select>
        )}
      </div>
      <div className="px-4"><ErrorNote error={error} /></div>
      {isLoading && <p className="px-4 pb-4 text-sm text-slate-600">Loading…</p>}
      {data?.unfiltered && <p className="px-4 pb-4 text-sm text-slate-600">No staff policy applies here, so nothing is filtered for staff outside the school network.</p>}
      {data && !data.unfiltered && <Result data={data} onlyHere={onlyHere && !isDistrict} onMove={isDistrict && can('policies.edit') ? setMoving : undefined} />}
      {moving && <MoveDialog item={moving} policies={targets} onClose={() => setMoving(null)} />}
    </section>
  );
}

function Units({ map, search }) {
  const [params, setParams] = useSearchParams();
  const [closed, setClosed] = useState(() => new Set());
  const [all, setAll] = useState(false);
  const chosen = map.ous.find(o => o.path === params.get('ou')) || map.district;
  const choose = path => setParams(path ? { tab: 'units', ou: path } : { tab: 'units' }, { replace: true });
  const used = o => o.students > 0 || o === chosen || map.ous.some(x => x.policies.length && (x === o || x.path.startsWith(`${o.path}/`)));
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
          <District map={map} chosen={chosen === d} onClick={() => choose(null)} />
          <div className="ml-6 border-l-2 border-slate-300 h-4" />
        </>)}
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {rows.map((o) => {
            const parent = listed.some(x => x.path.startsWith(`${o.path}/`));
            return (
              <li key={o.path} className={`flex items-center gap-2 pr-4 ${chosen === o ? 'bg-primary-50 ring-2 ring-inset ring-primary-600' : 'hover:bg-slate-50'}`} style={{ paddingLeft: 12 + (text ? 0 : o.depth * 26) }}>
                {parent && !text
                  ? <button className="p-1 pointer-coarse:p-2.5 text-slate-500" aria-expanded={!closed.has(o.path)} aria-label={`${closed.has(o.path) ? 'Show' : 'Hide'} OUs in ${o.name}`} onClick={() => toggle(o.path)}><Icon path={closed.has(o.path) ? mdiChevronRight : mdiChevronDown} /></button>
                  : <span className="w-[26px]" />}
                <button className="flex-1 min-w-0 flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1 py-2.5 text-left" aria-pressed={chosen === o} title={o.path} onClick={() => choose(o.path)}>
                  <Icon path={mdiFolderOutline} className="text-slate-500" />
                  <span className="text-sm font-medium text-slate-900 flex-1 min-w-0 sm:flex-none sm:w-40 break-words">{o.name}</span>
                  <span className="flex flex-col gap-1 min-w-0 order-last w-full pl-7 sm:order-none sm:w-auto sm:pl-0 sm:flex-1">
                    {o.policies.map((p, i) => <PolicyTag key={i} policy={p} />)}
                    {!o.policies.length && <span className="text-xs text-slate-500">Inherits Everything</span>}
                  </span>
                  <span className="text-xs text-slate-600 whitespace-nowrap">{who(o)}</span>
                </button>
              </li>
            );
          })}
          {!rows.length && <li className="p-8 text-center text-sm text-slate-600">{text ? 'Nothing Found' : 'No OUs yet. Sync Google first.'}</li>}
        </ul>
        {(hidden > 0 || all) && <button className="mt-3 text-sm text-primary-700 hover:underline pointer-coarse:min-h-11" onClick={() => setAll(!all)}>{all ? 'Hide OUs Without Students' : `Show ${count(hidden, 'OU')} Without Students`}</button>}
        {map.uncovered.total > 0 && (
          <details className="mt-3 text-sm text-slate-600">
            <summary className={map.uncovered.students.length ? 'cursor-pointer pointer-coarse:py-3' : 'list-none'}>{count(map.uncovered.total, 'student')} in no OU with a policy</summary>
            <ul className="mt-2 space-y-1">
              {map.uncovered.students.map(s => <li key={s.id}><Link className="text-primary-700 hover:underline" to={`/admin/users/${s.id}`}>{s.name}</Link> {s.ou || 'No OU'}</li>)}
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
            <Link className="text-sm text-primary-700 hover:underline" to={`/admin/policies/${r.policy.id}`}>Open Policy</Link>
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

function District({ map, chosen, onClick }) {
  const d = map.district;
  return (
    <button onClick={onClick} aria-pressed={chosen}
      className={`card w-full text-left p-4 border-2 flex items-center gap-3 ${chosen ? 'border-primary-600' : 'border-slate-300 hover:border-primary-300'}`}>
      <Icon path={mdiShieldOutline} size={1} className="text-primary-600" />
      <span className="flex-1 min-w-0">
        <span className="block font-semibold text-slate-900">{d.name}</span>
        <span className="block text-xs text-slate-600">District Policy. Blocks {d.categories.toLocaleString()} {d.categories === 1 ? 'category' : 'categories'}, {count(d.sites, 'website')} and {count(d.blocklists, 'blocklist')} on every network, for every student and for staff with a policy.</span>
      </span>
    </button>
  );
}

function NetworkRow({ node, chosen, onClick }) {
  return (
    <li>
      <button className={`w-full flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1 py-2.5 pr-4 text-left ${chosen ? 'bg-primary-50 ring-2 ring-inset ring-primary-600' : 'hover:bg-slate-50'}`} style={{ paddingLeft: 16 + node.depth * 26 }} aria-pressed={chosen} onClick={onClick}>
        <Icon path={mdiLanConnect} className="text-slate-500" />
        <span className="flex-1 min-w-0 sm:flex-none sm:w-44">
          <span className="block text-sm font-medium text-slate-900 break-words">{node.name}</span>
          {node.subnet && node.name !== node.subnet && <span className="block text-xs text-slate-600">{node.subnet}</span>}
        </span>
        <span className="flex flex-col gap-1 min-w-0 order-last w-full pl-7 sm:order-none sm:w-auto sm:pl-0 sm:flex-1">
          {node.policies.map(p => <PolicyTag key={p.id} policy={p} />)}
          {!node.policies.length && <span className="text-xs text-slate-500">Inherits Everything</span>}
        </span>
      </button>
    </li>
  );
}

function Networks({ map, search }) {
  const [params, setParams] = useSearchParams();
  const nodes = networkNodes(map);
  const at = params.get('network');
  const chosen = nodes.find(n => n.subnet === at) || (at === 'network' && nodes[0]) || map.district || nodes[0];
  const choose = n => setParams({ tab: 'networks', ...(n && { network: n.subnet || 'network' }) }, { replace: true });
  const text = search.trim().toLowerCase();
  const rows = nodes.filter(n => [n.name, n.subnet, ...n.policies.map(p => p.name)].some(t => t.toLowerCase().includes(text)));
  return (
    <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_30rem] gap-5 items-start">
      <div>
        {map.district && (<><District map={map} chosen={chosen === map.district} onClick={() => choose(null)} /><div className="ml-6 border-l-2 border-slate-300 h-4" /></>)}
        <ul className="card divide-y divide-slate-100 overflow-hidden">
          {rows.map(n => <NetworkRow key={n.subnet} node={n} chosen={chosen === n} onClick={() => choose(n)} />)}
          {!rows.length && <li className="p-8 text-center text-sm text-slate-600">Nothing Found</li>}
        </ul>
        <p className="mt-3 text-sm text-slate-600">Networks come from <Link to="/admin/ipam" className="text-primary-700 hover:underline">IP Address Management</Link>.</p>
      </div>
      <Panel key={chosen.subnet ?? 'district'} node={chosen} map={map} />
    </div>
  );
}

// The District policy, and where it splits: networks for DNS, OUs for Chrome.
// Below the first levels only places with their own policy are listed.
function Everything({ map }) {
  const [, setParams] = useSearchParams();
  const own = o => o.policies.length > 0 || map.ous.some(x => x.policies.length && x.path.startsWith(`${o.path}/`));
  const ous = map.ous.filter(o => own(o) || (o.depth < 2 && o.students > 0));
  const all = networkNodes(map), networks = all.filter(n => n.depth < 2 || n.policies.length);
  const column = (title, text, icon, rows, more, tab) => (
    <section className="card overflow-hidden" aria-label={title}>
      <div className="flex items-center gap-3 px-4 py-3 bg-slate-50 border-b border-slate-200">
        <Icon path={icon} size={1.1} className="text-primary-600" />
        <div><h2 className="font-semibold text-slate-900">{title}</h2><p className="text-xs text-slate-600">{text}</p></div>
      </div>
      <ul className="divide-y divide-slate-100">{rows}</ul>
      {more > 0 && <button className="px-4 py-2.5 pointer-coarse:min-h-11 text-sm text-primary-700 hover:underline" onClick={() => setParams({ tab })}>{`Show ${more.toLocaleString()} More`}</button>}
    </section>
  );
  const split = <div className="hidden xl:grid grid-cols-2 gap-5" aria-hidden="true">{[0, 1].map(i => <span key={i} className="mx-auto border-l-2 border-slate-300 h-5" />)}</div>;
  return (
    <div>
      {map.district && (<><District map={map} chosen={false} onClick={() => setParams({ tab: 'units' })} />{split}</>)}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start mt-5 xl:mt-0">
        {column('Networks', 'Filtered by DNS: every device, staff included', mdiLanConnect,
          networks.map(n => <NetworkRow key={n.subnet} node={n} chosen={false} onClick={() => setParams({ tab: 'networks', network: n.subnet || 'network' })} />), all.length - networks.length, 'networks')}
        {column('Google Organizational Units', 'Filtered by the Chrome extension: at school and at home', mdiLaptop, ous.length ? ous.map(o => (
          <li key={o.path}>
            <button className="w-full flex flex-wrap sm:flex-nowrap items-center gap-x-2.5 gap-y-1 py-2.5 pr-4 text-left hover:bg-slate-50" style={{ paddingLeft: 16 + o.depth * 26 }} title={o.path} onClick={() => setParams({ tab: 'units', ou: o.path })}>
              <Icon path={mdiFolderOutline} className="text-slate-500" />
              <span className="text-sm font-medium text-slate-900 flex-1 min-w-0 sm:flex-none sm:w-40 break-words">{o.name}</span>
              <span className="flex flex-col gap-1 min-w-0 order-last w-full pl-7 sm:order-none sm:w-auto sm:pl-0 sm:flex-1">
                {o.policies.map((p, i) => <PolicyTag key={i} policy={p} />)}
                {!o.policies.length && <span className="text-xs text-slate-500">Inherits Everything</span>}
              </span>
              <span className="text-xs text-slate-600 whitespace-nowrap">{who(o)}</span>
            </button>
          </li>
        )) : <li className="p-8 text-center text-sm text-slate-600">No OUs yet. Sync Google first.</li>, map.ous.filter(o => o.students > 0 && !ous.includes(o)).length, 'units')}
      </div>
      {map.groups.length + map.singles.length > 0 && (
        <button className="mt-4 text-sm text-primary-700 hover:underline pointer-coarse:min-h-11" onClick={() => setParams({ tab: 'groups' })}>
          {[map.groups.length > 0 && count(map.groups.length, 'group'), map.singles.length > 0 && count(map.singles.length, 'student')].filter(Boolean).join(' and ')} with {map.groups.length + map.singles.length === 1 ? 'its' : 'their'} own policy
        </button>
      )}
    </div>
  );
}

const TABS = [['everything', 'Everything'], ['units', 'Organizational Units'], ['networks', 'Networks'], ['groups', 'Groups and Students'], ['check', 'Check'], ['inheritance', 'Inheritance']];

export default function PolicyMapPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const canMap = can('policies.view'), canInherit = can('policy_inheritance.view');
  const tabs = TABS.filter(([id]) => (id === 'inheritance' ? canInherit : canMap));
  const tab = tabs.some(([id]) => id === params.get('tab')) ? params.get('tab') : canMap && params.get('ou') ? 'units' : tabs[0][0];
  const { data: map, error, isLoading } = useQuery({ queryKey: ['policy-map', 'map'], queryFn: () => api.get('/policies/map'), enabled: canMap });
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Policy Map" actions={['units', 'networks', 'groups'].includes(tab) && (
        <input type="search" aria-label="Find" className="input sm:w-72!" placeholder="Find a place or policy" value={search} onChange={e => setSearch(e.target.value)} />
      )}>
        Each level inherits from the one above it. District blocks are final.
      </PageHeader>
      <Tabs tabs={tabs} value={tab} onChange={id => setParams(id === 'everything' ? {} : { tab: id })} />
      {map && !map.on && tab !== 'inheritance' && (
        <p className="bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-4 py-2.5 text-sm mb-5">
          Inheritance is off, so students, staff and networks get only their closest policy. {tab === 'check' ? '' : 'This map shows how it will work. '}
          {canInherit && <button className="tap font-medium underline" onClick={() => setParams({ tab: 'inheritance' })}>See What Would Change</button>}
        </p>
      )}
      <ErrorNote error={error} />
      {tab === 'inheritance' && <PolicyInheritance />}
      {tab === 'check' && map && <PolicyCheck on={map.on} />}
      {canMap && isLoading && <p className="text-sm text-slate-600">Loading…</p>}
      {map && !map.district && tab !== 'inheritance' && <p className="text-sm text-slate-700 mb-4">Choose a District policy first: open a policy and turn on “District Default Policy” under Settings.</p>}
      {map && tab === 'everything' && <Everything map={map} />}
      {map && tab === 'networks' && <Networks map={map} search={search} />}
      {map && tab === 'units' && <Units map={map} search={search} />}
      {map && tab === 'groups' && <Groups map={map} search={search} />}
    </div>
  );
}
