import { useEffect, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiPlus, mdiUpload } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { kindOf } from '../../lib/pulseKinds';
import upload from '../../lib/upload';
import { clock } from '../../lib/useTimeLeft';
import Modal from '../Modal';
import VideoPlayer, { VideoOff } from './VideoPlayer';

// Puts a video on a slide: a link, or a file from the computer.
// allowed: { vimeo, max_mb } of the school. getPage gives the slide, and makes it when
// there is none yet; dropPage takes it away again when the video wasn't added.
export function VideoModal({ title, allowed, getPage, dropPage, onDone, onClose }) {
  const [link, setLink] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null); // 'link', or how much of a file is sent
  const sending = useRef(null);
  useEffect(() => () => sending.current?.cancel(), []);
  const sites = allowed?.vimeo ? 'YouTube or Vimeo' : 'YouTube';

  const add = async (start, work) => {
    setError(null);
    setBusy(start);
    let page;
    try {
      page = await getPage();
      const { video } = await work(page);
      onDone(page, video);
    } catch (e) {
      if (page) await dropPage?.(page);
      setError(e.message);
      setBusy(null);
    }
  };
  const choose = e => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > allowed.max_mb * 1_048_576) { setError(`This video is too large. It can be ${allowed.max_mb} MB at most.`); return; }
    add(0, page => { sending.current = upload(`/classpulse/pages/${page.id}/video-file`, file, setBusy); return sending.current.done; });
  };

  return (
    <Modal title={title} onClose={onClose} footer={<button type="button" onClick={onClose} className="btn-secondary">Cancel</button>}>
      <form onSubmit={e => { e.preventDefault(); add('link', page => api.put(`/classpulse/pages/${page.id}/video`, { link })); }}>
        <label className="block"><span className="label">{sites} Link</span>
          <span className="flex gap-2">
            <input autoFocus inputMode="url" className="input min-w-0" placeholder="https://www.youtube.com/watch?v=…" value={link} onChange={e => setLink(e.target.value)} />
            <button disabled={!link.trim() || busy !== null} className="btn-primary flex-shrink-0">{busy === 'link' ? 'Adding…' : 'Add'}</button>
          </span>
        </label>
        {!allowed?.vimeo && <p className="text-sm text-slate-600 mt-1.5">Your school doesn’t allow Vimeo videos.</p>}
      </form>
      <div className="mt-5 pt-5 border-t border-slate-200">
        {typeof busy === 'number' ? (
          <div role="status">
            <p className="text-sm text-slate-800 mb-2">{busy < 1 ? `Uploading, ${Math.round(busy * 100)}%` : 'Checking the video…'}</p>
            <div className="h-2 rounded-full bg-slate-200 overflow-hidden"><div className="h-full bg-primary-600" style={{ width: `${busy * 100}%` }} /></div>
          </div>
        ) : allowed?.max_mb > 0 ? (
          <>
            <label className={`btn-secondary relative w-full justify-center min-h-12 focus-within:ring-2 focus-within:ring-primary-500 ${busy ? 'opacity-50' : 'cursor-pointer'}`}>
              <Icon path={mdiUpload} size={0.85} />Upload a Video File
              <input type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov,.m4v" disabled={!!busy} onChange={choose} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" />
            </label>
            <p className="text-sm text-slate-600 mt-2">MP4 or WebM, up to {allowed.max_mb} MB. Only upload videos you may show in class.</p>
          </>
        ) : <p className="text-sm text-slate-600">Your school has turned off uploading videos.</p>}
      </div>
      {error && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800 mt-4">{error}</p>}
    </Modal>
  );
}

