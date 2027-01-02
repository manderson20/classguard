import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiCheck, mdiLockOutline, mdiPlay, mdiReplay } from '@mdi/js';
import api from '../../lib/api';
import { clock } from '../../lib/useTimeLeft';
import { QuestionCard } from './QuestionRenderers';
import VideoPlayer, { leaveFullScreen, nextQuestion } from './VideoPlayer';

const at = q => q.at_seconds ?? Infinity;
const when = q => (q.at_seconds === null ? 'End' : clock(Math.floor(q.at_seconds)));
// Where "the last part" before a question starts
const partStart = (questions, q) => Math.max(0, ...questions.filter(o => at(o) < at(q)).map(o => o.at_seconds));

// A video that each student watches alone. It stops at a question. Only a player of our
// own may be held until there is an answer. With YouTube, pressing play always goes on,
// and the student is told beside the video what that means.
export default function StudentVideo({ page, sessionId, submitted, cards }) {
  const { video, questions } = page;
  const { options, progress } = video;
  const player = useRef(null);
  const side = useRef(null);
  const [openId, setOpen] = useState(null);
  const [passed, setPassed] = useState(() => new Set(progress.passed));
  const [again, setAgain] = useState(progress.again);
  const [furthest, setFurthest] = useState(progress.at);
  const [playing, setPlaying] = useState(false);
  const [warning, setWarning] = useState(null); // the question they went past
  const live = useRef({ part: null, playing: false, stopping: false, ended: false, saved: progress.at, at: progress.at });

  const answered = q => (q.max_tries ? !!q.result?.done : !!submitted[q.id]);
  const handled = q => answered(q) || passed.has(q.id);
  const open = questions.find(q => q.id === openId) || null;
  const waiting = open && !answered(open);
  const held = !!waiting && options.must_answer && !live.current.part;

  const save = useCallback(body => api.post(`/classpulse/sessions/${sessionId}/my-video`, { page_id: page.id, ...body }), [sessionId, page.id]);
  const saveAt = () => { live.current.saved = live.current.at; save({ at: live.current.at }).catch(() => {}); };
  const latest = useRef(saveAt);
  useEffect(() => { latest.current = saveAt; });
  useEffect(() => () => { if (live.current.at !== live.current.saved) latest.current(); }, []);

  const ask = q => {
    live.current.stopping = live.current.playing; // until the player says that it stands still
    live.current.part = null;
    player.current.pause();
    leaveFullScreen();
    setOpen(q.id);
    setWarning(null);
    saveAt();
    requestAnimationFrame(() => side.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })); // below the video on a phone
  };

  const onAt = now => {
    const l = live.current;
    l.at = Math.max(l.at, now);
    if (now > furthest) setFurthest(now);
    if (l.part) { // watching a part again, with its question still open
      if (now >= l.part.until) { l.part = null; l.stopping = l.playing; player.current.pause(); leaveFullScreen(); }
      return;
    }
    if (l.stopping) return;
    const next = !waiting && nextQuestion(questions, q => handled(q) || q.id === openId, now);
    if (next) ask(next);
    else if (Math.abs(l.at - l.saved) > 10) saveAt();
  };

  const goPast = q => {
    setPassed(p => new Set(p).add(q.id));
    setWarning(q.id);
    save({ passed: [q.id], at: live.current.at }).catch(() => {});
  };
  const onPlaying = now => {
    setPlaying(now);
    const l = live.current;
    l.playing = now;
    if (!now) { l.stopping = false; return; }
    if (l.stopping || l.part || !open) return;
    l.ended = false;
    if (waiting) {
      if (options.must_answer) { player.current.pause(); return; }
      goPast(open);
    }
    setOpen(null);
  };
  const onEnded = () => {
    const l = live.current;
    l.ended = true;
    l.stopping = false;
    if (l.part) { l.part = null; return; }
    const next = nextQuestion(questions, handled, Infinity);
    if (next) ask(next); else saveAt();
  };

  const goOn = () => {
    const l = live.current;
    const next = nextQuestion(questions, q => handled(q) || q.id === openId, l.ended ? Infinity : player.current.time());
    if (next) { setOpen(next.id); return; }
    setOpen(null);
    if (!l.ended) player.current.play();
  };
  const watchAgain = async () => {
    const limit = options.again_limit;
    try {
      const saved = await save({ again: open.id });
      setAgain(saved.again);
    } catch (e) { if (limit) { setAgain(a => ({ ...a, [open.id]: limit })); return; } if (e.status) return; }
    live.current.part = { until: Math.min(at(open), video.duration || Infinity) - (open.at_seconds === null ? 0.3 : 0) };
    live.current.ended = false;
    player.current.seek(partStart(questions, open));
    player.current.play();
  };

  const left = options.again_limit ? options.again_limit - (again[openId] || 0) : null;
  const missed = questions.filter(q => passed.has(q.id) && !answered(q));
  const counts = q => (q.worth ? ' It counts as 0 for now.' : '');

  return (
    <div className="@container mx-auto w-full max-w-6xl">
      <div className="grid gap-4 items-start @4xl:grid-cols-[minmax(0,3fr)_minmax(18rem,2fr)] @4xl:grid-rows-[auto_1fr]">
        <div className="min-w-0">
          <VideoPlayer ref={player} video={video} start={progress.at} held={held} lockedAt={options.no_skip ? furthest : null}
            marks={questions.map(q => ({ at: q.at_seconds, done: answered(q) }))} onAt={onAt} onPlaying={onPlaying} onEnded={onEnded} />
        </div>

        <div ref={side} className="space-y-4 min-w-0 scroll-mb-48 @4xl:col-start-2 @4xl:row-start-1 @4xl:row-span-2">
          {waiting && !options.must_answer && (
            <p role="alert" className="flex items-start gap-3 rounded-xl border-2 border-amber-500 bg-amber-50 px-4 py-3 text-amber-950">
              <Icon path={mdiAlertOutline} size={1.1} className="flex-shrink-0" />
              <span><strong className="block">Answer Before You Go On</strong>{open.worth ? 'If you press play without an answer, you get 0 for this question.' : 'If you press play without an answer, this question stays open.'}</span>
            </p>
          )}
          {open && (
            <>
              <QuestionCard key={open.id} question={open} {...cards} submitted={!!submitted[open.id]} number={`Question ${questions.indexOf(open) + 1} of ${questions.length}`} />
              {waiting ? (
                <>
                  {options.again && (
                    <button type="button" onClick={watchAgain} disabled={left === 0 || playing} className="btn-secondary w-full justify-center min-h-12 text-base!">
                      <Icon path={mdiReplay} size={0.9} />Watch Last Part Again{left !== null && <span className="font-normal text-slate-600">{left} left</span>}
                    </button>
                  )}
                  {options.must_answer && <p className="flex items-center gap-2 text-slate-700"><Icon path={mdiLockOutline} size={0.8} />The video goes on after you answer.</p>}
                </>
              ) : (
                <button type="button" onClick={goOn} className="btn-primary w-full justify-center min-h-12 text-base!"><Icon path={mdiPlay} size={0.9} />Continue</button>
              )}
            </>
          )}
          {!open && warning && (
            <div role="alert" className="rounded-xl border-2 border-amber-500 bg-amber-50 px-4 py-3 text-amber-950">
              <p className="flex items-start gap-3"><Icon path={mdiAlertOutline} size={1.1} className="flex-shrink-0" /><span><strong className="block">You Went On Without an Answer</strong>Question {questions.findIndex(q => q.id === warning) + 1} isn’t answered.{counts(questions.find(q => q.id === warning))} You can still answer it until the lesson ends.</span></p>
              <button type="button" onClick={() => { live.current.stopping = playing; player.current.pause(); setOpen(warning); setWarning(null); }} className="btn-secondary w-full justify-center min-h-11 mt-3">Answer It Now</button>
            </div>
          )}
          {!open && !warning && (
            <section className="card p-5">
              <h2 className="text-xl font-bold text-slate-900">{page.title || video.title || 'Video'}</h2>
              {(page.body || page.student_instructions) && <p className="text-slate-800 mt-2 whitespace-pre-wrap">{[page.body, page.student_instructions].filter(Boolean).join('\n\n')}</p>}
              <p className="text-slate-600 mt-2">
                {!questions.length ? 'Press play to watch.' : questions.every(answered) ? 'You answered every question.'
                  : missed.length ? `${missed.length === 1 ? 'One question isn’t' : `${missed.length} questions aren’t`} answered yet. Tap ${missed.length === 1 ? 'it' : 'them'} under Your Questions.`
                    : 'Press play. The video stops when there is a question.'}
              </p>
            </section>
          )}
        </div>
        {questions.length > 0 && (
          <section className="card px-4 py-3 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 mb-2">Your Questions</h2>
            <ul className="flex flex-wrap gap-2">
              {questions.map((q, i) => {
                const done = answered(q), now = q.id === openId, skipped = passed.has(q.id) && !done;
                const score = q.result?.score;
                const text = now ? 'Now' : done ? (score !== undefined && score !== null ? `${score} ${score === 1 ? 'point' : 'points'}` : 'Done') : skipped ? 'Not Answered' : when(q);
                return (
                  <li key={q.id}>
                    <button type="button" disabled={now || (!done && !skipped)} aria-current={now || undefined} onClick={() => { if (playing) player.current.pause(); live.current.stopping = playing; live.current.part = null; setWarning(null); setOpen(q.id); }}
                      className={`min-h-11 inline-flex items-center gap-2 rounded-full border-2 pl-1.5 pr-3.5 text-sm font-medium ${now ? 'border-primary-600 bg-primary-50 text-primary-900' : skipped ? 'border-amber-500 bg-amber-50 text-amber-950' : 'border-slate-200 text-slate-700'}`}>
                      <span className={`w-7 h-7 rounded-full inline-flex items-center justify-center font-bold ${done ? 'bg-green-700 text-white' : now ? 'bg-primary-600 text-white' : skipped ? 'bg-amber-500 text-slate-900' : 'bg-slate-200 text-slate-800'}`}>{done ? <Icon path={mdiCheck} size={0.65} title="Answered" /> : i + 1}</span>{text}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}
