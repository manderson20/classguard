import { useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiChevronDown, mdiChevronRight, mdiClose, mdiPlus } from '@mdi/js';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import { KINDS, kindOf } from '../../lib/pulseKinds';
import useAutosave from '../../lib/useAutosave';
import { clock } from '../../lib/useTimeLeft';
import Choice from '../page/Choice';
import { Dot } from './SlideBox';

const LINK = 'inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline disabled:opacity-40 pointer-coarse:min-h-11';
const WITH_OPTIONS = ['multiple_choice', 'poll', 'true_false'];
const graded = kind => !['poll', 'exit_ticket'].includes(kind);
const MAX_OPTIONS = 8, MAX_MARKERS = 10;

// Every row needs a key of its own, because a new one has no id yet
let rows = 0;
const option = (text = '', is_correct = false) => ({ key: `new-${++rows}`, text, is_correct });
const keyOf = o => o.key || o.id;
export const firstOptions = (kind, old = []) => {
  if (kind === 'true_false') return [option('True'), option('False')];
  if (!WITH_OPTIONS.includes(kind)) return [];
  return old.length ? old.map(o => ({ ...o, is_correct: kind !== 'poll' && o.is_correct })) : [option(), option()];
};

function Remove({ label, onClick }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title="Remove" className="inline-flex items-center justify-center rounded-lg p-2 text-slate-500 hover:bg-slate-100 pointer-coarse:min-h-11 pointer-coarse:min-w-11">
      <Icon path={mdiClose} size={0.7} />
    </button>
  );
}

export function Options({ kind, options, several, onChange }) {
  const set = (i, patch) => onChange(options.map((o, n) => n === i ? { ...o, ...patch } : o));
  const marked = kind !== 'poll', fixed = kind === 'true_false';
  return (
    <div className="space-y-2">
      {marked && <p className="text-sm text-slate-500">{several ? 'Click the circle of every right answer.' : 'Click the circle of the right answer.'}</p>}
      {options.map((o, i) => (
        <div key={keyOf(o)} className="flex items-center gap-2">
          {marked && (
            <button type="button" aria-pressed={!!o.is_correct} aria-label={`${o.text || `Option ${i + 1}`} is right`} title="Right answer"
              onClick={() => onChange(options.map((x, n) => ({ ...x, is_correct: n === i ? !x.is_correct : several && x.is_correct })))}
              className="inline-flex items-center justify-center flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-9">
              <span className={`w-6 h-6 rounded-full border-2 inline-flex items-center justify-center text-white ${o.is_correct ? 'bg-green-600 border-green-600' : 'border-slate-300 hover:border-green-600'}`}>
                {o.is_correct && <Icon path={mdiCheck} size={0.65} />}
              </span>
            </button>
          )}
          {fixed ? <span className="py-1.5 font-medium text-slate-800">{o.text}</span>
            : <input value={o.text} maxLength={300} placeholder={`Option ${i + 1}`} aria-label={`Option ${i + 1}`} className="input" onChange={e => set(i, { text: e.target.value })} />}
          {!fixed && options.length > 2 && <Remove label={`Remove option ${i + 1}`} onClick={() => onChange(options.filter((_, n) => n !== i))} />}
        </div>
      ))}
      {!fixed && options.length < MAX_OPTIONS && <button type="button" className={LINK} onClick={() => onChange([...options, option()])}><Icon path={mdiPlus} size={0.7} />Add Option</button>}
    </div>
  );
}

function Markers({ markers, onChange }) {
  return (
    <div className="space-y-2">
      <span className="label mb-0!">Markers Each Student Gets</span>
      {markers.map((m, i) => (
        <div key={i} className="flex items-center gap-2">
          <Dot index={i} />
          <input value={m} maxLength={40} placeholder="Label (optional)" aria-label={`Label of marker ${i + 1}`} className="input" onChange={e => onChange(markers.map((x, n) => n === i ? e.target.value : x))} />
          {markers.length > 1 && <Remove label={`Remove marker ${i + 1}`} onClick={() => onChange(markers.filter((_, n) => n !== i))} />}
        </div>
      ))}
      {markers.length < MAX_MARKERS && <button type="button" className={LINK} onClick={() => onChange([...markers, ''])}><Icon path={mdiPlus} size={0.7} />Add Marker</button>}
    </div>
  );
}

