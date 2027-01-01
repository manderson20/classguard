import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import api from '../../lib/api';
import { downloadFile } from '../../lib/download';
import { useAuth } from '../../contexts/AuthContext';
import SiteLink from '../../components/SiteLink';
import { decodeFile, parseTable, findHeaderRow, detectColumns, toCount } from '../../lib/siteList';

const n = v => v.toLocaleString();
const sites = v => `${n(v)} site${v === 1 ? '' : 's'}`;
const date = v => new Date(v).toLocaleDateString([], { dateStyle: 'medium' });
const PERIODS = [[7, 'Last 7 days'], [30, 'Last 30 days'], [90, 'Last 90 days'], [400, 'Everything kept']];

// Value '' is no end time.
const LENGTHS = [['', 'Until I turn it off'], [30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']];
const time = v => new Date(v).toLocaleTimeString([], { timeStyle: 'short' });

const SOURCES = [
  { key: 'chrome', label: 'Pages students opened', help: 'Web pages in students’ Chrome. This is the closest match to GoGuardian’s reports.' },
  { key: 'network', label: 'Network lookups', help: 'Every device that uses ClassGuard’s DNS, staff included. One page can cause many lookups, and ads and trackers count too, so these numbers are much higher.' },
  { key: 'mac', label: 'Mac apps', help: 'Connections from students’ Macs, if the Mac app’s website filter is on.' },
];

const ErrorNote = ({ error }) => (error
  ? <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{error.message}</p> : null);

// Every policy that would have blocked a site, for any of the students who tried it.
const BlockedBy = ({ policies }) => (policies.length
  ? <ul className="space-y-0.5">{policies.map(p => <li key={p}>{p}</li>)}</ul>
  : <span className="text-slate-600">Not recorded</span>);

const Where = ({ anywhere }) => (
  <span className="whitespace-nowrap text-slate-600">{anywhere ? 'School and home' : 'School network only'}</span>
);

// ---------------------------------------------------------------------------
// The switch
// ---------------------------------------------------------------------------
// state.on with turnOn changes when it ends.
function Confirm({ turnOn, state, onClose }) {
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState('');
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: () => api.put('/passive-mode', { on: turnOn, minutes: turnOn && minutes ? Number(minutes) : null, confirmation: text }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['passive-mode'] });
      onClose();
    },
  });
  const [title, button] = !turnOn ? ['Turn off Passive Mode', 'Turn off']
    : state.on ? ['Change when Passive Mode ends', 'Save'] : ['Turn on Passive Mode', 'Turn on'];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="passive-title" className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6"
        onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        <h2 id="passive-title" className="text-lg font-bold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-600 mt-2 mb-4">
          {turnOn
            ? 'ClassGuard doesn’t block websites for anyone except your test classes. Safe search and its other limits are off too. Without another filter, such as GoGuardian, students can open anything, so choose a short time if you’re only troubleshooting.'
            : 'ClassGuard starts blocking websites within about two minutes, for every student and for every device that uses its DNS. If another filter is still running, both will block.'}
        </p>
        {turnOn && (
          <label className="block mb-4"><span className="label">How long</span>
            <select className="input w-full" value={minutes} onChange={e => setMinutes(e.target.value)}>
              {LENGTHS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}
            </select>
            {minutes && <span className="block text-sm text-slate-600 mt-1">Counted from now. Blocking starts by itself when the time is up.</span>}
          </label>
        )}
        <label htmlFor="passive-confirm" className="label">Type CONFIRM to continue</label>
        <input id="passive-confirm" className="input w-full" autoFocus autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
        <div className="mt-3"><ErrorNote error={save.error} /></div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary disabled:opacity-50" disabled={text !== 'CONFIRM' || save.isPending}>
            {save.isPending ? 'Saving…' : button}
          </button>
        </div>
      </form>
    </div>
  );
}

