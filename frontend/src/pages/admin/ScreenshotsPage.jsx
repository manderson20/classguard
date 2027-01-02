import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import AuthedImage from '../../components/AuthedImage';
import Modal from '../../components/Modal';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import AlertHistory from '../../components/AlertHistory';
import { LEVELS } from '../../lib/concernLevels';

const TRIGGERS = {
  concern:           'Typed or Searched',
  content_violation: 'Keyword Match',
  risky_category:    'Proactive Check',
  policy_block:      'Policy Block',
  teacher_request:   'Teacher Request',
  manual:            'Manual',
};
const AI_CATEGORIES = { adult: 'Adult', violence: 'Violence', self_harm: 'Self-Harm', profanity: 'Profanity', other: 'Other', safe: 'Safe' };
const STATUSES = {
  new:       ['wait', 'New'],
  in_review: ['info', 'In Review'],
  resolved:  ['good', 'Resolved'],
  dismissed: ['off',  'Not a Concern'],
  background: ['off', 'Background'],
};

const shotStatus = s => STATUSES[s.status] || STATUSES.new;
const again = n => `${n} more ${n === 1 ? 'time' : 'times'}`;

function Risk({ score, category }) {
  if (score == null) return null;
  const [kind, text] = score >= 85 ? ['bad', 'Urgent'] : score >= 60 ? ['warn', 'Needs Review'] : score >= 40 ? ['off', 'Logged'] : ['off', 'Low'];
  return <Status kind={kind}>{text} ({score}){category && <span className="font-normal">· {AI_CATEGORIES[category] || category}</span>}</Status>;
}

function AiResult({ shot }) {
  if (shot.ai_flagged == null) return null;
  return shot.ai_flagged
    ? <Status kind="warn">AI: {AI_CATEGORIES[shot.ai_category] || shot.ai_category}{shot.ai_confidence != null && ` (${Math.round(shot.ai_confidence * 100)}%)`}</Status>
    : <Status kind="good">AI: Clean</Status>;
}

function Match({ match: m }) {
  const [kind, text] = LEVELS[m.level];
  return (
    <li className="py-3">
      {m.text
        ? <p className="text-slate-900 break-words">“{m.text}”</p>
        : <p className="text-slate-500">The words can&rsquo;t be read, because the server&rsquo;s key has changed since.</p>}
      <p className="flex flex-wrap gap-x-3 text-xs text-slate-500 mt-1">
        <Status kind={kind}>{text}</Status>
        <span>{m.source}</span><span>{m.rule}</span><span>{new Date(m.created_at).toLocaleString()}</span>
        {m.repeats > 0 && <span>{again(m.repeats)}</span>}
      </p>
      <p className="text-xs text-slate-500 break-all">{m.url}</p>
    </li>
  );
}

// What the student typed or searched for. Reading it is recorded.
function Matches({ shot }) {
  const { data, error } = useQuery({
    queryKey: ['alert-matches', shot.id, shot.repeats], queryFn: () => api.get(`/extension/screenshots/${shot.id}/matches`), refetchOnWindowFocus: false,
  });
  if (error) return <p role="alert" className="text-sm text-red-600 mb-4">{error.message}</p>;
  if (!data) return <p className="text-sm text-slate-500 mb-4">Loading…</p>;
  const [own, other] = [data.matches.filter(m => !m.other), data.matches.filter(m => m.other)];
  return (
    <div className="mb-4 text-sm">
      <h3 className="font-semibold text-slate-900">What Was Typed or Searched</h3>
      <ul className="divide-y divide-slate-100">{own.map(m => <Match key={m.id} match={m} />)}</ul>
      {other.length > 0 && <>
        <h3 className="font-semibold text-slate-900 mt-2">Background From the Week Before</h3>
        <ul className="divide-y divide-slate-100">{other.map(m => <Match key={m.id} match={m} />)}</ul>
      </>}
      <p className="text-xs text-slate-500 mt-1">Fixed words and phrases find these, so a match can be wrong. Opening this is recorded in the Device View Audit.</p>
    </div>
  );
}

