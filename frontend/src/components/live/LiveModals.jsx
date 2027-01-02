import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import api from '../../lib/api';
import { classTitle, clockTime, endChoices } from '../../lib/classes';
import { useLockdownApps } from '../../lib/lockdownApps';
import { nameOf, penaltyNote } from '../../lib/live';
import Modal from '../Modal';

const Problem = ({ error }) => (error ? <p role="alert" className="text-sm text-rose-700 mt-3">{error.message}</p> : null);

function Footer({ onClose, label, busy, disabled, onClick, danger }) {
  return (
    <>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className={danger ? 'btn-danger' : 'btn-primary'} disabled={disabled || busy} onClick={onClick}>{busy ? 'One Moment…' : label}</button>
    </>
  );
}

// Asks an administrator to open a site the school blocks.
export function RequestUnblockModal({ cls, classId, student, site, triedAt, onClose, onDone }) {
  const [only, setOnly] = useState(false);
  const [reason, setReason] = useState('');
  const send = useMutation({
    mutationFn: () => api.post('/unblock-requests', { domain: site, class_id: classId, for_student_id: only ? student.id : null, reason: reason.trim() || null }),
    onSuccess: onDone,
  });
  const option = (on, pick, title, text) => (
    <label className={`rounded-xl border-2 p-3 cursor-pointer flex gap-2 ${on ? 'border-primary-600 bg-primary-50' : 'border-slate-200 hover:border-slate-300'}`}>
      <input type="radio" name="who" className="mt-0.5" checked={on} onChange={pick} />
      <span><b className="block text-slate-900">{title}</b><span className="text-xs text-slate-600">{text}</span></span>
    </label>
  );
  return (
    <Modal title="Request an Unblock" onClose={onClose} footer={<Footer onClose={onClose} label="Send Request" busy={send.isPending} onClick={() => send.mutate()} />}>
      <div className="text-sm">
        <div className="bg-slate-50 rounded-xl p-3">
          <b className="text-slate-900 break-all">{site}</b>
          <p className="text-slate-600">Blocked by the school.{triedAt && ` ${nameOf(student)} tried it at ${clockTime(triedAt)}.`}</p>
        </div>
        <fieldset className="mt-5">
          <legend className="label">Who needs it?</legend>
          <div className="grid sm:grid-cols-2 gap-3">
            {option(!only, () => setOnly(false), classTitle(cls), 'The whole class')}
            {option(only, () => setOnly(true), nameOf(student), 'Only this student')}
          </div>
        </fieldset>
        <label className="label mt-5" htmlFor="unblock-why">Why? <span className="font-normal text-slate-500">(Optional)</span></label>
        <textarea id="unblock-why" className="input" rows={2} maxLength={1000} placeholder="What the class needs it for" value={reason} onChange={e => setReason(e.target.value)} />
        <p className="text-slate-600 mt-4">An administrator decides and chooses how long it stays open. You will see the answer here, and the site is added to this class.</p>
        <Problem error={send.error} />
      </div>
    </Modal>
  );
}

