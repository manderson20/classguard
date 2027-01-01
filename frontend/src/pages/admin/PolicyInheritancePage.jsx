import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

const count = (v, word) => `${v.toLocaleString()} ${word}${v === 1 ? '' : 's'}`;
const PLACE = { on_campus: 'At School', off_campus: 'Away From School' };
const levelLabel = ({ kind, target }) => ({ district: 'District', ou: target, group: `Group ${target}`, student: 'This Student' }[kind]);

const ErrorNote = ({ error }) => (error
  ? <p role="alert" className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-2.5 text-sm">{error.message}</p> : null);

function Confirm({ turnOn, lists, onClose }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const save = useMutation({
    mutationFn: () => api.put('/policies/inheritance', { on: turnOn }),
    onSuccess: () => { qc.invalidateQueries(); onClose(); },
  });
  const verb = turnOn ? 'Turn On' : 'Turn Off';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onKeyDown={e => e.key === 'Escape' && onClose()}>
      <form role="dialog" aria-modal="true" aria-labelledby="inherit-title" className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6"
        onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        <h2 id="inherit-title" className="text-lg font-bold text-slate-900">{verb} Policy Inheritance</h2>
        <p className="text-sm text-slate-600 mt-2 mb-4">
          {turnOn
            ? 'The changes in the preview reach every student within about a minute.'
            : 'Each student goes back to only their closest policy, and every active blocklist applies to everyone again.'}
        </p>
        {turnOn && lists.length > 0 && <p className="text-sm text-slate-600 mb-4">Also adds these blocklists to the District policy: {lists.join(', ')}.</p>}
        <label htmlFor="inherit-confirm" className="label">Type CONFIRM to continue</label>
        <input id="inherit-confirm" className="input w-full" autoFocus autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
        <div className="mt-3"><ErrorNote error={save.error} /></div>
        <div className="flex justify-end gap-2 mt-4">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary disabled:opacity-50" disabled={text !== 'CONFIRM' || save.isPending}>{save.isPending ? 'Saving…' : verb}</button>
        </div>
      </form>
    </div>
  );
}

// items: [{ text, from }]
function Changes({ title, tone = 'text-slate-900', items, total = items.length }) {
  if (!items.length) return null;
  return (
    <div>
      <h3 className={`text-sm font-semibold ${tone}`}>{title} ({total.toLocaleString()})</h3>
      <ul className="mt-1 text-sm text-slate-700 space-y-0.5 max-h-60 overflow-y-auto">
        {items.map((item, i) => (
          <li key={i} className="flex justify-between gap-4">
            <span className="break-all">{item.text}</span>
            {item.from && <span className="text-slate-600 text-right flex-shrink-0 max-w-[45%]">{item.from}</span>}
          </li>
        ))}
        {total > items.length && <li className="text-slate-600">And {(total - items.length).toLocaleString()} more</li>}
      </ul>
    </div>
  );
}
const hosts = list => list.map(s => ({ text: s.host, from: s.from }));
const names = list => list.map(s => ({ text: s.name, from: s.from }));
const RULE = { allow: 'Allowed', deny: 'Blocked' };

function Visited({ group }) {
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['policy-inheritance', 'visited', group], queryFn: () => api.get(`/policies/inheritance/${group}/visited`), enabled: false, retry: false,
  });
  if (!data) {
    return (
      <div className="space-y-2">
        <button className="btn-secondary btn-sm" disabled={isFetching} onClick={() => refetch()}>
          {isFetching ? 'Checking…' : 'Check Websites They Visited'}
        </button>
        <ErrorNote error={error} />
      </div>
    );
  }
  const row = s => ({ text: `${s.host} (${count(s.students, 'student')})`, from: s.from });
  return (
    <div className="space-y-4">
      <p className="text-sm text-slate-600">
        {count(data.checked, 'website')} from the last 30 days checked.{!data.blocked.length && !data.opened.length && ' None of them would change.'}
      </p>
      <Changes title="Visited, Would Be Blocked" tone="text-red-700" items={data.blocked.map(row)} />
      <Changes title="Visited, Would Open" tone="text-green-700" items={data.opened.map(row)} />
    </div>
  );
}