function ScreenshotWindow({ shot, mayEdit, onChange, onClose }) {
  const qc = useQueryClient();
  const [notes, setNotes] = useState(shot.resolution_notes || '');
  const update = useMutation({
    mutationFn: body => api.patch(`/extension/screenshots/${shot.id}`, body),
    onSuccess:  (_, body) => { onChange(body); qc.invalidateQueries({ queryKey: ['screenshots'] }); qc.invalidateQueries({ queryKey: ['urgent-waiting'] }); qc.invalidateQueries({ queryKey: ['alert-history'] }); },
  });
  const finish = status => update.mutate({ status, resolution_notes: notes }, { onSuccess: onClose });
  const [kind, text] = shotStatus(shot);

  return (
    <Modal title={shot.student_name} onClose={onClose} wide="full" footer={mayEdit && (
      <div className="flex flex-wrap justify-end gap-2">
        {notes !== (shot.resolution_notes || '') && (
          <button type="button" className="btn-secondary" disabled={update.isPending} onClick={() => update.mutate({ resolution_notes: notes })}>Save Notes Only</button>
        )}
        {shot.status === 'new' && (
          <button type="button" className="btn-secondary" disabled={update.isPending} onClick={() => update.mutate({ status: 'in_review', assigned_to: 'self' })}>Start Review (Assign to Me)</button>
        )}
        {shot.status !== 'dismissed' && (
          <button type="button" className="btn-secondary" disabled={update.isPending} onClick={() => finish('dismissed')}>Not a Concern</button>
        )}
        {shot.status !== 'resolved' && (
          <button type="button" className="btn-primary" disabled={update.isPending} onClick={() => finish('resolved')}>Mark Resolved</button>
        )}
      </div>
    )}>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm mb-2">
        <Status kind={kind}>{text}</Status>
        <Risk score={shot.risk_score} category={shot.risk_category} />
        <AiResult shot={shot} />
      </div>
      <div className="text-sm text-slate-600 space-y-0.5 mb-4">
        <p className="break-all">{shot.url}</p>
        <p>
          {TRIGGERS[shot.trigger] || shot.trigger}{shot.trigger_detail && <> (<span className="font-mono">{shot.trigger_detail}</span>)</>}, {new Date(shot.created_at).toLocaleString()}
          {shot.repeats > 0 && `, and ${again(shot.repeats)} until ${new Date(shot.last_repeat_at).toLocaleTimeString()}`}
        </p>
        {shot.ai_reasoning && <p>AI reasoning: {shot.ai_reasoning}</p>}
        {shot.assignee_name && <p>Assigned to {shot.assignee_name}</p>}
        {shot.resolved_at && <p>{shot.status === 'dismissed' ? 'Marked as Not a Concern' : 'Resolved'} {new Date(shot.resolved_at).toLocaleString()}</p>}
      </div>
      {shot.trigger === 'concern' && <Matches shot={shot} />}
      {shot.has_picture
        ? <AuthedImage src={`/api/v1/extension/screenshots/${shot.id}/image`} alt="Screenshot" className="w-full rounded-lg border border-slate-200" style={{ maxHeight: '60vh', objectFit: 'contain' }} />
        : shot.status !== 'background' && <p className="text-sm text-slate-500 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2">There is no screenshot. Chrome couldn&rsquo;t take or send one.</p>}
      {(mayEdit || notes) && (
        <label className="block mt-4">
          <span className="label">Notes: What Was Done About This</span>
          <textarea className="input" rows={2} readOnly={!mayEdit} value={notes} onChange={e => setNotes(e.target.value)}
            placeholder="e.g. spoke with student, parent contacted, no action needed…" />
        </label>
      )}
      {update.isError && <p role="alert" className="text-sm text-red-600 mt-3">{update.error.message}</p>}
      {(shot.alerted_at || shot.trigger === 'concern') && shot.status !== 'background' && <AlertHistory id={shot.id} version={`${shot.status} ${shot.resolution_notes || ''} ${shot.repeats}`} />}
    </Modal>
  );
}

const FILTERS = [
  ['trigger', 'Trigger', 'All Triggers', Object.entries(TRIGGERS)],
  ['status', 'Status', 'All Statuses', Object.entries(STATUSES).map(([key, [, text]]) => [key, text])],
  ['flagged', 'AI result', 'All AI Results', [['true', 'AI Flagged'], ['false', 'AI Clean']]],
];

