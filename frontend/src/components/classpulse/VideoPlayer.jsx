import { useEffect, useImperativeHandle, useRef, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiFullscreen, mdiPause, mdiPlay, mdiVideoOffOutline, mdiVolumeHigh, mdiVolumeOff } from '@mdi/js';
import { clock } from '../../lib/useTimeLeft';

// A video from YouTube, Vimeo or this server, behind one set of controls.
// ref: { play(), pause(), seek(seconds), time() }. play() gives false when the browser
// wants a click on the page first.
// onAt(seconds) comes several times a second while it plays. lockedAt: this far can be
// watched, and no further. held: play does nothing now. Both only work with a player of
// our own (video.own_player), because YouTube and free Vimeo videos keep theirs.
export default function VideoPlayer({ ref, video, start = 0, marks = [], lockedAt = null, held = false, onAt, onPlaying, onEnded, onDuration }) {
  const box = useRef(null);
  const [from] = useState(start);
  const engine = useRef(null);
  const on = useRef({});
  const [state, setState] = useState({ at: start, duration: video.duration || 0, playing: false, ready: false, problem: null });
  useEffect(() => { on.current = { onAt, onPlaying, onEnded, onDuration }; });

  const known = useRef(video.duration || 0);
  const [report] = useState(() => ({
    at: (at, duration) => {
      setState(s => ({ ...s, at, duration: duration || s.duration }));
      if (duration && Math.abs(duration - known.current) > 1) { known.current = duration; on.current.onDuration?.(duration); }
      on.current.onAt?.(at);
    },
    playing: playing => { setState(s => ({ ...s, playing, problem: playing ? null : s.problem })); on.current.onPlaying?.(playing); },
    ended: () => { setState(s => ({ ...s, playing: false })); on.current.onPlaying?.(false); on.current.onEnded?.(); },
    ready: () => setState(s => ({ ...s, ready: true })),
    problem: problem => setState(s => ({ ...s, problem })),
  }));

  useImperativeHandle(ref, () => ({
    play: async () => (await engine.current?.play()) !== false,
    pause: () => engine.current?.pause(),
    seek: to => { engine.current?.seek(to); setState(s => ({ ...s, at: to })); },
    time: () => engine.current?.time() ?? 0,
  }), []);

  // A question is beside the video, so it can't stay full screen
  const full = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (box.current.requestFullscreen) box.current.requestFullscreen().catch(() => {});
    else box.current.querySelector('video')?.webkitEnterFullscreen?.(); // an iPhone
  };

  const Engine = { file: FileEngine, youtube: YouTubeEngine, vimeo: VimeoEngine }[video.kind];
  const { at, duration, playing, problem } = state;
  return (
    <div ref={box} className="bg-black flex flex-col rounded-xl overflow-hidden">
      <div className="relative w-full aspect-video min-h-50 flex-1">
        <Engine video={video} start={from} engine={engine} report={report} />
      </div>
      {video.own_player && (
        <Bar {...{ at, duration, playing, marks, held }} limit={lockedAt ?? duration} onFull={full} engine={engine}
          onToggle={() => (playing ? engine.current.pause() : engine.current.play())}
          onSeek={to => { engine.current.seek(to); report.at(to); }} />
      )}
      {problem && (
        <p role="alert" className="bg-white border-t border-slate-200 px-4 py-3 text-slate-900 flex items-start gap-2"><Icon path={mdiVideoOffOutline} size={0.9} className="flex-shrink-0" />{problem}</p>
      )}
    </div>
  );
}

