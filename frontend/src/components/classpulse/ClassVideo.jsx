import { useCallback, useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiMonitor, mdiPause, mdiPlay, mdiReplay, mdiSkipNext } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { clock } from '../../lib/useTimeLeft';
import VideoPlayer, { leaveFullScreen, nextQuestion, VideoOff } from './VideoPlayer';

// The video on the class screen. It stops at a question by itself, and does what the
// teacher presses on their own page. questions: [{ id, at_seconds }], in order.
export function VideoOnScreen({ sessionId, pageId, video, run, questions, onChange }) {
  const player = useRef(null);
  const live = useRef({ n: run.command.n, at: run.at, playing: false, stopping: false, ended: false, blocked: false, part: null, reached: null });
  const [blocked, setBlocked] = useState(false);
  const send = useCallback(body => api.post(`/classpulse/sessions/${sessionId}/video`, { page_id: pageId, ...body }).then(onChange, () => {}), [sessionId, pageId, onChange]);

  const play = useCallback(async () => {
    const ok = await player.current?.play();
    if (ok !== false) return;
    live.current.blocked = true;
    setBlocked(true);
    send({ action: 'blocked', at: live.current.at });
  }, [send]);
  const stop = useCallback(() => { live.current.stopping = live.current.playing; player.current.pause(); leaveFullScreen(); }, []);

  const reached = useCallback(at => {
    const l = live.current;
    if (l.part || l.reached || run.question_id || run.command.n !== l.n) return;
    const next = nextQuestion(questions, q => run.passed.includes(q.id), at);
    if (!next) return;
    l.reached = next.id;
    if (!l.ended) stop();
    send({ action: 'reached', question_id: next.id, at: l.at });
  }, [run, questions, send, stop]);

  // What the teacher pressed since the last time
  const { n, do: what, from, until } = run.command;
  useEffect(() => {
    const l = live.current;
    if (n === l.n) return;
    Object.assign(l, { n, reached: null, part: what === 'again' ? { until } : null });
    if (what === 'pause') stop();
    if (what === 'again') { l.ended = false; l.at = from; player.current.seek(from); }
    if (what === 'play' && l.ended) reached(Infinity); // on to the next question after the end
    else if (what !== 'pause') play();
  }, [n, what, from, until, play, stop, reached]);

  // After this page was loaded again in the middle of a video
  const [wasPlaying] = useState(run.playing);
  useEffect(() => { if (wasPlaying) play(); }, [wasPlaying, play]);

  // So that the teacher's page knows that this screen is there
  useEffect(() => {
    const here = () => { const { playing, at, blocked: no } = live.current; send({ action: no ? 'blocked' : 'at', playing, at }); };
    here();
    const timer = setInterval(here, 10_000);
    return () => clearInterval(timer);
  }, [send]);

  const onAt = at => {
    const l = live.current;
    l.at = at;
    if (l.stopping) return;
    if (!l.part) reached(at);
    else if (l.part.until !== null && at >= l.part.until) { stop(); l.part = null; }
  };
  const onPlaying = playing => {
    const l = live.current;
    l.playing = playing;
    if (!playing) l.stopping = false;
    else { l.ended = false; l.blocked = false; setBlocked(false); }
    // Play on the video itself goes on, as the teacher's button does
    if (playing && !l.stopping && !l.part && (run.question_id || l.reached)) { l.reached = null; send({ action: 'play' }); } else send({ action: 'at', playing, at: l.at });
  };
  const onEnded = () => { const l = live.current; l.ended = true; l.stopping = false; if (l.part) l.part = null; else reached(Infinity); };

  return (
    <div>
      {blocked && <p role="alert" className="mb-3 rounded-xl border-2 border-amber-500 bg-amber-50 px-5 py-3 text-lg font-semibold text-amber-950">Press play on the video once. The browser wants a click here first.</p>}
      <VideoPlayer ref={player} video={video} start={run.at} marks={questions.map(q => ({ at: q.at_seconds, done: run.passed.includes(q.id) || q.id === run.question_id }))}
        onAt={onAt} onPlaying={onPlaying} onEnded={onEnded} />
    </div>
  );
}