export default function ScreenshotsPage() {
  const { can, canHere } = useAuth();
  const mayEdit = canHere('screenshots.edit') || can('class_screens.edit');
  const [filters, setFilters] = useState(() => {
    const asked = new URLSearchParams(window.location.search); // the link in the morning email
    return { trigger: asked.get('trigger') || '', status: asked.get('status') || '', flagged: '' };
  });
  const [opened, setOpened] = useState(null);

  // The link in an email opens its alert.
  const [params, setParams] = useSearchParams();
  const linked = params.get('alert');
  const { data: fromLink } = useQuery({
    queryKey: ['screenshots', 'one', linked], enabled: !!linked, queryFn: () => api.get(`/extension/screenshots?${new URLSearchParams({ id: linked })}`),
  });

  const { data: shots = [], isLoading, error } = useQuery({
    queryKey: ['screenshots', filters],
    queryFn: () => api.get(`/extension/screenshots?${new URLSearchParams([['limit', 100], ...Object.entries(filters).filter(([, v]) => v)])}`),
    refetchInterval: 30_000,
  });
  // Stays open when a change takes it off the filtered list.
  const shown  = opened || (linked && fromLink?.[0]);
  const open   = shown && { ...shown, ...shots.find(s => s.id === shown.id) };
  const close  = () => { setOpened(null); if (linked) setParams({}, { replace: true }); };
  const count  = test => shots.filter(test).length;
  const counts = [[count(s => s.status === 'new'), 'new'], [count(s => s.risk_score >= 85), 'urgent'], [count(s => s.ai_flagged), 'flagged by AI']].filter(([n]) => n);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Screenshots">
        Screenshots from keyword matches, checks of risky sites and teachers&apos; requests.
      </PageHeader>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4">
        {FILTERS.map(([key, label, all, options]) => (
          <select key={key} className="input sm:w-44!" aria-label={label} value={filters[key]} onChange={e => setFilters(f => ({ ...f, [key]: e.target.value }))}>
            <option value="">{all}</option>
            {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
          </select>
        ))}
        {shots.length > 0 && (
          <span className="col-span-2 text-sm text-slate-500">
            {shots.length === 100 ? 'First 100' : `${shots.length} shown`}{counts.length > 0 && `: ${counts.map(([n, what]) => `${n} ${what}`).join(', ')}`}
          </span>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      {linked && fromLink && !fromLink.length && <p role="alert" className="text-sm text-slate-700 mb-3">That alert was deleted, or it belongs to a school you don&rsquo;t cover.</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Student</th><th>URL</th><th>Trigger</th><th>Risk</th><th>Status</th><th>Captured</th></tr></thead>
          <tbody>
            {!shots.length && !error && (
              <EmptyRow loading={isLoading} columns={6}>
                {Object.values(filters).some(Boolean) ? 'No screenshots match these filters.' : 'No screenshots yet. They’re taken on a flagged keyword, a check of a risky site, or a teacher’s request.'}
              </EmptyRow>
            )}
            {shots.map(s => {
              const [kind, text] = shotStatus(s);
              return (
                <tr key={s.id} className="cursor-pointer" onClick={() => setOpened(s)}>
                  <td>
                    <button type="button" className="font-semibold text-primary-700 hover:underline text-left">{s.student_name}</button>
                    <span className="block text-xs text-slate-500 break-all">{s.student_email}</span>
                  </td>
                  <td className="md:max-w-xs">
                    <span className="block truncate" title={s.url}>{s.url}</span>
                    {s.page_title && <span className="block truncate text-xs text-slate-500">{s.page_title}</span>}
                  </td>
                  <td>
                    {TRIGGERS[s.trigger] || s.trigger}
                    {s.trigger_detail && <span className="block truncate max-w-40 font-mono text-xs text-slate-500" title={s.trigger_detail}>{s.trigger_detail}</span>}
                  </td>
                  <td>
                    <Risk score={s.risk_score} category={s.risk_category} />
                    {s.repeats > 0 && <span className="block text-xs text-slate-500">Happened {again(s.repeats)}</span>}
                  </td>
                  <td><Status kind={kind}>{text}</Status></td>
                  <td className="whitespace-nowrap">{new Date(s.created_at).toLocaleString()}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {open && <ScreenshotWindow key={open.id} shot={open} mayEdit={mayEdit} onChange={change => setOpened({ ...open, ...change })} onClose={close} />}
    </div>
  );
}