function Status({ state, canSwitch }) {
  const [asking, setAsking] = useState(null); // 'on', 'off' or null
  return (
    <section className={`rounded-xl border p-5 mb-6 ${state.on ? 'bg-sky-50 border-sky-200' : 'bg-white border-slate-200'}`}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl min-w-0 break-words">
          <h2 className="font-semibold text-slate-900">
            {state.on ? `Passive Mode is on: ClassGuard ${state.test_classes.length ? 'only blocks websites for your test classes' : 'isn’t blocking websites'}` : 'Passive Mode is off'}
          </h2>
          <p className="text-sm text-slate-600 mt-1">
            {state.on
              ? `On since ${date(state.since)}${state.enabled_by ? `, turned on by ${state.enabled_by}` : ''}. ${state.ends_at ? `It ends by itself at ${time(state.ends_at)}, and then blocking starts.` : 'It stays on, through restarts and updates, until a super admin turns it off.'}`
              : 'ClassGuard is blocking websites as your policies say.'}
          </p>
        </div>
        {canSwitch
          ? (state.on
            ? <div className="flex flex-wrap gap-2">
                <button className="btn-secondary" onClick={() => setAsking('on')}>Change end time</button>
                <button className="btn-secondary" onClick={() => setAsking('off')}>Turn off</button>
              </div>
            : <button className="btn-primary" onClick={() => setAsking('on')}>Turn on Passive Mode</button>)
          : <p className="text-sm text-slate-500">Only super admins can change this.</p>}
      </div>
      <details className="mt-3 text-sm text-slate-700">
        <summary className="cursor-pointer font-medium text-primary-700">What changes while it’s on</summary>
        <div className="grid md:grid-cols-2 gap-x-8 gap-y-3 mt-3">
          <div>
            <h3 className="font-medium text-slate-900">Off</h3>
            <ul className="list-disc pl-5 mt-1 space-y-0.5">
              <li>Blocking of websites, in Chrome, on the network and on Macs</li>
              <li>Safe search, YouTube limits and the switches for AI in Google Search</li>
              <li>The limit to school Google accounts</li>
              <li>Blurred pictures, and automatic blocking of unknown websites</li>
              <li>Closing browsers other than Chrome on Macs</li>
            </ul>
          </div>
          <div>
            <h3 className="font-medium text-slate-900">Still works</h3>
            <ul className="list-disc pl-5 mt-1 space-y-0.5">
              <li>History, screenshots, safety alerts, AI chats and Site Review</li>
              <li>Anything a person starts: lessons, Penalty Box, lockdown tests, screen locks and app blocks</li>
              <li>The setup screen on Macs, if you turned it on</li>
              <li>DHCP, VPN, RADIUS and your own DNS records</li>
            </ul>
          </div>
        </div>
      </details>
      {asking && <Confirm turnOn={asking === 'on'} state={state} onClose={() => setAsking(null)} />}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Test classes: real blocking for a few while everyone else stays passive
// ---------------------------------------------------------------------------
const students = v => `${n(v)} student${v === 1 ? '' : 's'}`;

function TestClasses({ state, canEdit }) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState('');
  const { data: found = [], error } = useQuery({
    queryKey: ['passive-classes', search], queryFn: () => api.get(`/passive-mode/classes?search=${encodeURIComponent(search)}`),
    enabled: adding, placeholderData: keepPreviousData,
  });
  const change = useMutation({
    mutationFn: ({ id, add }) => (add ? api.put(`/passive-mode/classes/${id}`) : api.delete(`/passive-mode/classes/${id}`)),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['passive-mode'] });
      qc.invalidateQueries({ queryKey: ['passive-classes'] });
    },
  });
  const list = state.test_classes;
  if (!canEdit && !list.length) return null;

  return (
    <section className="card p-5 mb-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-2xl min-w-0 break-words">
          <h2 className="font-semibold text-slate-900">Test classes</h2>
          <p className="text-sm text-slate-600 mt-1">
            Students in these classes get real blocking while everyone else stays passive. It applies to the student all day, not only during that class.
            {!state.on && ' It has no effect while Passive Mode is off, because everyone gets blocking then.'}
          </p>
        </div>
        {canEdit && <button className="btn-secondary" aria-expanded={adding} onClick={() => setAdding(v => !v)}>{adding ? 'Done' : 'Add a class'}</button>}
      </div>
      {list.length > 0 && (
        <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
          {list.map(c => (
            <li key={c.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3 text-sm">
              <span><span className="font-medium text-slate-900">{c.name}</span> <span className="text-slate-600">{[c.teacher, students(c.students)].filter(Boolean).join(', ')}</span></span>
              {canEdit && <button className="btn-secondary btn-sm" aria-label={`Remove ${c.name}`} disabled={change.isPending} onClick={() => change.mutate({ id: c.id, add: false })}>Remove</button>}
            </li>
          ))}
        </ul>
      )}
      {adding && (
        <div className="mt-4 border-t border-slate-200 pt-4">
          <label className="block"><span className="label">Find a class or teacher</span>
            <input type="search" className="input w-full max-w-sm" autoFocus value={search} onChange={e => setSearch(e.target.value)} />
          </label>
          <ul className="mt-2 divide-y divide-slate-100">
            {found.map(c => (
              <li key={c.id} className="py-2 flex flex-wrap items-center justify-between gap-3 text-sm">
                <span><span className="font-medium text-slate-900">{c.name}</span> <span className="text-slate-600">{[c.teacher, students(c.students)].filter(Boolean).join(', ')}</span></span>
                <button className="btn-primary btn-sm" aria-label={`Add ${c.name}`} disabled={change.isPending} onClick={() => change.mutate({ id: c.id, add: true })}>Add</button>
              </li>
            ))}
          </ul>
          {found.length === 0 && !error && <p className="text-sm text-slate-600 mt-2">No other classes found.</p>}
        </div>
      )}
      <div className="mt-3"><ErrorNote error={error || change.error} /></div>
      <details className="mt-3 text-sm text-slate-700">
        <summary className="cursor-pointer font-medium text-primary-700">What follows the class, and what doesn’t</summary>
        <ul className="list-disc pl-5 mt-2 space-y-1 max-w-3xl">
          <li><strong className="font-medium">In Chrome:</strong> everything in the student’s policy, on any device where they’re signed in to Chrome with the ClassGuard extension, at school and at home. Changes take about two minutes.</li>
          <li><strong className="font-medium">On the network:</strong> only while the student is signed in to that Chrome, and the device uses ClassGuard’s DNS. The DNS filter recognizes the device by its network address, so a device it can’t link to a student stays passive.</li>
          <li><strong className="font-medium">On Macs:</strong> the Mac app’s website filter and the Chrome-only switch, on the Mac assigned to the student.</li>
          <li>Your other filter keeps blocking for these students too, unless you leave them out of it.</li>
        </ul>
      </details>
    </section>
  );
}

