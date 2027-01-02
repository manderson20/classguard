import { useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiCheckCircleOutline, mdiCloseCircleOutline, mdiLockOutline, mdiEmoticonConfusedOutline, mdiEmoticonExcitedOutline, mdiEmoticonHappyOutline, mdiEmoticonNeutralOutline } from '@mdi/js';

import { DragAnswer, DrawAnswer } from './SlideAnswers';

// ---------------------------------------------------------------------------
// A question as a student sees it — shared by the live student page
// (/pulse/:code) and the teacher's lesson preview. Each kind keeps its answer in
// the shape the server takes, and null while there is nothing to hand in.
// ---------------------------------------------------------------------------

function Choices({ question, value, onChange }) {
  const several = question.settings?.pick_all;
  const multiple = several || (question.question_type === 'poll' && question.settings?.multiple);
  const picked = value?.option_ids || [];
  const wrong = !several && question.result?.right === false ? question.result.tried.flatMap(t => t.option_ids || []) : [];
  const pick = id => {
    const next = !multiple ? [id] : picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id];
    onChange(next.length ? { option_ids: next } : null);
  };
  return (
    <div className="space-y-2">
      {multiple && <p className="text-sm text-slate-500">{several ? 'Choose every right answer.' : 'You can choose more than one.'}</p>}
      {question.options.map(o => {
        const on = picked.includes(o.id);
        const right = question.right?.option_ids?.includes(o.id);
        const out = !question.result?.done && wrong.includes(o.id); // tried already
        return (
          <button key={o.id} type="button" role={multiple ? 'checkbox' : 'radio'} aria-checked={on} disabled={out} onClick={() => pick(o.id)}
            className={`w-full flex items-center gap-3 text-left px-4 py-3 rounded-xl border-2 text-base font-medium
              ${right ? 'border-green-600 bg-green-50 text-green-900' : on ? 'border-primary-600 bg-primary-50 text-primary-900' : out ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-slate-200 bg-white text-slate-800 enabled:hover:border-slate-400'}`}>
            <span className={`w-6 h-6 inline-flex items-center justify-center flex-shrink-0 border-2 ${multiple ? 'rounded-md' : 'rounded-full'} ${on ? 'bg-primary-600 border-primary-600 text-white' : 'border-slate-300'}`}>
              {on && <Icon path={mdiCheck} size={0.65} />}
            </span>
            <span className="flex-1">{o.text}</span>
            {out && <span className="text-sm whitespace-nowrap">Not this one</span>}
          </button>
        );
      })}
    </div>
  );
}

function Text({ question, value, onChange }) {
  const max = question.settings?.max_chars || 500;
  const text = value?.text_value ?? '';
  return (
    <div>
      <textarea value={text} maxLength={max} rows={4} placeholder="Type your answer here…" aria-label="Your answer" className="input resize-none text-base!"
        onChange={e => onChange(e.target.value ? { text_value: e.target.value } : null)} />
      <p className="text-sm text-slate-500 text-right">{text.length} of {max}</p>
    </div>
  );
}

function NumberAnswer({ value, onChange }) {
  const [typed, setTyped] = useState(value?.numeric_value ?? '');
  return (
    <input type="number" step="any" inputMode="decimal" value={typed} placeholder="0" aria-label="Your number" className="input text-3xl! font-bold py-3! max-w-64"
      onChange={e => { setTyped(e.target.value); onChange(e.target.value === '' ? null : { numeric_value: Number(e.target.value) }); }} />
  );
}

const LEVELS = [
  ['Not Yet', mdiEmoticonConfusedOutline], ['Getting There', mdiEmoticonNeutralOutline],
  ['I Think So', mdiEmoticonHappyOutline], ['Got It!', mdiEmoticonExcitedOutline],
];