// Seconds of '1:12', '72' or '1:02:03'. Nothing typed means the end of the video.
const readTime = text => (!text.trim() ? null : /^\d{1,5}(:[0-5]?\d){0,2}$/.test(text.trim()) ? text.trim().split(':').reduce((sum, n) => sum * 60 + Number(n), 0) : undefined);
function TimeField({ value, onChange }) {
  const [text, setText] = useState(value === null ? '' : clock(Math.floor(value)));
  const wrong = readTime(text) === undefined;
  return (
    <label className="block"><span className="label">Asked At (Minutes:Seconds)</span>
      <input inputMode="numeric" placeholder="End of the video" className="input" aria-invalid={wrong} value={text} onChange={e => { setText(e.target.value); const at = readTime(e.target.value); if (at !== undefined) onChange(at); }} />
      {wrong && <span className="block text-sm text-red-700 mt-1">Write it like 2:30.</span>}
    </label>
  );
}

const canBeRight = ({ question_type: kind, options = [], settings = {} }) => (kind === 'number' ? (settings.answer ?? '') !== ''
  : kind === 'short_answer' ? settings.accept?.some(a => a.trim()) : kind !== 'poll' && options.some(o => o.is_correct));

function Switch({ title, text, on, onChange }) {
  return (
    <label className="flex items-center justify-between gap-3 py-2.5 border-t border-slate-200 cursor-pointer">
      <span><span className="block text-sm font-medium text-slate-900">{title}</span>{text && <span className="block text-sm text-slate-600">{text}</span>}</span>
      <input type="checkbox" role="switch" className="w-4 h-4 accent-primary-600 flex-shrink-0" checked={!!on} onChange={e => onChange(e.target.checked)} />
    </label>
  );
}

function Rubric({ lines, onChange }) {
  const set = (i, patch) => onChange(lines.map((l, n) => (n === i ? { ...l, ...patch } : l)));
  return (
    <div className="space-y-2 pb-3">
      {lines.map((l, i) => (
        <div key={i} className="flex items-center gap-2">
          <input className="input" maxLength={100} placeholder="What you look for" aria-label={`Line ${i + 1}`} value={l.text} onChange={e => set(i, { text: e.target.value })} />
          <input type="number" min="0" max="100" step="any" className="input w-20!" aria-label={`Points of line ${i + 1}`} value={l.points} onChange={e => set(i, { points: e.target.value })} />
          <Remove label={`Remove line ${i + 1}`} onClick={() => onChange(lines.filter((_, n) => n !== i))} />
        </div>
      ))}
      {lines.length < 10 && <button type="button" className={LINK} onClick={() => onChange([...lines, { text: '', points: 1 }])}><Icon path={mdiPlus} size={0.7} />Add a Line</button>}
      <p className="text-sm text-slate-600">The points of the question are the sum of these lines.</p>
    </div>
  );
}