// The video, and where its questions are
export function VideoQuestions({ page, selected, onSelect, onAdd, onVideo }) {
  const player = useRef(null);
  const [now, setNow] = useState(0);
  const { video, questions = [] } = page;
  const [length, setLength] = useState(video.duration || 0);
  const known = useRef(!!video.duration);
  if (video.off) return <VideoOff teacher />;

  // Older videos and files don't say how long they are until they play
  const learned = duration => {
    setLength(duration);
    if (known.current) return;
    known.current = true;
    api.put(`/classpulse/pages/${page.id}/video`, { duration }).then(({ video: saved }) => onVideo(v => ({ ...v, duration: saved.duration })), () => {});
  };
  const most = Math.max(length, ...questions.map(q => q.at_seconds ?? 0), 1);
  const at = Math.floor(now);
  const open = q => {
    onSelect(q.id);
    if (q.at_seconds !== null) { player.current.pause(); player.current.seek(q.at_seconds); setNow(q.at_seconds); }
  };
  return (
    <div className="space-y-4">
      <VideoPlayer ref={player} video={video} marks={questions.map(q => ({ at: q.at_seconds }))} onAt={setNow} onDuration={learned} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-900">Questions in This Video</h3>
        <button type="button" onClick={() => { player.current.pause(); onAdd(Math.floor(player.current.time())); }} className="btn-primary"><Icon path={mdiPlus} size={0.75} />{at > 0 ? `Add Question at ${clock(at)}` : 'Add Question'}</button>
      </div>
      {!questions.length && <p className="text-sm text-slate-600">Play the video and pause it where you want to ask something. Then add a question.</p>}
      {questions.length > 0 && (
        <>
          <div className="relative h-8 mx-4" aria-hidden="true">
            <div className="absolute inset-x-0 top-3.5 h-1 rounded bg-slate-200" />
            {questions.map((q, i) => (
              <button key={q.id} type="button" tabIndex={-1} onClick={() => open(q)} style={{ left: `${(q.at_seconds ?? most) / most * 100}%` }}
                className={`absolute top-0 -ml-4 w-8 h-8 rounded-full text-sm font-bold ${q.id === selected ? 'bg-primary-600 text-white z-10' : 'bg-white border-2 border-primary-600 text-primary-700'}`}>{i + 1}</button>
            ))}
          </div>
          <ol>
            {questions.map(q => {
              const kind = kindOf(q.question_type);
              return (
                <li key={q.id}>
                  <button type="button" aria-current={q.id === selected || undefined} onClick={() => open(q)} className={`w-full flex items-center gap-3 px-3 py-2.5 min-h-11 rounded-lg text-sm text-left ${q.id === selected ? 'bg-primary-50' : 'hover:bg-slate-50'}`}>
                    <span className="font-semibold text-slate-900 w-10 tabular-nums">{q.at_seconds === null ? 'End' : clock(Math.floor(q.at_seconds))}</span>
                    <Icon path={kind.icon} size={0.75} className="text-primary-700 flex-shrink-0" title={kind.label} />
                    <span className="flex-1 min-w-0 truncate text-slate-900">{q.prompt}</span>
                    {Number(q.points) > 0 && <span className="text-slate-600 whitespace-nowrap">{Number(q.points)} {Number(q.points) === 1 ? 'point' : 'points'}</span>}
                  </button>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </div>
  );
}

function Row({ name, text, off, children }) {
  return (
    <label className={`flex items-center justify-between gap-3 py-2.5 border-t border-slate-200 ${off ? 'text-slate-500' : 'text-slate-900 cursor-pointer'}`}>
      <span className="min-w-0"><span className="block text-sm font-medium">{name}</span>{text && <span className="block text-sm text-slate-500">{text}</span>}</span>
      {children}
    </label>
  );
}
function Switch({ on, disabled, onChange }) {
  return (
    <span className="relative flex-shrink-0">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} onChange={e => onChange(e.target.checked)} className="peer absolute inset-0 z-10 w-full h-full opacity-0 cursor-pointer disabled:cursor-default" />
      <span aria-hidden="true" className={`block w-10 h-6 rounded-full p-0.5 transition-colors peer-focus-visible:ring-2 ring-primary-500 ring-offset-2 ${on ? 'bg-primary-600' : disabled ? 'bg-slate-200' : 'bg-slate-400'}`}><span className={`block w-5 h-5 bg-white rounded-full transition-transform ${on ? 'translate-x-4' : ''}`} /></span>
    </span>
  );
}

export function VideoOptions({ page, allowed, onVideo }) {
  const { video } = page;
  const { options } = video;
  const strict = video.own_player;
  const where = strict ? null : `Only for videos you upload${allowed?.vimeo ? ', and Vimeo videos of a paid account' : ''}`;
  const set = patch => {
    const next = { ...options, ...patch };
    onVideo(v => ({ ...v, options: next }));
    api.put(`/classpulse/pages/${page.id}/video`, { options: next }).catch(e => {
      onVideo(v => ({ ...v, options }));
      tell('The options weren’t saved', e.message);
    });
  };
  if (video.off) return null;
  return (
    <section className="card p-4">
      <h2 className="font-semibold text-slate-900 mb-3">Options for This Video</h2>
      <Row name="Watch Last Part Again" text="From the question before"><Switch on={options.again} onChange={again => set({ again })} /></Row>
      <h3 className="text-sm font-semibold text-slate-900 border-t border-slate-200 pt-4 pb-2 mt-1">When Students Watch at Their Own Pace</h3>
      <Row name="Show the Right Answer">
        <select value={options.show_right} onChange={e => set({ show_right: e.target.value })} className="input w-auto! max-w-44 flex-shrink-0">
          <option value="last_try">After the Last Try</option>
          <option value="end">After All Questions</option>
          <option value="never">Never</option>
        </select>
      </Row>
      <Row name="Limit Watching Again" text={where || 'Times for each question'} off={!strict}>
        <input type="number" min="1" max="20" placeholder="No limit" disabled={!strict || !options.again} value={options.again_limit ?? ''} onChange={e => set({ again_limit: e.target.value ? Number(e.target.value) : null })} className="input w-24! flex-shrink-0" />
      </Row>
      <Row name="Answer Needed to Go On" text={where} off={!strict}><Switch on={options.must_answer} disabled={!strict} onChange={v => set({ must_answer: v })} /></Row>
      <Row name="No Skipping Ahead" text={where} off={!strict}><Switch on={options.no_skip} disabled={!strict} onChange={v => set({ no_skip: v })} /></Row>
      {!options.must_answer && <p className="text-sm text-slate-600 border-t border-slate-200 pt-3">A student who plays on without an answer gets 0 for that question. They see a warning first, and can still answer until the lesson ends.</p>}
    </section>
  );
}
