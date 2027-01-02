import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import InstructionsLink from '../../components/InstructionsLink';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import { LEVELS } from '../../lib/concernLevels';

const KEY = ['concern-detection'];
const when = at => new Date(at).toLocaleString();

function NoticeWindow({ notice, turnOn, save, onClose }) {
  const [read, setRead] = useState(false);
  return (
    <Modal title={notice.title} onClose={onClose} wide footer={(
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary disabled:opacity-50" disabled={!read || save.isPending}
          onClick={() => save.mutate({ accept_version: notice.version, ...(turnOn ? { on: true } : {}) }, { onSuccess: onClose })}>
          {turnOn ? 'Accept and Turn On' : 'Accept'}
        </button>
      </div>
    )}>
      <div className="space-y-3 text-sm text-slate-800">
        {notice.paragraphs.map(p => <p key={p}>{p}</p>)}
      </div>
      <p className="mt-4 text-sm text-slate-600">Ask your district&rsquo;s attorney to read this before you accept it.</p>
      <label className="mt-4 flex items-start gap-2 text-sm font-medium text-slate-900">
        <input type="checkbox" className="mt-0.5" checked={read} onChange={e => setRead(e.target.checked)} />
        <span>{notice.confirm}</span>
      </label>
      <p className="mt-3 text-xs text-slate-500">ClassHawk keeps your name, the time and these words.</p>
      {save.isError && <p role="alert" className="mt-3 text-sm text-red-600">{save.error.message}</p>}
    </Modal>
  );
}

function Ready({ ready }) {
  const gaps = [
    !ready.mail && <>No mail server is set up, so no emails go out. Add one under <b>Settings &gt; Communications</b>.</>,
    !ready.district && ready.schools_with_people < ready.schools && <>Some schools have nobody who gets alerts, and the District List is empty. Add people under <Link className="underline" to="/admin/safety-alerts?tab=alerting">Alerting</Link>.</>,
    !ready.district && !ready.schools && <>Nobody gets alerts yet. Add people under <Link className="underline" to="/admin/safety-alerts?tab=alerting">Alerting</Link>.</>,
  ].filter(Boolean);
  if (!gaps.length) return null;
  return (
    <ul className="mb-5 px-4 py-3 rounded-lg text-sm bg-amber-50 text-amber-900 border border-amber-200 space-y-1">
      {gaps.map((g, i) => <li key={i}>{g}</li>)}
    </ul>
  );
}

function Message({ data, mayEdit, save }) {
  const [text, setText] = useState(data.message);
  const changed = text.trim() !== data.message;
  return (
    <div className="card p-4 sm:p-6 mb-5">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold text-slate-900">Message to the Student</h2>
          <p className="text-sm mt-1">{data.message_on ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}</p>
        </div>
        {mayEdit && (
          <button type="button" className={`${data.message_on ? 'btn-secondary' : 'btn-primary'} btn-sm shrink-0 whitespace-nowrap`} disabled={save.isPending}
            onClick={() => save.mutate({ message_on: !data.message_on })}>{data.message_on ? 'Turn Off' : 'Turn On'}</button>
        )}
      </div>
      <p className="text-sm text-slate-600 my-3">
        Shown in a corner of the page after an Urgent or Needs Review match, at most once a day. Ask your counselors to approve the words, and whether it
        should appear at all. People beside the student can read it too.
      </p>
      <textarea className="input min-h-28" aria-label="Message to the student" maxLength={data.message_max} value={text} readOnly={!mayEdit} onChange={e => setText(e.target.value)} />
      {mayEdit && (changed || data.message !== data.default_message) && (
        <div className="flex flex-wrap gap-2 mt-3">
          {changed && <button type="button" className="btn-primary" disabled={!text.trim() || save.isPending} onClick={() => save.mutate({ message: text })}>Save</button>}
          {text !== data.default_message && <button type="button" className="btn-secondary" onClick={() => setText(data.default_message)}>Use the Standard Message</button>}
        </div>
      )}
    </div>
  );
}

