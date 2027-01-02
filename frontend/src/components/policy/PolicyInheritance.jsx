import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import Modal from '../Modal';
import StudentPicker from './StudentPicker';
import { useAuth } from '../../contexts/AuthContext';

const count = (v, word) => `${v.toLocaleString()} ${word}${v === 1 ? '' : 's'}`;
const PLACE = { on_campus: 'At School', off_campus: 'Away From School' };
const levelLabel = ({ kind, target }) => ({ district: 'District', ou: target, group: `Group ${target}`, student: 'This Student', network: 'All School Networks', subnet: target }[kind]);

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
    <Modal title={`${verb} Policy Inheritance`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="inherit-form" className="btn-primary" disabled={text !== 'CONFIRM' || save.isPending}>{save.isPending ? 'Saving…' : verb}</button>
      </>
    )}>
      <form id="inherit-form" className="space-y-4" onSubmit={e => { e.preventDefault(); if (text === 'CONFIRM') save.mutate(); }}>
        <p className="text-sm text-slate-600">
          {turnOn
            ? 'The changes in the preview reach every student and network within about a minute.'
            : 'Each student and network goes back to only its closest policy, and every active blocklist applies to everyone again.'}
        </p>
        {turnOn && lists.length > 0 && <p className="text-sm text-slate-600">Also adds these blocklists to the District policy: {lists.join(', ')}.</p>}
        <label className="block"><span className="label">Type CONFIRM to Continue</span>
          <input className="input" autoFocus autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
        </label>
        <ErrorNote error={save.error} />
      </form>
    </Modal>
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

function AllChanges({ c }) {
  return (
    <div className="grid md:grid-cols-2 gap-x-8 gap-y-4">
      <Changes title="Websites Newly Blocked" tone="text-red-700" items={hosts(c.sites_blocked.list)} total={c.sites_blocked.total} />
      <Changes title="Websites That Open" tone="text-green-700" items={hosts(c.sites_opened.list)} total={c.sites_opened.total} />
      <Changes title="Categories Newly Blocked" tone="text-red-700" items={names(c.categories_blocked)} />
      <Changes title="Categories That Open" tone="text-green-700" items={names(c.categories_opened)} />
      <Changes title="Allowed Below, Blocked by the District Policy" tone="text-red-700" items={hosts(c.overruled.list)} total={c.overruled.total} />
      <Changes title="Allowed, Still Blocked by the School Network" items={hosts(c.network_blocks.list)} total={c.network_blocks.total} />
      <Changes title="Page Address Rules" total={c.pages.total}
        items={c.pages.list.map(p => ({ text: `${p.pattern}: ${RULE[p.before] || 'No rule'} → ${RULE[p.after] || 'No rule'}`, from: p.from }))} />
      <Changes title="Settings" items={c.settings.map(s => ({ text: `${s.label}: ${s.before} → ${s.after}`, from: s.from }))} />
      <Changes title="Blocklists No Longer Used" tone="text-green-700" items={c.lists_off.map(text => ({ text }))} />
    </div>
  );
}
const isEmpty = c => Object.values(c).every(v => !(v.total ?? v.length));

function Group({ group, linked }) {
  const [open, setOpen] = useState(false);
  const { changes: c, students: studentChanges } = group;
  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-semibold text-slate-900">{group.policy || 'No Policy'}</h2>
          <p className="text-sm text-slate-600">
            {group.subnet !== undefined ? group.subnet || 'All School Networks' : group.staff ? `${group.students.toLocaleString()} staff` : count(group.students, 'student')}{group.places?.length === 1 && `, ${PLACE[group.places[0]]}`}
          </p>
          <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 mt-2 text-sm">
            {group.levels.map((l, i) => (
              <li key={i} className="flex items-center gap-2">
                {i > 0 && <span aria-hidden="true" className="text-slate-400">›</span>}
                <span>
                  <span className="text-slate-600">{levelLabel(l)}: </span>
                  {linked ? <Link to={`/admin/policies/${l.id}`} className="text-primary-700 hover:underline">{l.name}</Link> : l.name}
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
          <AllChanges c={c} />
          {group.subnet && studentChanges && (
            <div className="space-y-4">
              <h3 className="font-semibold text-slate-900">Students on This Network</h3>
              {isEmpty(studentChanges) ? <p className="text-sm text-slate-600">No Changes</p> : <AllChanges c={studentChanges} />}
            </div>
          )}
          {group.id && !group.staff && <Visited group={group.id} />}
        </div>
      )}
    </section>
  );
}

export default function PolicyInheritance() {
  const { can } = useAuth();
  const [student, setStudent] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const { data, error, isLoading } = useQuery({
    queryKey: ['policy-inheritance', student?.id || null],
    queryFn: () => api.get(`/policies/inheritance${student ? `?student=${student.id}` : ''}`),
  });
  const changed = data?.groups.filter(g => !g.same) || [];
  const networks = data?.networks || [];
  const changedNetworks = networks.filter(n => !n.same);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-slate-900">Policy Inheritance</h2>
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
      <ErrorNote error={error} />
      {isLoading && <p className="text-sm text-slate-600">Comparing policies…</p>}
      {data && !data.district && (
        <p className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-2.5 text-sm">
          Choose a District policy first: open a policy and turn on “District Default Policy” under Settings.
        </p>
      )}
      {data && can('users.view') && <StudentPicker label="Show One Student" student={student} onChoose={setStudent} />}
      {data && (
        <h3 className="font-semibold text-slate-900">
          {data.on ? 'Compared With Inheritance Off' : 'Preview'}{data.groups.length > 0 && `: ${changed.length ? `${changed.length} of ${count(data.groups.length, 'group')} ${data.on ? 'differ' : 'would change'}` : data.on ? 'no difference' : 'nothing would change'}`}
        </h3>
      )}
      {data?.groups.map(g => <Group key={g.id} group={g} linked={can('policies.view')} />)}
      {networks.length > 0 && (<>
        <h3 className="font-semibold text-slate-900">Networks: {changedNetworks.length ? `${changedNetworks.length} of ${networks.length} ${data.on ? 'differ' : 'would change'}` : data.on ? 'no difference' : 'nothing would change'}</h3>
        {networks.map(n => <Group key={n.subnet || 'network'} group={{ ...n, subnet: n.subnet || '' }} linked={can('policies.view')} />)}
      </>)}
      {data && !data.groups.length && <p className="card p-10 text-center text-sm text-slate-600">No students yet.</p>}
      {confirm && <Confirm turnOn={!data.on} lists={data.lists} onClose={() => setConfirm(false)} />}
    </div>
  );
}