// Asks for students to be put in the Penalty Box. Those already in it, or
// already asked for, are left out.
export function RequestPenaltyModal({ students, classId, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const asking = students.filter(s => !penaltyNote(s));
  const left = students.length - asking.length;
  const send = useMutation({
    mutationFn: () => api.post('/penalty-box/requests', { student_ids: asking.map(s => s.id), class_id: classId, reason: reason.trim() }),
    onSuccess: onDone,
  });
  return (
    <Modal title="Request Penalty Box" onClose={onClose} footer={<Footer onClose={onClose} label="Send Request" busy={send.isPending || !reason.trim() || !asking.length} onClick={() => send.mutate()} />}>
      <div className="text-sm">
        <div className="bg-slate-50 rounded-xl p-3">
          <b className="text-slate-900">{asking.map(nameOf).join(', ')}</b>
          {left > 0 && <p className="text-slate-600">{left === 1 ? '1 other is' : `${left} others are`} already in the Penalty Box or waiting for an answer.</p>}
        </div>
        <label className="label mt-5" htmlFor="penalty-why">Reason</label>
        <textarea id="penalty-why" className="input" rows={2} maxLength={1000} autoFocus placeholder="What happened" value={reason} onChange={e => setReason(e.target.value)} />
        <p className="text-slate-600 mt-4">An administrator decides. You will see the answer here.</p>
        <Problem error={send.error} />
      </div>
    </Modal>
  );
}

export function ChangeTimeModal({ cls, classId, lesson, onClose, onDone }) {
  const choices = endChoices(cls);
  const [ends, setEnds] = useState(choices[0].value);
  const save = useMutation({ mutationFn: () => api.patch(`/classes/${classId}/lessons/${lesson.id}`, { ends }), onSuccess: onDone });
  return (
    <Modal title="Change When Class Ends" onClose={onClose} footer={<Footer onClose={onClose} label="Change Time" busy={save.isPending} onClick={() => save.mutate()} />}>
      <label className="label" htmlFor="new-end">End This Class</label>
      <select id="new-end" className="input" value={ends} onChange={e => setEnds(e.target.value)}>{choices.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}</select>
      <Problem error={save.error} />
    </Modal>
  );
}

export function OpenTabModal({ who, run, onClose }) {
  const [url, setUrl] = useState('');
  const address = url.trim();
  const go = () => run.mutate(/^https?:\/\//i.test(address) ? address : `https://${address}`, { onSuccess: onClose });
  return (
    <Modal title={`Open a Tab for ${who}`} onClose={onClose} footer={<Footer onClose={onClose} label="Open Tab" disabled={!address} busy={run.isPending} onClick={go} />}>
      <label className="label" htmlFor="open-url">Website</label>
      <input id="open-url" className="input" autoFocus placeholder="example.org/page" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => e.key === 'Enter' && address && go()} />
      <p className="text-sm text-slate-600 mt-2">Sites that are blocked for a student stay blocked.</p>
      <Problem error={run.error} />
    </Modal>
  );
}

export function ConfirmModal({ title, text, label, run, onClose }) {
  return (
    <Modal title={title} onClose={onClose} footer={<Footer onClose={onClose} label={label} danger busy={run.isPending} onClick={() => run.mutate(undefined, { onSuccess: onClose })} />}>
      <p className="text-sm text-slate-700">{text}</p>
      <Problem error={run.error} />
    </Modal>
  );
}

// To several students: one message to each, or one conversation together.
export function MessageModal({ who, ids, classId, onGroup, onClose }) {
  const [body, setBody] = useState('');
  const each = useMutation({ mutationFn: () => api.post('/chat/broadcast', { student_ids: ids, body: body.trim(), class_id: classId }), onSuccess: onClose });
  const group = useMutation({ mutationFn: () => api.post('/chat/threads', { student_ids: ids, type: 'group', class_id: classId }), onSuccess: onGroup });
  return (
    <Modal title={`Message ${who}`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary mr-auto" disabled={group.isPending} onClick={() => group.mutate()}>Start a Group Discussion</button>
        <button type="button" className="btn-primary" disabled={!body.trim() || each.isPending} onClick={() => each.mutate()}>Send to Each Privately</button>
      </>)}>
      <label className="label" htmlFor="message-all">Message</label>
      <textarea id="message-all" className="input" rows={3} maxLength={2000} autoFocus value={body} onChange={e => setBody(e.target.value)} />
      <p className="text-sm text-slate-600 mt-2">In a group discussion, everyone sees who is in it and what they write.</p>
      <Problem error={each.error || group.error} />
    </Modal>
  );
}

export function LockdownModal({ who, ids, classId, onClose, onDone }) {
  const [url, setUrl] = useState('');
  const [minutes, setMinutes] = useState('');
  const allowed = useLockdownApps().data?.apps || [];
  const start = useMutation({
    mutationFn: () => api.post('/lockdown', { student_ids: ids, class_id: classId, target_url: url.trim(), duration_minutes: minutes ? parseInt(minutes, 10) : null }), onSuccess: onDone,
  });
  return (
    <Modal title={`Lockdown Test for ${who}`} onClose={onClose} footer={<Footer onClose={onClose} label="Start Lockdown Test" disabled={!url.trim()} busy={start.isPending} onClick={() => start.mutate()} />}>
      <label className="label" htmlFor="test-url">Page with the Test</label>
      <input id="test-url" className="input" autoFocus placeholder="https://docs.google.com/forms/…" value={url} onChange={e => setUrl(e.target.value)} />
      <label className="label mt-4" htmlFor="test-minutes">Minutes <span className="font-normal text-slate-500">(Optional)</span></label>
      <input id="test-minutes" type="number" min="1" className="input w-32" value={minutes} onChange={e => setMinutes(e.target.value)} />
      <p className="text-sm text-slate-600 mt-2">Students can only use this page until you end the test or the time is up.</p>
      <p className="text-sm text-slate-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
        Ask students on Macs and PCs to save their work first. Their other apps close
        {allowed.length > 0 && <>, except {allowed.map(a => a.name).join(', ')}</>}.
      </p>
      <Problem error={start.error} />
    </Modal>
  );
}