function ExitTicket({ value, onChange }) {
  const rating = value?.numeric_value || null;
  const comment = value?.text_value?.replace(/^Rating: \d\/4( — )?/, '') || '';
  const set = (level, text) => onChange(level ? { numeric_value: level, text_value: `Rating: ${level}/4${text ? ` — ${text}` : ''}` } : null);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-4 gap-2">
        {LEVELS.map(([label, icon], i) => (
          <button key={label} type="button" aria-pressed={rating === i + 1} onClick={() => set(i + 1, comment)}
            className={`flex flex-col items-center gap-1 px-1 py-3 rounded-xl border-2 text-sm leading-tight font-medium
              ${rating === i + 1 ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-slate-200 text-slate-700 enabled:hover:border-slate-400'}`}>
            <Icon path={icon} size={1.4} />{label}
          </button>
        ))}
      </div>
      {rating && (
        <textarea value={comment} maxLength={300} rows={2} placeholder="Any questions or comments? (Optional)" aria-label="Questions or comments" className="input resize-none text-base!"
          onChange={e => set(rating, e.target.value)} />
      )}
    </div>
  );
}

function start({ question_type: kind, my_answer: mine, result }) {
  if (!mine || (result && !result.done)) return null; // a new try starts empty
  if (kind === 'draw' || kind === 'drag') return mine.drawing && { drawing: mine.drawing };
  if (kind === 'number') return { numeric_value: Number(mine.numeric_value) };
  if (mine.option_ids?.length) return { option_ids: mine.option_ids };
  return { text_value: mine.text_value, ...(kind === 'exit_ticket' && { numeric_value: Number(mine.numeric_value) }) };
}

// What the teacher shows once the answers are closed
function Right({ question }) {
  const { right, mine_right: mine } = question;
  if (!right) return null;
  return (
    <div role="status" className="mt-4 rounded-xl bg-green-50 border border-green-200 px-4 py-3 text-green-900">
      <p>Right answer: <strong>{right.text}</strong></p>
      {mine === true && !question.result && <p className="font-semibold inline-flex items-center gap-1.5 mt-1"><Icon path={mdiCheckCircleOutline} size={0.9} />You got it right!</p>}
    </div>
  );
}

// How they got to the answer: a note, a drawing, or both
function Work({ value = {}, locked, onChange }) {
  const [drawing, setDrawing] = useState(!!value.drawing);
  const set = patch => onChange({ ...value, ...patch });
  if (locked && !value.note && !value.drawing) return null;
  return (
    <div className="mt-4 rounded-xl border border-slate-200 p-3">
      <p className="text-sm font-semibold text-slate-900 mb-2">Show Your Work</p>
      <textarea rows={2} maxLength={1000} disabled={locked} placeholder="How did you get your answer?" aria-label="How did you get your answer?" className="input resize-y text-base!" value={value.note || ''} onChange={e => set({ note: e.target.value })} />
      {drawing ? <div className="mt-3"><DrawAnswer picture={null} alt="" locked={locked} value={value.drawing} onChange={d => set({ drawing: d })} /></div>
        : !locked && <button type="button" onClick={() => setDrawing(true)} className="min-h-11 font-medium text-primary-700 hover:underline">Draw It</button>}
    </div>
  );
}

const points = n => `${n} ${n === 1 ? 'point' : 'points'}`;

// After the last try. Without `right`, the teacher hasn't said yet what is right.
function Outcome({ question: { result, worth } }) {
  const graded = result.score !== null && result.score !== undefined;
  const [look, icon, text] = result.right === undefined ? ['bg-green-50 border-green-200 text-green-800', mdiCheckCircleOutline, 'Handed In']
    : result.right ? ['bg-green-50 border-green-200 text-green-800', mdiCheckCircleOutline, 'That’s right!'] : ['bg-slate-100 border-slate-300 text-slate-900', mdiCloseCircleOutline, 'Not Right'];
  return (
    <p role="status" className={`mt-4 flex items-center gap-2 rounded-xl border px-4 py-3 min-h-15 font-semibold ${look}`}>
      <Icon path={icon} size={0.9} />{text}{graded && <span className="ml-auto font-normal">{worth && worth !== result.score ? `${result.score} of ${points(worth)}` : points(result.score)}</span>}
    </p>
  );
}