const timeOf = q => (q.at_seconds === null ? 'End' : clock(Math.floor(q.at_seconds)));

// The teacher's half: where the video is, and what it does next
export function VideoControls({ sessionId, pageId, video, run, questions, onChange }) {
  const [busy, setBusy] = useState(false);
  const press = async action => {
    setBusy(true);
    await api.post(`/classpulse/sessions/${sessionId}/video`, { page_id: pageId, action }).catch(e => tell('That didn’t work', e.message));
    await onChange();
    setBusy(false);
  };
  const open = questions.findIndex(q => q.id === run.question_id);
  const show = () => window.open(`/classpulse/sessions/${sessionId}/present`, '_blank', 'noopener');
  if (video.off) return <div className="p-5"><VideoOff teacher /></div>;
  return (
    <div className="px-5 py-4 space-y-4">
      {!run.screen ? (
        <div className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 flex flex-wrap items-center gap-3 text-amber-950">
          <p className="flex-1 min-w-52"><strong className="block">Open the Class Screen First</strong>The video plays there. You run it from this page.</p>
          <button type="button" onClick={show} className="btn-primary"><Icon path={mdiMonitor} size={0.8} />Show to Class</button>
        </div>
      ) : run.blocked && (
        <p role="alert" className="flex items-start gap-2 rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 text-amber-950"><Icon path={mdiAlertOutline} size={0.9} className="flex-shrink-0" />Press play on the class screen once. The browser wants a click there first.</p>
      )}
      <p role="status" className="text-slate-900">
        <strong>{open >= 0 ? `Question ${open + 1} of ${questions.length}` : run.playing ? 'Playing' : run.at > 0 ? 'Paused' : 'Ready to Play'}</strong>
        <span className="text-slate-600">{open >= 0 ? ` · The video stopped${questions[open].at_seconds === null ? '' : ` at ${timeOf(questions[open])}`}` : video.title && ` · ${video.title}`}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        {open >= 0 ? (
          <>
            <button type="button" disabled={busy} onClick={() => press('play')} className="btn-primary"><Icon path={mdiPlay} size={0.8} />Continue Video</button>
            {video.options.again && <button type="button" disabled={busy || !run.screen} onClick={() => press('again')} className="btn-secondary"><Icon path={mdiReplay} size={0.8} />Play Last Part Again</button>}
            <button type="button" disabled={busy} onClick={() => press('skip')} title="It doesn’t count for anyone" className="btn-secondary"><Icon path={mdiSkipNext} size={0.8} />Skip This Question</button>
          </>
        ) : run.playing && !run.blocked
          ? <button type="button" disabled={busy} onClick={() => press('pause')} className="btn-secondary"><Icon path={mdiPause} size={0.8} />Pause</button>
          : <button type="button" disabled={busy || !run.screen} onClick={() => press('play')} className="btn-primary"><Icon path={mdiPlay} size={0.8} />{run.at > 0 ? 'Continue Video' : 'Play Video'}</button>}
      </div>
      {questions.length > 0 && (
        <ol className="text-sm border-t border-slate-200 pt-3 space-y-1">
          {questions.map((q, i) => (
            <li key={q.id} className={`flex items-center gap-3 ${i === open ? 'font-semibold text-primary-800' : run.passed.includes(q.id) ? 'text-slate-500' : 'text-slate-800'}`}>
              <span className="w-10 tabular-nums">{timeOf(q)}</span><span className="flex-1 min-w-0 truncate">{q.prompt}</span>
              <span className="whitespace-nowrap">{i === open ? 'Open Now' : !run.passed.includes(q.id) ? '' : run.asked.includes(q.id) ? `${q.answers} answered` : 'Skipped'}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
