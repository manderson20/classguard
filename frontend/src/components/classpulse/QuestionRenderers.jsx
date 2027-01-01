import { useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiCheckCircleOutline, mdiEmoticonConfusedOutline, mdiEmoticonExcitedOutline, mdiEmoticonHappyOutline, mdiEmoticonNeutralOutline } from '@mdi/js';

import { DragAnswer, DrawAnswer } from './SlideAnswers';

// ---------------------------------------------------------------------------
// A question as a student sees it — shared by the live student page
// (/pulse/:code) and the teacher's lesson preview. Each kind keeps its answer in
// the shape the server takes, and null while there is nothing to hand in.
// ---------------------------------------------------------------------------

function Choices({ question, value, onChange }) {
  const multiple = question.question_type === 'poll' && question.settings?.multiple;
  const picked = value?.option_ids || [];
  const pick = id => {
    const next = !multiple ? [id] : picked.includes(id) ? picked.filter(x => x !== id) : [...picked, id];
    onChange(next.length ? { option_ids: next } : null);
  };
  return (
    <div className="space-y-2">
      {multiple && <p className="text-sm text-slate-500">You can choose more than one.</p>}
      {question.options.map(o => {
        const on = picked.includes(o.id);
        return (
          <button key={o.id} type="button" role={multiple ? 'checkbox' : 'radio'} aria-checked={on} onClick={() => pick(o.id)}
            className={`w-full flex items-center gap-3 text-left px-4 py-3 rounded-xl border-2 text-base font-medium
              ${on ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-slate-200 bg-white text-slate-800 enabled:hover:border-slate-400'}`}>
            <span className={`w-6 h-6 inline-flex items-center justify-center flex-shrink-0 border-2 ${multiple ? 'rounded-md' : 'rounded-full'} ${on ? 'bg-primary-600 border-primary-600 text-white' : 'border-slate-300'}`}>
              {on && <Icon path={mdiCheck} size={0.65} />}
            </span>
            {o.text}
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

function start({ question_type: kind, my_answer: mine }) {
  if (!mine) return null;
  if (kind === 'draw' || kind === 'drag') return mine.drawing && { drawing: mine.drawing };
  if (kind === 'number') return { numeric_value: Number(mine.numeric_value) };
  if (mine.option_ids?.length) return { option_ids: mine.option_ids };
  return { text_value: mine.text_value, ...(kind === 'exit_ticket' && { numeric_value: Number(mine.numeric_value) }) };
}

// onSubmit gives back true once the answer is in.
export function QuestionCard({ question, picture, alt, ink, submitted, onSubmit }) {
  const [value, setValue] = useState(() => start(question));
  const [changing, setChanging] = useState(false);
  const [sending, setSending] = useState(false);
  const kind = question.question_type;
  const locked = (submitted && !changing) || sending;

  const send = async () => {
    setSending(true);
    const ok = await onSubmit({ question_id: question.id, ...value });
    setSending(false);
    if (ok) setChanging(false);
  };
  const drawing = { picture, alt, locked, ink, value: value?.drawing, onChange: d => setValue(d && { drawing: d }) };
  const input = { question, value, onChange: setValue };

  return (
    <section className="card p-4 sm:p-5">
      <p className="text-lg font-semibold text-slate-900 leading-snug mb-4 whitespace-pre-wrap">{question.prompt}</p>
      {question.turned_off ? <p className="text-slate-600">Your school has turned off drawing.</p> : (
        <>
          <fieldset disabled={locked} className="min-w-0">
            {kind === 'draw' ? <DrawAnswer {...drawing} />
              : kind === 'drag' ? <DragAnswer {...drawing} settings={question.settings} />
              : ['multiple_choice', 'poll', 'true_false'].includes(kind) ? <Choices {...input} />
              : kind === 'number' ? <NumberAnswer {...input} />
              : kind === 'exit_ticket' ? <ExitTicket {...input} />
              : <Text {...input} />}
          </fieldset>
          {submitted && !changing ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-xl bg-green-50 border border-green-200 px-4 py-2">
              <span className="inline-flex items-center gap-2 font-semibold text-green-800"><Icon path={mdiCheckCircleOutline} size={0.9} />Handed In</span>
              <button type="button" onClick={() => setChanging(true)} className="min-h-11 font-medium text-primary-700 hover:underline">Change My Answer</button>
            </div>
          ) : (
            <button type="button" onClick={send} disabled={!value || sending} className="btn-primary w-full justify-center py-3! text-base! mt-4">{sending ? 'Sending…' : 'Hand In'}</button>
          )}
        </>
      )}
    </section>
  );
}