// What most questions don't need, folded, with what is on in words
function MoreSettings({ question, set, children }) {
  const { question_type: kind, settings = {}, points, tries } = question;
  const [open, setOpen] = useState(false);
  const isGraded = graded(kind), byHand = ['short_answer', 'draw', 'drag'].includes(kind) && !canBeRight(question);
  const on = [settings.partial && 'partial credit', settings.extra && 'extra credit', settings.required && 'required', settings.case_sensitive && 'capital letters matter',
    settings.show_work && 'show your work', settings.rubric?.length && 'rubric', tries > 1 && `${tries} tries`].filter(Boolean).join(', ');
  return (
    <div>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex items-start gap-1 text-left text-sm font-semibold text-primary-700 pointer-coarse:min-h-11 mb-2">
        <Icon path={open ? mdiChevronDown : mdiChevronRight} size={0.8} className="flex-shrink-0" /><span>Settings{!open && on && <span className="ml-2 font-normal text-slate-600">{on[0].toUpperCase() + on.slice(1)}</span>}</span>
      </button>
      {open && (
        <div>
          {children}
          {kind === 'multiple_choice' && <Switch title="Several Right Answers" text="Students have to choose all of them" on={settings.pick_all} onChange={v => set({ pick_all: v, ...(!v && { partial: false }) })} />}
          {settings.pick_all && points > 0 && <Switch title="Partial Credit" text="Some right choices earn some points" on={settings.partial} onChange={v => set({ partial: v })} />}
          {isGraded && (points > 0 || settings.rubric) && <Switch title="Extra Credit" text="Adds points, never takes any away" on={settings.extra} onChange={v => set({ extra: v })} />}
          <Switch title="Required" text="Students are reminded before they go on" on={settings.required} onChange={v => set({ required: v })} />
          {kind === 'short_answer' && settings.accept?.some(a => a.trim()) && <Switch title="Capital Letters Matter" on={settings.case_sensitive} onChange={v => set({ case_sensitive: v })} />}
          {isGraded && kind !== 'draw' && <Switch title="Show Your Work" text="Students can add a drawing or a note" on={settings.show_work} onChange={v => set({ show_work: v })} />}
          {byHand && <Switch title="Rubric" text="Points for each thing you look for" on={settings.rubric} onChange={v => set({ rubric: v ? [{ text: '', points: 1 }] : undefined })} />}
          {byHand && settings.rubric && <Rubric lines={settings.rubric} onChange={rubric => set({ rubric })} />}
        </div>
      )}
    </div>
  );
}