const BUTTON = 'inline-flex items-center justify-center min-h-11 min-w-11 rounded-lg text-white hover:bg-white/15 disabled:opacity-40';
function Bar({ at, duration, playing, marks, limit, held, engine, onToggle, onSeek, onFull }) {
  const [quiet, setQuiet] = useState(false);
  const most = Math.max(0.1, duration);
  return (
    <div className="px-3 pt-2 pb-1 text-white">
      <div className="relative h-5 flex items-center">
        <input type="range" min="0" max={most} step="0.1" value={Math.min(at, most)} disabled={held} aria-label="Where the video is" aria-valuetext={clock(Math.floor(at))}
          onChange={e => onSeek(Math.min(Number(e.target.value), limit))} className="w-full accent-white cursor-pointer disabled:cursor-default" />
        {marks.map((m, i) => (
          <span key={i} aria-hidden="true" className={`absolute top-1/2 w-2.5 h-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-black pointer-events-none ${m.done ? 'bg-green-400' : 'bg-amber-400'}`}
            style={{ left: `calc(8px + (100% - 16px) * ${Math.min(1, (m.at ?? most) / most)})` }} />
        ))}
      </div>
      <div className="flex items-center gap-1">
        <button type="button" onClick={onToggle} disabled={held && !playing} aria-label={playing ? 'Pause' : 'Play'} className={BUTTON}><Icon path={playing ? mdiPause : mdiPlay} size={1.1} /></button>
        <button type="button" onClick={() => { engine.current.mute(!quiet); setQuiet(!quiet); }} aria-label={quiet ? 'Sound On' : 'Sound Off'} className={BUTTON}><Icon path={quiet ? mdiVolumeOff : mdiVolumeHigh} size={0.95} /></button>
        <span className="text-sm tabular-nums">{clock(Math.floor(at))} / {clock(Math.floor(duration))}</span>
        <button type="button" onClick={onFull} aria-label="Full Screen" className={`${BUTTON} ml-auto`}><Icon path={mdiFullscreen} size={1.05} /></button>
      </div>
    </div>
  );
}

function FileEngine({ video, start, engine, report }) {
  const tag = useRef(null);
  const [src] = useState(video.src); // its key changes twice a day, which would load it again
  useEffect(() => {
    const v = tag.current;
    engine.current = {
      play: () => v.play().then(() => true, () => false),
      pause: () => v.pause(),
      seek: to => { v.currentTime = to; },
      time: () => v.currentTime,
      mute: quiet => { v.muted = quiet; },
    };
    const timer = setInterval(() => { if (!v.paused) report.at(v.currentTime, v.duration || 0); }, 150);
    return () => clearInterval(timer);
  }, [engine, report]);
  return (
    <video ref={tag} src={src} playsInline preload="metadata" className="absolute inset-0 w-full h-full"
      onLoadedMetadata={e => { if (start) e.target.currentTime = start; report.ready(); report.at(start, e.target.duration); }}
      onPlaying={() => report.playing(true)} onPause={e => { report.at(e.target.currentTime); report.playing(false); }} onEnded={report.ended}
      onError={() => report.problem('This video can’t be played here. The file is gone, or this browser doesn’t know its format.')} />
  );
}

const YOUTUBE_PROBLEMS = { 2: 'This link isn’t right.', 100: 'This video isn’t on YouTube any more, or it is private.', blocked: 'YouTube is blocked or can’t be reached here.' };
function YouTubeEngine({ video, start, engine, report }) {
  const frame = useRef(null);
  const [src] = useState(() => `/youtube-player.html?id=${video.id}&start=${Math.floor(start)}`);
  useEffect(() => {
    let at = start, playing = false, ready = false, wanted = [];
    const send = message => { if (ready) frame.current?.contentWindow.postMessage(message, window.location.origin); else wanted.push(message); };
    engine.current = {
      // It doesn't say when the browser refuses, so see if it plays
      play: async () => {
        send({ do: 'play' });
        for (let i = 0; i < 20 && !playing; i++) await new Promise(r => { setTimeout(r, 200); });
        return playing;
      },
      pause: () => send({ do: 'pause' }),
      seek: to => { at = to; send({ do: 'seek', to }); },
      time: () => at,
    };
    const hear = ({ source, origin, data }) => {
      if (origin !== window.location.origin || source !== frame.current?.contentWindow || data?.source !== 'classguard-video') return;
      if (data.type === 'ready') { ready = true; wanted.forEach(send); wanted = []; report.ready(); }
      if (data.type === 'at') { at = data.at; report.at(data.at, data.duration); }
      if (data.type === 'playing' || data.type === 'paused') { playing = data.type === 'playing'; report.playing(playing); }
      if (data.type === 'ended') { playing = false; report.ended(); }
      if (data.type === 'error') report.problem(YOUTUBE_PROBLEMS[data.code] || 'The owner of this video doesn’t let other websites show it.');
    };
    window.addEventListener('message', hear);
    return () => window.removeEventListener('message', hear);
  }, [engine, report, start]);
  return <iframe ref={frame} src={src} title={video.title || 'Video'} allow="autoplay; fullscreen; encrypted-media; picture-in-picture" allowFullScreen className="absolute inset-0 w-full h-full border-0" />;
}