function Rules({ rules, mayEdit, save }) {
  const turn = async (rule) => {
    if (rule.on && !await ask({
      title: `Turn off “${rule.label}”?`, action: 'Turn Off',
      text: rule.level === 'urgent' ? 'Nobody will be told when a student types or searches for this.' : 'ClassHawk will no longer look for this.',
    })) return;
    save.mutate({ rule: { id: rule.id, on: !rule.on } });
  };
  return (
    <>
      <h2 className="font-semibold text-slate-900">What It Looks For</h2>
      <p className="text-sm text-slate-600 mt-1 mb-3">
        The numbers are from the last 90 days. Not a Concern is the share of finished alerts that staff marked that way.
      </p>
      <div className="table-card table-stack mb-5">
        <table>
          <thead><tr><th>Match</th><th>Level</th><th>Alerts</th><th>Not a Concern</th><th>Status</th><th /></tr></thead>
          <tbody>
            {rules.map(r => (
              <tr key={r.id}>
                <td className="font-semibold text-slate-900">{r.label}</td>
                <td data-label="Level"><Status kind={LEVELS[r.level][0]}>{LEVELS[r.level][1]}</Status></td>
                <td data-label="Alerts">{r.alerts}</td>
                <td data-label="Not a Concern">{r.decided ? `${Math.round((r.wrong / r.decided) * 100)}% (${r.wrong} of ${r.decided})` : 'None finished'}</td>
                <td data-label="Status">{r.on ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}</td>
                <td className="text-right">{mayEdit && <RowMenu label={r.label} items={[{ label: r.on ? 'Turn Off' : 'Turn On', danger: r.on, onClick: () => turn(r) }]} />}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const describe = c => [
  c.accepted && 'Accepted the notice',
  c.on !== undefined && `Turned detection ${c.on ? 'on' : 'off'}`,
  c.message_on !== undefined && `Turned the message to students ${c.message_on ? 'on' : 'off'}`,
  c.message && 'Changed the message to students',
  c.rule && `Turned “${c.rule.label}” ${c.rule.on ? 'on' : 'off'}`,
].filter(Boolean).join('. ');

export default function ConcernDetection() {
  const qc = useQueryClient();
  const mayEdit = useAuth().can('concern_detection.edit');
  const [reading, setReading] = useState(false);
  const { data, error } = useQuery({ queryKey: KEY, queryFn: () => api.get('/concern-detection') });
  const save = useMutation({
    mutationFn: body => api.put('/concern-detection', body),
    onSuccess: saved => qc.setQueryData(KEY, saved),
  });
  if (error) return <p role="alert" className="text-sm text-red-600">{error.message}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  const { accepted } = data.notice;

  const toggle = async () => {
    if (!data.on) { if (accepted?.current) save.mutate({ on: true }); else setReading(true); return; }
    if (await ask({ title: 'Turn off Self-Harm Detection?', action: 'Turn Off', text: 'Typing and searches are no longer checked. Flagged keywords on pages still are, and alerts that are open stay open.' })) save.mutate({ on: false });
  };

  return (
    <>
      <Ready ready={data.ready} />
      {data.on && !accepted?.current && (
        <div className="mb-5 px-4 py-3 rounded-lg text-sm bg-amber-50 text-amber-900 border border-amber-200 flex flex-wrap items-center gap-3">
          <span className="flex-1 min-w-60">The notice has new wording. Detection stays on, but someone has to read and accept it again.</span>
          {mayEdit && <button type="button" className="btn-primary btn-sm" onClick={() => setReading(true)}>Read the Notice</button>}
        </div>
      )}
      <div className="card p-4 sm:p-6 mb-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold text-slate-900">Check What Students Type and Search For</h2>
            <p className="text-sm mt-1">{data.on ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}</p>
          </div>
          {mayEdit && <button type="button" className={`${data.on ? 'btn-secondary' : 'btn-primary'} btn-sm shrink-0 whitespace-nowrap`} disabled={save.isPending} onClick={toggle}>{data.on ? 'Turn Off' : 'Turn On'}</button>}
        </div>
        <p className="text-sm text-slate-600 mt-3">
          For students, in school-managed Chrome. Urgent matches are emailed right away, and again until someone starts on them. Google Docs, pictures, iPads and
          personal devices aren&rsquo;t checked. <InstructionsLink to="self-harm-detection" />
        </p>
        {accepted && <p className="text-sm text-slate-500 mt-3">Notice accepted by {accepted.name} ({accepted.email}), {when(accepted.accepted_at)}.</p>}
      </div>
      {save.isError && !reading && <p role="alert" className="text-sm text-red-600 mb-3">{save.error.message}</p>}
      <Message key={data.message} data={data} mayEdit={mayEdit} save={save} />
      <Rules rules={data.rules} mayEdit={mayEdit} save={save} />
      {data.history.length > 0 && (
        <div className="card p-4 sm:p-6">
          <h2 className="font-semibold text-slate-900 mb-2">Recent Changes</h2>
          <ul className="text-sm text-slate-600 space-y-1">
            {data.history.map(h => <li key={h.at}><span className="text-xs text-slate-500">{when(h.at)}</span> {h.by}: {describe(h.changes)}</li>)}
          </ul>
        </div>
      )}
      {reading && <NoticeWindow notice={data.notice} turnOn={!data.on} save={save} onClose={() => setReading(false)} />}
    </>
  );
}