// What belongs to one kind of answer. Saves by itself.
function Details({ question, inVideo, onChange, register }) {
  const newest = useRef(question);
  const { touch, flush, state } = useAutosave(async () => {
    const { id, prompt, settings, points, tries, off_per_try: off, lowest_score: lowest, at_seconds: at, options = [] } = newest.current;
    const sent = options.filter(o => o.text.trim());
    const saved = await api.put(`/classpulse/questions/${id}`, { prompt, settings, points: points || null, tries: tries || null, off_per_try: off || null, lowest_score: lowest || null, options: sent, ...(inVideo && { at_seconds: at }) });
    // New options now have an id. What was typed in the meantime stays.
    const ids = new Map(sent.map((o, i) => [keyOf(o), saved.options[i]?.id]));
    if (sent.some(o => !o.id)) update({ options: newest.current.options.map(o => ({ ...o, id: o.id || ids.get(keyOf(o)) })) });
  }, 'The question');
  register(flush);

  const update = patch => { newest.current = { ...newest.current, ...patch }; onChange(newest.current); };
  const change = patch => { update(patch); touch(); };
  const set = patch => change({ settings: { ...newest.current.settings, ...patch } });
  const { question_type: kind, prompt, options = [], settings = {}, points, tries } = question;
  const rubricSum = (settings.rubric || []).reduce((sum, l) => sum + (l.text.trim() ? Number(l.points) || 0 : 0), 0);
  const number = (name, label, rest) => (
    <label><span className="label">{label}</span>
      <input type="number" className="input" value={question[name] ?? ''} onChange={e => change({ [name]: e.target.value })} {...rest} /></label>
  );

  return (
    <div className="space-y-4">
      {inVideo && <TimeField value={question.at_seconds} onChange={at => change({ at_seconds: at })} />}
      <label className="block">
        <span className="label">Question or Instructions</span>
        <textarea value={prompt} rows={2} className="input resize-y" onChange={e => change({ prompt: e.target.value })} />
      </label>
      {WITH_OPTIONS.includes(kind) && <Options kind={kind} options={options} several={!!settings.pick_all} onChange={o => change({ options: o })} />}
      {kind === 'poll' && (
        <label className="flex items-center gap-3 text-sm text-slate-800 cursor-pointer pointer-coarse:min-h-11">
          <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={!!settings.multiple} onChange={e => set({ multiple: e.target.checked })} />
          Students Can Choose More Than One
        </label>
      )}
      {kind === 'drag' && <Markers markers={settings.markers?.length ? settings.markers : ['']} onChange={markers => set({ markers })} />}
      {kind === 'number' && (
        <div className="grid grid-cols-2 gap-3">
          <label><span className="label">Right Answer</span>
            <input type="number" step="any" placeholder="Optional" className="input" value={settings.answer ?? ''} onChange={e => set({ answer: e.target.value })} /></label>
          <label><span className="label">May Be Off By</span>
            <input type="number" step="any" min="0" placeholder="0" className="input" disabled={(settings.answer ?? '') === ''} value={settings.margin || ''} onChange={e => set({ margin: e.target.value })} /></label>
        </div>
      )}
      {kind === 'short_answer' && (
        <label className="block"><span className="label">Right Answers (Optional, One per Line)</span>
          <textarea rows={2} className="input resize-y" value={(settings.accept || []).join('\n')} onChange={e => set({ accept: e.target.value ? e.target.value.split('\n') : [] })} /></label>
      )}
      {(kind === 'short_answer' || graded(kind)) && (
        <div className="grid grid-cols-2 gap-3">
          {graded(kind) && (
            <label><span className="label">Points</span>
              <input type="number" min="0" max="1000" step="any" placeholder="Not graded" className="input" disabled={rubricSum > 0} value={rubricSum || (points ?? '')} onChange={e => change({ points: e.target.value })} /></label>
          )}
          {kind === 'short_answer' && (
            <label><span className="label">Most Characters</span>
              <input type="number" min={50} max={2000} className="input" value={settings.max_chars ?? 500} onChange={e => set({ max_chars: e.target.value })} /></label>
          )}
        </div>
      )}
      <MoreSettings question={question} set={set}>
        {canBeRight(question) && (
          <div className="pb-3">
            <div className="grid grid-cols-2 gap-3 items-end">
              {number('tries', 'Tries', { min: 1, max: 10, placeholder: inVideo ? '1' : 'No limit' })}
              {tries > 1 && points > 0 && <>
                {number('off_per_try', 'Points Off for Each Extra Try', { min: 0, max: points, step: 'any', placeholder: '0' })}
                {number('lowest_score', 'Lowest Score', { min: 0, max: points, step: 'any', placeholder: '0' })}
              </>}
            </div>
            <p className="text-sm text-slate-500 mt-1.5">{tries > 0 || inVideo ? 'Students hear right away if their answer is right.' : 'Without a limit, students can change their answer until you close it.'}</p>
          </div>
        )}
      </MoreSettings>
      <p role="status" className="text-sm text-slate-500">
        {{ saved: 'Saved', saving: 'Saving…' }[state] || <button type="button" className={LINK} onClick={flush}>Not Saved. Try Again</button>}
      </p>
    </div>
  );
}