function VimeoEngine({ video, start, engine, report }) {
  const box = useRef(null);
  useEffect(() => {
    let player, off = false, playing = false, at = start;
    const problem = e => report.problem(['PrivacyError', 'PasswordError'].includes(e?.name) ? 'The owner of this video doesn’t let your ClassGuard address show it.' : 'This Vimeo video can’t be played here. It may be blocked, private or gone.');
    import('@vimeo/player').then(({ default: Player }) => {
      if (off) return;
      // Without cookies that follow someone (dnt). Its own controls only go away where
      // the owner's account allows it.
      const place = document.createElement('div');
      place.className = 'w-full h-full [&>iframe]:w-full [&>iframe]:h-full';
      box.current.replaceChildren(place);
      player = new Player(place, { url: video.hash ? `https://player.vimeo.com/video/${video.id}?h=${video.hash}` : `https://vimeo.com/${video.id}`, dnt: true, playsinline: true, controls: !video.own_player });
      player.on('timeupdate', e => { at = e.seconds; if (playing) report.at(e.seconds, e.duration); });
      player.on('playing', () => { playing = true; report.playing(true); });
      player.on('pause', () => { playing = false; report.playing(false); });
      player.on('seeked', e => { at = e.seconds; report.at(e.seconds, e.duration); });
      player.on('ended', () => { playing = false; report.ended(); });
      player.ready().then(async () => { if (start) await player.setCurrentTime(start); report.ready(); report.at(start, await player.getDuration()); }).catch(problem);
    }, problem);
    engine.current = {
      play: () => (player ? player.play().then(() => true, () => false) : false),
      pause: () => player?.pause().catch(() => {}),
      seek: to => { at = to; player?.setCurrentTime(to).catch(() => {}); },
      time: () => at,
      mute: quiet => player?.setMuted(quiet).catch(() => {}),
    };
    return () => { off = true; player?.destroy().catch(() => {}); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [video.id, video.hash, video.own_player]);
  return <div ref={box} className="absolute inset-0" />;
}

export const leaveFullScreen = () => {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  document.querySelectorAll('video').forEach(v => { if (v.webkitDisplayingFullscreen) v.webkitExitFullscreen?.(); });
};

// The next question the video should stop for: one that wasn't asked yet and is at or
// before this moment. Questions without a time come at the end (at: Infinity).
export const nextQuestion = (questions, handled, at) => questions.find(q => !handled(q) && (q.at_seconds ?? Infinity) <= at) || null;

// In place of a video that the school doesn't allow
export const VideoOff = ({ teacher }) => (
  <div className="rounded-xl bg-slate-100 border border-slate-300 px-4 py-8 text-center text-slate-800">
    <Icon path={mdiVideoOffOutline} size={1.6} className="mx-auto mb-2 text-slate-600" />
    <p className="font-semibold">{teacher ? 'Vimeo Is Turned Off' : 'This video can’t be shown.'}</p>
    <p className="text-sm text-slate-600 mt-1">{teacher ? 'This slide has a Vimeo video, and your school doesn’t allow Vimeo. Choose another video, or ask whoever runs ClassPulse Admin to turn it on.' : 'Tell your teacher.'}</p>
  </div>
);