// ---------------------------------------------------------------------------
// What would have been blocked
// ---------------------------------------------------------------------------
function Results({ days, setDays, canClear }) {
  const qc = useQueryClient();
  const [source, setSource] = useState('chrome');
  const [search, setSearch] = useState('');
  const [policy, setPolicy] = useState('');
  const [stopped, setStopped] = useState(false);
  const [page, setPage] = useState(1);
  const [clearing, setClearing] = useState(false);
  const change = (set) => (value) => { set(value); setPage(1); };
  const pages = source === 'chrome';

  const params = new URLSearchParams({ source, days, search, policy, page, stopped: pages && stopped });
  const { data, error } = useQuery({
    queryKey: ['passive-results', String(params)], queryFn: () => api.get(`/passive-mode/results?${params}`),
    placeholderData: keepPreviousData, refetchInterval: 60_000,
  });
  const download = useMutation({ mutationFn: () => downloadFile(`/passive-mode/results.csv?source=${source}&days=${days}&policy=${policy}`, `classguard-would-block-${source}.csv`) });
  const clear = useMutation({
    mutationFn: () => api.delete('/passive-mode/results'),
    onSuccess: () => { setClearing(false); qc.invalidateQueries({ queryKey: ['passive-results'] }); },
  });
  // The chosen one stays listed when a shorter period has no results for it.
  const found = data?.policies || [];
  const options = policy && !found.some(p => p.id === policy) ? [...found, { id: policy, name: 'No results in this period' }] : found;
  const last = data ? Math.max(1, Math.ceil(data.total.sites / data.pageSize)) : 1;

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="block"><span className="label">What to show</span>
          <select className="input w-auto" value={source} onChange={e => { setPolicy(''); change(setSource)(e.target.value); }}>
            {SOURCES.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Period</span>
          <select className="input w-auto" value={days} onChange={e => change(setDays)(Number(e.target.value))}>
            {PERIODS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Blocked by</span>
          <select className="input w-auto max-w-xs" value={policy} onChange={e => change(setPolicy)(e.target.value)}>
            <option value="">Any policy</option>
            {options.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
        <label className="block"><span className="label">Find a site</span>
          <input type="search" className="input w-56" value={search} onChange={e => change(setSearch)(e.target.value)} />
        </label>
        <div className="ml-auto flex gap-2">
          <button className="btn-secondary" disabled={!data?.total.sites || download.isPending} onClick={() => download.mutate()}>Download CSV</button>
          {canClear && (clearing
            ? <>
                <button className="btn-danger" disabled={clear.isPending} onClick={() => clear.mutate()}>Delete all results</button>
                <button className="btn-secondary" onClick={() => setClearing(false)}>Cancel</button>
              </>
            : <button className="btn-secondary" onClick={() => setClearing(true)}>Clear…</button>)}
        </div>
      </div>
      <p className="text-sm text-slate-600 max-w-3xl">{SOURCES.find(s => s.key === source).help} No student names are kept.</p>
      {pages && (
        <label className="flex items-center gap-2 text-sm text-slate-700">
          <input type="checkbox" checked={stopped} onChange={e => change(setStopped)(e.target.checked)} />
          Only sites that never opened. Usually the other filter blocked these as well.
        </label>
      )}
      <ErrorNote error={error || download.error || clear.error} />

      {data && (data.total.sites === 0 ? (
        <p className="card p-8 text-center text-slate-600">Nothing would have been blocked in this period.</p>
      ) : (
        <>
          <p className="text-sm font-medium text-slate-800">
            {sites(data.total.sites)}, {n(data.total.tried)} {pages ? `tries, ${n(data.total.opened)} opened` : source === 'mac' ? 'connections' : 'lookups'}
          </p>
          {data.policies.some(p => p.id === 'unknown') && (
            <p className="text-sm text-slate-600 max-w-3xl">Results from before this was added don’t say which policy. They show as “Not recorded”, unless the same site has newer results too.</p>
          )}
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-slate-600 border-b border-slate-200">
                <th className="px-4 py-2.5 font-medium">Site</th>
                <th className="px-4 py-2.5 font-medium">Why</th>
                <th className="px-4 py-2.5 font-medium">Blocked by</th>
                {pages && <th className="px-4 py-2.5 font-medium">Where it would be blocked</th>}
                <th className="px-4 py-2.5 font-medium text-right">{pages ? 'Tried' : 'Times'}</th>
                {pages && <th className="px-4 py-2.5 font-medium text-right">Opened</th>}
                <th className="px-4 py-2.5 font-medium">Last</th>
              </tr></thead>
              <tbody>
                {data.results.map(r => (
                  <tr key={r.host} className="border-b border-slate-100 last:border-0">
                    <td className="px-4 py-2.5"><SiteLink host={r.host} /></td>
                    <td className="px-4 py-2.5">{r.reasons.join(', ')}</td>
                    <td className="px-4 py-2.5"><BlockedBy policies={r.policies} /></td>
                    {pages && <td className="px-4 py-2.5"><Where anywhere={r.anywhere} /></td>}
                    <td className="px-4 py-2.5 text-right tabular-nums">{n(r.tried)}</td>
                    {pages && <td className="px-4 py-2.5 text-right tabular-nums">{n(r.opened)}</td>}
                    <td className="px-4 py-2.5 whitespace-nowrap text-slate-600">{date(r.last_seen_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {last > 1 && (
            <div className="flex items-center gap-3 text-sm">
              <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Previous</button>
              <span>Page {page} of {last}</span>
              <button className="btn-secondary btn-sm" disabled={page >= last} onClick={() => setPage(p => p + 1)}>Next</button>
            </div>
          )}
        </>
      ))}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Compare with another filter's export
// ---------------------------------------------------------------------------
const GROUPS = [
  { key: 'only_theirs', label: 'Only the other filter', help: 'It blocked these, and ClassGuard would let them open. Some may be fine: other filters often block only part of a site, such as the AI features of a search engine.' },
  { key: 'only_ours', label: 'Only ClassGuard', help: 'Students opened these in the chosen period, and ClassGuard would have blocked them. Check these for sites you want to allow.' },
  { key: 'both', label: 'Both', help: 'Both filters block these.' },
];
const SHOWN = 200;

function Compare({ days, setDays, policies, on }) {
  const input = useRef(null);
  const [file, setFile] = useState(null);
  const [picked, setPicked] = useState({});
  const [policyId, setPolicyId] = useState('');
  const [group, setGroup] = useState('only_theirs');
  const [problem, setProblem] = useState(null);
  const [all, setAll] = useState(false);
  const guess = useMemo(() => (file ? detectColumns(file.table, findHeaderRow(file.table)) : null), [file]);
  const site = picked.site ?? guess?.site ?? -1;
  const count = picked.count ?? guess?.count ?? -1;
  const policy = policyId || policies[0]?.id || '';

  const compare = useMutation({
    mutationFn: () => api.post('/passive-mode/compare', {
      policy_id: policy, days,
      sites: guess.rows.map(r => ({ site: r[site] || '', count: count < 0 ? 0 : toCount(r[count]) })).filter(s => s.site),
    }),
    onSuccess: () => setAll(false),
  });
  // A result only fits the choices it was made with.
  const pick = (set) => (value) => { set(value); compare.reset(); };

  async function open(f) {
    compare.reset(); setProblem(null); setPicked({});
    try {
      const table = parseTable(decodeFile(await f.arrayBuffer()));
      if (/\.xlsx?$/i.test(f.name) || !table.length) throw new Error('Save the list as a CSV file first, then choose it here.');
      setFile({ name: f.name, table });
    } catch (err) { setFile(null); setProblem(err); }
  }

  const rows = compare.data?.[group] || [];
  const shown = all ? rows : rows.slice(0, SHOWN);
  const column = (label, value, key, none) => (
    <label className="block"><span className="label">{label}</span>
      <select className="input w-auto max-w-xs" value={value} onChange={e => pick(v => setPicked(p => ({ ...p, [key]: v })))(Number(e.target.value))}>
        <option value={-1}>{none}</option>
        {guess.headers.map((h, i) => <option key={i} value={i}>{h}</option>)}
      </select>
    </label>
  );

  return (
    <section className="space-y-4">
      <p className="text-sm text-slate-600 max-w-3xl">
        Export the blocked websites from your other filter as a CSV file. For GoGuardian, that’s the top blocked websites report.
        ClassGuard checks each site against your rules as they are now. The file isn’t saved.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <button className={file ? 'btn-secondary' : 'btn-primary'} onClick={() => input.current.click()}>{file ? 'Choose another file' : 'Choose a CSV file'}</button>
        <input ref={input} type="file" accept=".csv,.tsv,.txt" className="hidden" aria-label="CSV file"
          onChange={e => { if (e.target.files[0]) open(e.target.files[0]); e.target.value = ''; }} />
        {file && <span className="text-sm text-slate-700">{file.name}, {n(guess.rows.length)} rows</span>}
      </div>
      <ErrorNote error={problem} />

      {file && (
        <div className="card p-4 flex flex-wrap items-end gap-3">
          {column('Column with the websites', site, 'site', 'Choose a column')}
          {column('Column with the block count', count, 'count', 'None')}
          <label className="block"><span className="label">Students with this policy</span>
            <select className="input w-auto max-w-xs" value={policy} onChange={e => pick(setPolicyId)(e.target.value)}>
              {policies.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label className="block"><span className="label">ClassGuard results from</span>
            <select className="input w-auto" value={days} onChange={e => pick(setDays)(Number(e.target.value))}>
              {PERIODS.map(([d, label]) => <option key={d} value={d}>{label}</option>)}
            </select>
          </label>
          <button className="btn-primary disabled:opacity-50" disabled={site < 0 || !policy || compare.isPending} onClick={() => compare.mutate()}>
            {compare.isPending ? 'Comparing…' : 'Compare'}
          </button>
          {!policies.length && <p className="text-sm text-slate-600 w-full">Add a policy for students first, under <Link className="text-primary-700 underline" to="/admin/policies">Policies</Link>.</p>}
        </div>
      )}
      <ErrorNote error={compare.error} />

      {compare.data && (
        <>
          <div role="tablist" aria-label="Comparison" className="flex flex-wrap gap-2">
            {GROUPS.map(g => (
              <button key={g.key} role="tab" aria-selected={group === g.key} onClick={() => { setGroup(g.key); setAll(false); }}
                className={`px-4 py-2 rounded-lg border text-sm font-medium ${group === g.key ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'}`}>
                {g.label} ({n(compare.data[g.key].length)})
              </button>
            ))}
          </div>
          <p className="text-sm text-slate-600 max-w-3xl">
            {GROUPS.find(g => g.key === group).help}
            {group === 'only_theirs' && <> To block them here too, use <Link className="text-primary-700 underline" to="/admin/import-websites">Import Website List</Link> with the same file.</>}
            {group === 'only_ours' && !on && ' This list only grows while Passive Mode is on.'}
          </p>
          {compare.data.invalid > 0 && <p className="text-sm text-slate-600">{n(compare.data.invalid)} row{compare.data.invalid === 1 ? ' wasn’t a website and was' : 's weren’t websites and were'} left out.</p>}
          {rows.length === 0 ? <p className="card p-8 text-center text-slate-600">No sites in this group.</p> : (
            <div className="card overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr className="text-left text-slate-600 border-b border-slate-200">
                  <th className="px-4 py-2.5 font-medium">Site</th>
                  <th className="px-4 py-2.5 font-medium">{group === 'only_theirs' ? 'ClassGuard category' : 'Why ClassGuard blocks it'}</th>
                  {group !== 'only_theirs' && <th className="px-4 py-2.5 font-medium">Blocked by</th>}
                  {group !== 'only_theirs' && <th className="px-4 py-2.5 font-medium">Where</th>}
                  <th className="px-4 py-2.5 font-medium text-right">{group === 'only_ours' ? 'Opened' : 'Block count'}</th>
                </tr></thead>
                <tbody>
                  {shown.map(r => (
                    <tr key={r.site} className="border-b border-slate-100 last:border-0">
                      <td className="px-4 py-2.5"><SiteLink host={r.site} /></td>
                      <td className="px-4 py-2.5">{group === 'only_theirs' ? r.category || 'None' : r.reason}</td>
                      {group !== 'only_theirs' && <td className="px-4 py-2.5"><BlockedBy policies={r.policies} /></td>}
                      {group !== 'only_theirs' && <td className="px-4 py-2.5"><Where anywhere={r.scope === 'anywhere'} /></td>}
                      <td className="px-4 py-2.5 text-right tabular-nums">{n(r.count)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {rows.length > shown.length && <button className="btn-secondary" onClick={() => setAll(true)}>Show all {n(rows.length)}</button>}
        </>
      )}
    </section>
  );
}

const TABS = [['results', 'What would be blocked'], ['compare', 'Compare with another filter']];

export default function PassiveModePage() {
  const { user, can } = useAuth();
  const [tab, setTab] = useState('results');
  const [days, setDays] = useState(30);
  const { data: state, error } = useQuery({ queryKey: ['passive-mode'], queryFn: () => api.get('/passive-mode'), refetchInterval: 30_000 });

  return (
    <div className="p-6 max-w-6xl">
      <h1 className="text-2xl font-bold text-slate-900">Passive Mode</h1>
      <p className="text-sm text-slate-600 mt-1 mb-6 max-w-3xl">
        ClassGuard records what it would have blocked, without blocking it. Use it beside another filter for as long as you like, or for a short time to find out whether ClassGuard is what’s stopping something from working.
      </p>
      <ErrorNote error={error} />
      {state && (
        <>
          <Status state={state} canSwitch={user?.role === 'superadmin'} />
          <TestClasses state={state} canEdit={can('passive_classes.edit')} />
          <div role="tablist" aria-label="Passive Mode" className="flex gap-6 border-b border-slate-200 mb-5">
            {TABS.map(([key, label]) => (
              <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
                className={`pb-2.5 -mb-px border-b-2 text-sm font-medium ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>
                {label}
              </button>
            ))}
          </div>
          {tab === 'results'
            ? <Results days={days} setDays={setDays} canClear={can('passive_results.delete')} />
            : <Compare days={days} setDays={setDays} policies={state.policies} on={state.on} />}
        </>
      )}
    </div>
  );
}