// onSubmit gives back true once the answer is in. closed: nothing can be handed in
// any more. drafts: a Map that keeps what wasn't handed in yet while another slide is open.
export function QuestionCard({ question, picture, alt, ink, submitted, closed, drafts, number, onSubmit }) {
  const [value, setValue] = useState(() => drafts?.get(question.id) ?? start(question));
  const [work, setWork] = useState(() => drafts?.get(`${question.id}-work`) ?? question.my_answer?.work ?? undefined);
  const [changing, setChanging] = useState(() => !!drafts?.get(question.id));
  const [sending, setSending] = useState(false);
  const kind = question.question_type;
  const { result, max_tries: tries } = question;
  const done = !!result?.done;
  const handedIn = tries ? done : submitted && !changing;
  const nextWorth = result ? result.worth : question.worth;
  const locked = handedIn || sending || closed;
  const change = next => { drafts?.set(question.id, next); setValue(next); };

  const send = async () => {
    setSending(true);
    const ok = await onSubmit({ question_id: question.id, ...value, ...(work && { work }) });
    setSending(false);
    if (!ok) return;
    drafts?.delete(question.id);
    setChanging(false);
    if (tries > 1 && ok.result && !ok.result.done) setValue(null);
  };
  // When the time is up, what they have so far is handed in
  const wasOpen = useRef(!closed);
  useEffect(() => {
    if (closed && wasOpen.current && value && !handedIn && !sending && !question.turned_off) send();
    wasOpen.current = !closed;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closed]);
  const drawing = { picture, alt, locked, ink, value: value?.drawing, onChange: d => change(d && { drawing: d }) };
  const input = { question, value, onChange: change };

  return (
    <section className="card p-4 sm:p-5">
      {number && <p className="text-sm text-slate-600 mb-1">{number}</p>}
      <p className="text-lg font-semibold text-slate-900 leading-snug mb-4 whitespace-pre-wrap">{question.prompt}</p>
      {(question.settings?.required || question.settings?.extra) && !handedIn && <p className="-mt-3 mb-3 text-sm font-medium text-slate-600">{[question.settings.required && 'Required', question.settings.extra && 'Extra credit'].filter(Boolean).join(' · ')}</p>}
      {question.turned_off ? <p className="text-slate-600">Your school has turned off drawing.</p> : (
        <>
          {result && !done && <p role="status" className="mb-3 rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 font-medium text-amber-950">Not right yet. Try again.</p>}
          <fieldset disabled={locked} className="min-w-0">
            {kind === 'draw' ? <DrawAnswer {...drawing} />
              : kind === 'drag' ? <DragAnswer {...drawing} settings={question.settings} />
              : ['multiple_choice', 'poll', 'true_false'].includes(kind) ? <Choices {...input} />
              : kind === 'number' ? <NumberAnswer {...input} />
              : kind === 'exit_ticket' ? <ExitTicket {...input} />
              : <Text {...input} />}
          </fieldset>
          {question.settings?.show_work && <Work value={work} locked={locked} onChange={next => { drafts?.set(`${question.id}-work`, next); setWork(next); }} />}
          <Right question={question} />
          {done ? <Outcome question={question} /> : handedIn ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-green-50 border border-green-200 px-4 py-2 min-h-15">
              <span className="inline-flex items-center gap-2 font-semibold text-green-800"><Icon path={mdiCheckCircleOutline} size={0.9} />Handed In</span>
              {!closed && <button type="button" onClick={() => setChanging(true)} className="min-h-11 font-medium text-primary-700 hover:underline">Change My Answer</button>}
            </div>
          ) : closed && !sending ? (
            <p role="status" className="mt-4 flex items-center gap-2 rounded-xl bg-slate-100 px-4 py-3 font-medium text-slate-700"><Icon path={mdiLockOutline} size={0.8} />Answers are closed.</p>
          ) : (
            <>
            {(tries > 1 || nextWorth > 0) && (
              <p className="mt-4 flex justify-between gap-3 text-sm text-slate-600">
                <span>{tries > 1 && `Try ${(result?.tries || 0) + 1} of ${tries}`}</span>
                {nextWorth > 0 && <span>{result && nextWorth < question.worth ? `Worth ${nextWorth} of ${points(question.worth)} on this try` : `Worth ${points(nextWorth)}`}</span>}
              </p>
            )}
            <button type="button" onClick={send} disabled={!value || sending} className="btn-primary w-full justify-center py-3! text-base! mt-3">{sending ? 'Sending…' : 'Hand In'}</button>
            </>
          )}
        </>
      )}
    </section>
  );
}