function Group({ group, linked }) {
  const [open, setOpen] = useState(false);
  const { changes: c } = group;
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-slate-900">{group.policy || 'No Policy'}</h2>
          <p className="text-sm text-slate-600">
            {count(group.students, 'student')}{group.places.length === 1 && `, ${PLACE[group.places[0]]}`}
          </p>
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-sm">
            {group.levels.map((l, i) => (
              <li key={i} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true" className="text-slate-400">›</span>}
                <span>
                  <span className="text-slate-600">{levelLabel(l)}: </span>
                  {linked ? <Link to={`/admin/policies/${l.id}`} className="text-primary-600 hover:underline">{l.name}</Link> : l.name}
                </span>
              </li>
            ))}
          </ol>
        </div>
        <span className="flex items-center gap-2">
          <span className={group.same ? 'badge-slate' : 'badge-yellow'}>{group.same ? 'No Changes' : 'Changes'}</span>
          <button className="btn-secondary btn-sm" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide Details' : 'Show Details'}</button>
        </span>
      </div>
      {open && (
        <div className="mt-4 pt-4 border-t border-slate-200 space-y-4">
          <div className="grid md:grid-cols-2 gap-x-8 gap-y-4">
            <Changes title="Websites Newly Blocked" tone="text-red-700" items={hosts(c.sites_blocked.list)} total={c.sites_blocked.total} />
            <Changes title="Websites That Open" tone="text-green-700" items={hosts(c.sites_opened.list)} total={c.sites_opened.total} />
            <Changes title="Categories Newly Blocked" tone="text-red-700" items={names(c.categories_blocked)} />
            <Changes title="Categories That Open" tone="text-green-700" items={names(c.categories_opened)} />
            <Changes title="Allowed Below, Blocked by the District Policy" tone="text-red-700" items={hosts(c.overruled.list)} total={c.overruled.total} />
            <Changes title="Allowed, Still Blocked by the DNS Network Policy" items={hosts(c.network_blocks.list)} total={c.network_blocks.total} />
            <Changes title="Page Address Rules" total={c.pages.total}
              items={c.pages.list.map(p => ({ text: `${p.pattern}: ${RULE[p.before] || 'No rule'} → ${RULE[p.after] || 'No rule'}`, from: p.from }))} />
            <Changes title="Settings" items={c.settings.map(s => ({ text: `${s.label}: ${s.before} → ${s.after}`, from: s.from }))} />
            <Changes title="Blocklists No Longer Used" tone="text-green-700" items={c.lists_off.map(text => ({ text }))} />
          </div>
          <Visited group={group.id} />
        </div>
      )}
    </section>
  );
}

function StudentPicker({ student, onChoose }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const { data } = useQuery({
    queryKey: ['student-picker', search], enabled: search.length > 1,
    queryFn: () => api.get(`/users?role=student&limit=8&search=${encodeURIComponent(search)}`),
  });
  if (student) {
    return (
      <p className="text-sm text-slate-700">Showing {student.full_name || student.email}.{' '}
        <button className="text-primary-600 hover:underline" onClick={() => onChoose(null)}>Show Everyone</button>
      </p>
    );
  }
  const found = search.length > 1 ? data?.users || [] : [];
  return (
    <div className="max-w-sm">
      <label htmlFor="inherit-student" className="label">Show One Student</label>
      <input id="inherit-student" className="input w-full" placeholder="Name or email" autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
      {found.length > 0 && (
        <ul className="card mt-1 divide-y divide-slate-100">
          {found.map(u => (
            <li key={u.id}>
              <button className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => { onChoose(u); setText(''); }}>{u.full_name || u.email}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PolicyInheritancePage() {
  const { can } = useAuth();
  const [student, setStudent] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ['policy-inheritance', student?.id || null],
    queryFn: () => api.get(`/policies/inheritance${student ? `?student=${student.id}` : ''}`),
  });
  const changed = data?.groups.filter(g => !g.same) || [];
  return (
    <div className="p-6 max-w-5xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-slate-900">Policy Inheritance</h1>
        {data && (
          <div className="flex items-center gap-3">
            <span className={data.on ? 'badge-green' : 'badge-slate'}>{data.on ? 'On' : 'Off'}</span>
            {can('policy_inheritance.edit') && (
              <button className={data.on ? 'btn-secondary' : 'btn-primary'} disabled={!data.on && !data.district} onClick={() => setConfirm(true)}>
                {data.on ? 'Turn Off' : 'Turn On'}
              </button>
            )}
          </div>
        )}
      </div>
      <p className="text-sm text-slate-600">
        Each policy inherits from the levels above it: the District policy, then each Google OU, groups and the student. The closest level wins, except that District blocks are final.
      </p>
      <ErrorNote error={error} />
      {isLoading && <p className="text-sm text-slate-600">Comparing policies…</p>}
      {data && !data.district && (
        <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-2.5 text-sm">
          Choose a District policy first: open a policy and turn on “District default policy” under Settings.
        </p>
      )}
      {data && can('users.view') && <StudentPicker student={student} onChoose={setStudent} />}
      {data && (
        <h2 className="text-lg font-semibold text-slate-900">
          {data.on ? 'Compared With Inheritance Off' : 'Preview'}{data.groups.length > 0 && `: ${changed.length ? `${changed.length} of ${count(data.groups.length, 'group')} ${data.on ? 'differ' : 'would change'}` : data.on ? 'no difference' : 'nothing would change'}`}
        </h2>
      )}
      {data?.groups.map(g => <Group key={g.id} group={g} linked={can('policies.view')} />)}
      {data && !data.groups.length && <p className="card p-10 text-center text-sm text-slate-600">No students yet.</p>}
      {confirm && <Confirm turnOn={!data.on} lists={data.lists} onClose={() => setConfirm(false)} />}
    </div>
  );
}
