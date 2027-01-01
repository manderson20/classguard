import { useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiAccountQuestionOutline, mdiCheckCircleOutline, mdiLockOpenVariantOutline, mdiLockOutline, mdiTimerOutline } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { FEELINGS } from '../../lib/pulseKinds';
import useTimeLeft, { clock } from '../../lib/useTimeLeft';
import Modal from '../Modal';
import Choice from '../page/Choice';

const failed = e => tell('That didn’t work', e.message);
const TIMES = [[30, '30 Seconds'], [60, '1 Minute'], [120, '2 Minutes'], [180, '3 Minutes'], [300, '5 Minutes'], [600, '10 Minutes']];

// The timer of the open slide, closing its answers, and showing what is right.
export function AnswerControls({ sessionId, pageId, run, hasRight, ownPace, onChange }) {
  const { seconds, closed } = useTimeLeft(run);
  const control = (action, time) => api.post(`/classpulse/sessions/${sessionId}/slide-run`, { page_id: pageId, action, seconds: time }).then(onChange, failed);
  return (
    <div className="flex flex-wrap items-center gap-2 px-5 py-3 border-t border-slate-200">
      {seconds ? (
        <>
          <span role="timer" className={`inline-flex items-center gap-2 text-2xl font-bold tabular-nums mr-1 ${seconds <= 10 ? 'text-red-700' : 'text-slate-900'}`}><Icon path={mdiTimerOutline} size={1} />{clock(seconds)}</span>
          <button type="button" onClick={() => control('more', 30)} className="btn-secondary">Add 30 Seconds</button>
          <button type="button" onClick={() => control('open')} className="btn-secondary">Stop the Timer</button>
        </>
      ) : !closed && !ownPace && (
        <label className="btn-secondary relative cursor-pointer focus-within:ring-2 focus-within:ring-primary-500">
          <Icon path={mdiTimerOutline} size={0.8} />Timer
          <select aria-label="Timer" value="" onChange={e => control('timer', Number(e.target.value))} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer text-base">
            <option value="" disabled>How Long?</option>
            {TIMES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
        </label>
      )}
      {closed
        ? <button type="button" onClick={() => control('open')} className="btn-secondary"><Icon path={mdiLockOpenVariantOutline} size={0.75} />Open Answers Again</button>
        : <button type="button" onClick={() => control('close')} className="btn-secondary"><Icon path={mdiLockOutline} size={0.75} />Close Answers</button>}
      {hasRight && !run?.revealed && (
        <button type="button" onClick={() => control('reveal')} className="btn-secondary"><Icon path={mdiCheckCircleOutline} size={0.8} />Show the Right Answer</button>
      )}
      {(closed || run?.revealed) && <p role="status" className="text-sm text-slate-600">{run?.revealed ? 'The class sees the right answer.' : 'Answers are closed.'}</p>}
    </div>
  );
}

// How the class says it is going, and a random student. Only the teacher sees this.
export function ClassTools({ sessionId, checks, onChange }) {
  const [open, setOpen] = useState(null);
  const [picked, setPicked] = useState(null);
  const total = FEELINGS.reduce((n, f) => n + (checks?.[f.value].length || 0), 0);
  const pick = () => api.post(`/classpulse/sessions/${sessionId}/pick`, {}).then(setPicked, failed);
  const clear = () => api.post(`/classpulse/sessions/${sessionId}/clear-checks`, {}).then(() => { setOpen(null); onChange(); }, failed);
  const names = open && checks?.[open];
  return (
    <section className="card px-4 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="text-sm font-semibold text-slate-900">Quick Check</h2>
        {FEELINGS.map(f => (
          <button key={f.value} type="button" aria-expanded={open === f.value} disabled={!checks?.[f.value].length} onClick={() => setOpen(open === f.value ? null : f.value)} title={`Who tapped ${f.label}`}
            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm font-medium pointer-coarse:min-h-11 ${open === f.value ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-slate-300 text-slate-800 enabled:hover:bg-slate-50 disabled:text-slate-500'}`}>
            <Icon path={f.icon} size={0.8} className={checks?.[f.value].length ? f.color : ''} />{f.label}<strong className="tabular-nums">{checks?.[f.value].length || 0}</strong>
          </button>
        ))}
        {total > 0 && <button type="button" onClick={clear} className="text-sm font-medium text-primary-700 hover:underline pointer-coarse:min-h-11">Start Over</button>}
        <span className="flex flex-wrap items-center gap-3 sm:ml-auto">
          {picked && <span role="status" className="text-sm text-slate-600"><strong className="text-xl font-bold text-slate-900 mr-2">{picked.name}</strong>{picked.picked} of {picked.of}</span>}
          <button type="button" onClick={pick} className="btn-secondary"><Icon path={mdiAccountQuestionOutline} size={0.8} />{picked ? 'Pick Another' : 'Pick a Student'}</button>
        </span>
      </div>
      {names?.length > 0 && <p className="text-sm text-slate-800 mt-3">{names.join(', ')}</p>}
    </section>
  );
}

const pad = n => String(n).padStart(2, '0');
const forInput = at => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
// A week from now, at the end of the day
function inAWeek() {
  const at = new Date();
  at.setDate(at.getDate() + 7);
  at.setHours(23, 59, 0, 0);
  return forInput(at);
}
export const dueText = at => new Date(at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

// What the pace fields hold, and what the server takes
export const paceOf = session => ({ pace: session?.due_at ? 'date' : session?.mode === 'student_paced' ? 'own' : 'together', due: session?.due_at ? forInput(new Date(session.due_at)) : inAWeek() });
export const paceBody = ({ pace, due }) => ({ mode: pace === 'together' ? 'teacher_paced' : 'student_paced', due_at: pace === 'date' ? (due ? new Date(due).toISOString() : 'none') : null });

// cards: flashcards, where students always go at their own pace
export function PaceFields({ value, onChange, cards, noDate }) {
  const options = [['together', cards ? 'In Class' : 'Together'], !cards && ['own', 'Own Pace'], !noDate && ['date', 'Until a Date']].filter(Boolean);
  return (
    <div>
      <span className="label">Pace</span>
      <Choice label="Pace" options={options} value={value.pace} onChange={pace => onChange({ ...value, pace })} />
      <p className="text-sm text-slate-600 mt-2">
        {value.pace === 'date' ? 'Stays open after class. Students go at their own pace, at home too if they can reach ClassGuard there.'
          : value.pace === 'own' ? 'Students move through the slides themselves until the lesson ends.'
            : cards ? 'Open until you end the lesson, or the class is over.' : 'You choose the slide for everyone.'}
      </p>
      {value.pace === 'date' && (
        <label className="block mt-3">
          <span className="label">Ends</span>
          <input type="datetime-local" value={value.due} min={forInput(new Date())} onChange={e => onChange({ ...value, due: e.target.value })} className="input" />
        </label>
      )}
    </div>
  );
}

export function PaceModal({ session, onClose, onChange }) {
  const [value, setValue] = useState(() => paceOf(session));
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const link = `${window.location.origin}/pulse/${session.join_code}`;
  const save = () => api.post(`/classpulse/sessions/${session.id}/pace`, paceBody(value)).then(() => { onChange(); onClose(); }, e => setError(e.message));
  return (
    <Modal title="Pace" onClose={onClose} footer={<><button type="button" onClick={onClose} className="btn-secondary">Cancel</button><button type="button" onClick={save} className="btn-primary">Save</button></>}>
      <PaceFields value={value} onChange={setValue} cards={session.kind === 'cards'} noDate={session.is_practice} />
      {value.pace === 'date' && (
        <div className="mt-4">
          <span className="label">Link for Students</span>
          <div className="flex gap-2">
            <input readOnly value={link} aria-label="Link for Students" onFocus={e => e.target.select()} className="input min-w-0" />
            <button type="button" onClick={() => navigator.clipboard.writeText(link).then(() => setCopied(true), () => {})} className="btn-secondary flex-shrink-0">{copied ? 'Copied' : 'Copy'}</button>
          </div>
        </div>
      )}
      {error && <p role="alert" className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}

// Which slide each student is on, while they go at their own pace
export function OwnPace({ students, pages, progress }) {
  return (
    <section className="card p-4">
      <h2 className="text-sm font-semibold text-slate-900 mb-2">Where Students Are</h2>
      {!students.length && <p className="text-sm text-slate-500">Waiting for students…</p>}
      <ul className="grid gap-x-6 gap-y-1.5 grid-cols-[repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
        {students.map(s => {
          const slide = pages.findIndex(p => p.id === s.current_page_id) + 1;
          const done = progress.answered[s.student_id] || 0;
          return (
            <li key={s.student_id} className="flex items-center gap-3 text-sm">
              <span className="truncate flex-1 text-slate-900">{s.full_name || s.email}</span>
              <span className="text-slate-600 whitespace-nowrap">Slide {slide || 1}</span>
              <span className={`whitespace-nowrap tabular-nums ${done >= progress.questions ? 'font-semibold text-green-700' : 'text-slate-600'}`}>{done} of {progress.questions} answered</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