// The side of the lesson editor where the teacher picks how students answer this slide.
// In a video, VideoEditor.jsx says which one (chosen: { id }), or where a new one goes
// (chosen: { at }).
export default function QuestionEditor({ page, drawingAllowed, onQuestions, chosen, onChoose }) {
  const questions = page.questions || [];
  const inVideo = !!page.video;
  const [own, setIndex] = useState(0);
  const [another, setAdding] = useState(false);
  const index = inVideo ? questions.findIndex(q => q.id === chosen.id) : own;
  const adding = inVideo ? index < 0 : another;
  const [busy, setBusy] = useState(false);
  const save = useRef(async () => true);
  const question = adding ? null : questions[Math.min(index, questions.length - 1)];
  const put = next => onQuestions(list => list.some(q => q.id === next.id) ? list.map(q => q.id === next.id ? next : q) : [...list, next]);

  const pick = async value => {
    if (busy || question?.question_type === value) return;
    setBusy(true);
    try {
      const kind = kindOf(value);
      if (!question) {
        const options = firstOptions(value);
        const made = await api.post(`/classpulse/pages/${page.id}/questions`, { question_type: value, prompt: kind.prompt, options, points: 1, ...(inVideo && { at_seconds: chosen.at }) });
        put({ ...made, options: options.map((o, i) => ({ ...o, id: made.options[i]?.id })) });
        setIndex(questions.length);
        setAdding(false);
        onChoose?.({ id: made.id });
      } else if (await save.current()) {
        const own = question.prompt.trim() && question.prompt !== kindOf(question.question_type).prompt;
        const options = firstOptions(value, question.question_type === 'true_false' ? [] : question.options);
        const made = await api.put(`/classpulse/questions/${question.id}`, { question_type: value, prompt: own ? question.prompt : kind.prompt, options, settings: {}, points: question.points || 1 });
        const sent = options.filter(o => o.text.trim());
        put({ ...made, options: options.map(o => ({ ...o, id: made.options[sent.indexOf(o)]?.id })) });
      }
    } catch (e) {
      tell('The answer type wasn\'t changed', e.message);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!await ask({ title: inVideo ? 'Remove this question from the video?' : 'Remove the question from this slide?', text: 'The slide stays, and so do the results of lessons you already taught.', action: 'Remove' })) return;
    try {
      await save.current();
      await api.delete(`/classpulse/questions/${question.id}`);
      onQuestions(list => list.filter(q => q.id !== question.id));
      setIndex(0);
      onChoose?.({});
    } catch (e) { tell('The question wasn\'t removed', e.message); }
  };

  if (inVideo && !question && chosen.at === undefined) return null;
  const when = question ? question.at_seconds : chosen.at;
  return (
    <div className="card p-4">
      {inVideo && <p className="text-sm text-slate-600">{question ? 'Question' : 'New Question'} {when === null ? 'at the End' : `at ${clock(Math.floor(when))}`}</p>}
      <h2 className="font-semibold text-slate-900 mb-3">Students Answer By</h2>
      {!inVideo && (questions.length > 1 || adding) && (
        <div className="mb-3"><Choice label="Questions on this slide" value={adding ? 'new' : Math.min(index, questions.length - 1)}
          onChange={v => { setAdding(v === 'new'); if (v !== 'new') setIndex(v); }}
          options={[...questions.map((_, i) => [i, `Question ${i + 1}`]), ...(adding ? [['new', 'New']] : [])]} /></div>
      )}
      <div role="group" aria-label="Students answer by" className="grid grid-cols-2 gap-2">
        {KINDS.filter(k => !inVideo || k.value !== 'drag').map(k => {
          const on = question?.question_type === k.value;
          const off = k.value === 'draw' && !drawingAllowed;
          return (
            <button key={k.value} type="button" aria-pressed={on} disabled={busy || (off && !on)} onClick={() => pick(k.value)} title={off ? 'Turned off in ClassPulse Admin' : undefined}
              className={`flex items-center gap-2 rounded-lg border px-2.5 min-h-11 text-sm font-medium text-left disabled:opacity-50 ${on ? 'border-primary-600 bg-primary-50 text-primary-800' : 'border-slate-200 text-slate-700 hover:border-slate-400'}`}>
              <Icon path={k.icon} size={0.75} className="flex-shrink-0" />{k.label}
            </button>
          );
        })}
      </div>
      {question ? (
        <div className="border-t border-slate-200 mt-4 pt-4">
          <Details key={`${question.id}-${question.question_type}`} question={question} inVideo={inVideo} onChange={put} register={flush => { save.current = flush; }} />
          <div className="flex flex-wrap justify-between gap-x-4 mt-2">
            {!inVideo && <button type="button" className={LINK} onClick={() => setAdding(true)}>Add Another Question</button>}
            <button type="button" className={`${LINK} text-red-700!`} onClick={remove}>Remove</button>
          </div>
        </div>
      ) : inVideo ? <p className="text-sm text-slate-500 mt-3">Choose how students answer.</p> : !adding && <p className="text-sm text-slate-500 mt-3">Nothing chosen: students only look at this slide.</p>}
    </div>
  );
}
