import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import { Icon } from '@mdi/react';
import { mdiArrowLeft, mdiArrowRight, mdiCheckCircleOutline, mdiHandBackRight, mdiHandBackRightOutline } from '@mdi/js';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import useInk from '../../lib/useInk';
import CardsPlayer from '../../components/classpulse/CardsPlayer';
import { dueText } from '../../components/classpulse/RunControls';
import { FEELINGS } from '../../lib/pulseKinds';
import StudentSlide from '../../components/classpulse/StudentSlide';

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

// practice: the student's half of a practice run (PracticeSession.jsx), which gives the code.
// mine: on the My Lesson page, { name, switchLabel, onSwitch, onOver, onBack }.
export default function StudentJoin({ code: given, practice, mine }) {
  const params = useParams();
  const code = given || params.code;
  const { user, loading: authLoading, login } = useAuth();
  const { socket } = useSocket();

  const [loading,        setLoading]        = useState(true);
  const [error,          setError]          = useState(null);
  const [session,        setSession]        = useState(null);
  const [joined,         setJoined]         = useState(false);
  const [currentPage,    setCurrentPage]    = useState(null);
  const [sessionEnded,   setSessionEnded]   = useState(false);
  const [submitted,      setSubmitted]      = useState({});  // { questionId: true }
  const [around,         setAround]         = useState({});   // what goes with every slide: check, slides, due_at, with_teacher
  const [drafts]                            = useState(() => new Map());
  const [helpSent,       setHelpSent]       = useState(false);
  const [submitError,    setSubmitError]    = useState(null);

  const heartbeatRef = useRef(null);

  // Step 0: silent sign-in via the ClassGuard extension. On a managed device
  // the extension already holds the student's JWT — ask its content script
  // for it (the service worker only answers this exact page on the
  // configured server origin), so students never see a sign-in prompt. On
  // devices without the extension nothing replies and the normal
  // sign-in card below still applies.
  useEffect(() => {
    if (authLoading || user) return;
    const onAuth = (e) => {
      if (e.source !== window || e.origin !== window.location.origin) return;
      if (e.data?.source !== 'classguard-extension' || e.data?.type !== 'classguard:pulse-auth') return;
      if (e.data.token) login(e.data.token).catch(() => {});
    };
    window.addEventListener('message', onAuth);
    window.dispatchEvent(new CustomEvent('classguard:request-pulse-auth'));
    return () => window.removeEventListener('message', onAuth);
  }, [authLoading, user, login]);

  // Step 1: fetch session info (no auth)
  useEffect(() => {
    if (authLoading) return;

    const BASE = import.meta.env.VITE_API_URL || '';
    fetch(`${BASE}/api/v1/classpulse/join/${code}`)
      .then(r => r.ok ? r.json() : r.json().then(e => Promise.reject(e)))
      .then(data => {
        if (data.session?.status !== 'active') {
          setError('This session has ended or is not active.');
          return;
        }
        setSession(data.session);
        if (data.currentPage) setCurrentPage(data.currentPage);
      })
      .catch(e => setError(e.error || 'Session not found.'))
      .finally(() => setLoading(false));
  }, [code, authLoading]);

  const take = ({ page: _page, ...rest }) => setAround(rest);

  // Step 2: join session once session is fetched and user is authenticated
  useEffect(() => {
    if (!session || !user || joined) return;

    api.post(`/classpulse/join/${code}`, {})
      .then(data => {
        setJoined(true);
        // Reload current page from the authoritative endpoint (includes already_responded)
        return api.get(`/classpulse/sessions/${data.session_id}/current`);
      })
      .then(data => {
        if (data.ended) { setSessionEnded(true); return; }
        take(data);
        if (data.page) {
          setCurrentPage(data.page);
          // Pre-mark questions the student already answered
          const preAnswered = {};
          for (const q of data.page.questions || []) {
            if (q.already_responded) preAnswered[q.id] = true;
          }
          setSubmitted(preAnswered);
        }
      })
      .catch(() => {});
  }, [session, user, joined, code]);

  // Step 3: socket room join + heartbeat
  useEffect(() => {
    if (!socket || !joined || !session) return;

    // Also after the connection was lost, as on an iPad that went to sleep
    const join = () => socket.emit('classpulse:join_session', session.id);
    join();
    socket.on('connect', join);

    heartbeatRef.current = setInterval(() => {
      socket.emit('classpulse:heartbeat', { sessionId: session.id });
    }, 30_000);

    return () => {
      clearInterval(heartbeatRef.current);
      socket.off('connect', join);
    };
  }, [socket, joined, session]);

  // Authoritative page refresh — used by the socket push handler AND a slow
  // poll below. The poll is the safety net: if the socket drops silently, a
  // student must still follow the teacher within a few seconds rather than
  // being stranded on a stale slide (teacher-paced sync is the contract).
  const refreshCurrent = useCallback((resetFirst = false) => {
    if (!session) return;
    api.get(`/classpulse/sessions/${session.id}/current`)
      .then(data => {
        if (data.ended) { setSessionEnded(true); return; }
        take(data);
        if (data.page) {
          setCurrentPage(prev => {
            // What they are answering stays as it is
            if (!resetFirst && prev?.id === data.page.id) {
              const { ink: written, run, questions, video } = data.page;
              const old = new Map(prev.questions.map(q => [q.id, q]));
              return { ...prev, ink: written, run, video: video && { ...video, ...(prev.video?.src && { src: prev.video.src }) }, questions: questions.map(q => {
                if (!old.has(q.id)) return q; // the video came to another question
                const { right, mine_right, result } = q;
                return { ...old.get(q.id), right, mine_right, result };
              }) };
            }
            return data.page;
          });
          const pre = {};
          for (const q of data.page.questions || []) {
            if (q.already_responded) pre[q.id] = true;
          }
          const changed = resetFirst || !currentPage || currentPage.id !== data.page.id;
          setSubmitted(prev => (changed ? pre : { ...prev, ...pre }));
          // New slide = fresh chance to raise a hand, however we got here
          // (socket push or poll fallback).
          if (changed) setHelpSent(false);
        }
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, currentPage?.id]);

  const rereadPage = useCallback(() => refreshCurrent(false), [refreshCurrent]);
  const [ink] = useInk(session?.id, currentPage?.id, currentPage?.ink, rereadPage);

  // Step 4: socket event listeners + poll fallback
  useEffect(() => {
    if (!socket || !joined) return;

    const onPageChanged = ({ page }) => {
      setCurrentPage(page);
      // Reset submission state for the new page's questions
      setSubmitted({});
      setHelpSent(false);
      // Fetch fresh to get already_responded per student
      refreshCurrent(true);
    };

    const onSessionEnded = () => setSessionEnded(true);

    socket.on('classpulse:page_changed', onPageChanged);
    socket.on('classpulse:run_changed', rereadPage);
    socket.on('classpulse:session_ended', onSessionEnded);

    // Right away when the connection or the page is back, not at the next poll
    const shown = () => { if (!document.hidden) rereadPage(); };
    socket.on('connect', rereadPage);
    document.addEventListener('visibilitychange', shown);
    const poll = setInterval(rereadPage, 10_000);

    return () => {
      socket.off('classpulse:page_changed', onPageChanged);
      socket.off('classpulse:run_changed', rereadPage);
      socket.off('classpulse:session_ended', onSessionEnded);
      socket.off('connect', rereadPage);
      document.removeEventListener('visibilitychange', shown);
      clearInterval(poll);
    };
  }, [socket, joined, session, refreshCurrent, rereadPage]);

  const over = useCallback(() => setSessionEnded(true), []);
  const onOver = mine?.onOver;
  useEffect(() => { if (onOver && (sessionEnded || error)) onOver(); }, [onOver, sessionEnded, error]);
  const flashcards = session?.kind === 'cards';

  const submitResponse = useCallback(async (payload) => {
    if (!session) return false;
    setSubmitError(null);
    try {
      const { result, right, rights } = await api.post(`/classpulse/sessions/${session.id}/response`, payload);
      // With a number of tries, they hear right away how it went
      if (result) setCurrentPage(p => ({ ...p, questions: p.questions.map(q => (q.id === payload.question_id ? { ...q, result, right, my_answer: { option_ids: [], ...payload } } : { ...q, ...rights?.[q.id] })) }));
      setSubmitted(prev => ({ ...prev, [payload.question_id]: true }));
      setAround(a => (a.slides ? { ...a, slides: a.slides.map(p => (p.id === currentPage?.id && !submitted[payload.question_id] ? { ...p, answered: p.answered + 1 } : p)) } : a));
      if (currentPage?.run?.ms_left || currentPage?.run?.closed) rereadPage(); // the right answer may be out already
      return { result };
    } catch (e) {
      setSubmitError(e.message || 'Your answer wasn\'t sent. Try again.');
      return false;
    }
  }, [session, submitted, currentPage, rereadPage]);

  const sendHelp = () => {
    if (!socket || helpSent) return;
    socket.emit('classpulse:help_request', { sessionId: session.id });
    setHelpSent(true);
  };

  const tap = feeling => {
    const next = around.check === feeling ? null : feeling;
    setAround(a => ({ ...a, check: next }));
    api.post(`/classpulse/sessions/${session.id}/check`, { feeling: next }).catch(rereadPage);
  };

  const goTo = async page => {
    const at = id => around.slides.findIndex(x => x.id === id);
    const open = at(page.id) > at(currentPage?.id) && (currentPage?.questions || []).some(q => q.settings?.required && !q.turned_off && !submitted[q.id]);
    if (open && !currentPage.run?.closed && !await ask({ title: 'A Required Question Is Still Open', text: 'Your teacher wants you to answer it. You can come back to this slide later.', action: 'Go On Anyway', danger: false })) return;
    setSubmitError(null);
    try {
      const data = await api.post(`/classpulse/sessions/${session.id}/my-slide`, { page_id: page.id });
      take(data);
      setSubmitted(Object.fromEntries(data.page.questions.filter(q => q.already_responded).map(q => [q.id, true])));
      setCurrentPage(data.page);
      window.scrollTo(0, 0);
    } catch { rereadPage(); }
  };

  // ---------------------------------------------------------------------------
  // Render states
  // ---------------------------------------------------------------------------

  if (authLoading || loading) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center">
        <div className="text-slate-400 text-sm">Loading…</div>
      </div>
    );
  }

  if (mine && (error || sessionEnded)) return null; // My Lesson says it

  if (error) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 max-w-sm w-full text-center">
                    <h1 className="text-lg font-bold text-slate-800 mb-2">Lesson Not Found</h1>
          <p className="text-sm text-slate-500">{error}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 max-w-sm w-full text-center">
                    <h1 className="text-lg font-bold text-slate-800 mb-2">Sign In to Join</h1>
          <p className="text-sm text-slate-500 mb-4">
            Sign in with your school account so your answers are recorded under your name.
          </p>
          {session && (
            <div className="bg-primary-50 rounded-xl p-3 text-sm text-primary-700 mb-4">
              <span className="font-semibold">{session.lesson_title || 'Untitled Lesson'}</span>
              {session.class_name ? `, ${session.class_name}` : ''}
            </div>
          )}
          <a
            href={`/login?next=${encodeURIComponent(`/pulse/${code}`)}`}
            className="block w-full py-3 rounded-xl bg-primary-600 text-white font-semibold hover:bg-primary-700 transition-colors"
          >
            Sign in
          </a>
        </div>
      </div>
    );
  }

  if (sessionEnded) {
    return (
      <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl shadow-lg p-8 max-w-sm w-full text-center">
          <Icon path={mdiCheckCircleOutline} size={2} className="text-green-600 mx-auto mb-3" />
          <h1 className="text-lg font-bold text-slate-800 mb-2">The Lesson Is Over</h1>
          <p className="text-sm text-slate-500">Thank you for your answers. You can close this tab.</p>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Main session view
  // ---------------------------------------------------------------------------

  return (
    <div className={`flex flex-col ${practice ? 'min-h-full' : 'min-h-dvh bg-slate-100'}`}>
      {/* Header */}
      <div className="bg-white border-b border-slate-200 sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="min-w-0">
            <p className="text-xs text-slate-400 font-medium truncate">
              {session.class_name || 'ClassPulse'}
            </p>
            <p className="text-sm font-semibold text-slate-700 truncate">
              {session.lesson_title || 'Live Session'}
            </p>
            {around.due_at && <p className="text-sm text-slate-600">Open until {dueText(around.due_at)}</p>}
          </div>
          <div className="flex items-center gap-2 ml-3 flex-shrink-0">
            {mine ? (
              <>
                <span className="text-xl font-bold text-slate-900 truncate max-w-[40vw]">{mine.name}</span>
                {mine.onBack && <button type="button" onClick={mine.onBack} className="btn-secondary min-h-11">Done for Now</button>}
                <button type="button" onClick={mine.onSwitch} className="btn-secondary min-h-11">{mine.switchLabel}</button>
              </>
            ) : <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>}
          </div>
        </div>
      </div>

      <div className="flex-1 px-3 sm:px-4 py-4 sm:py-6 space-y-4">
        {/* Waiting state */}
        {flashcards && joined && <CardsPlayer sessionId={session.id} onEnded={over} />}
        {!currentPage && !flashcards && (
          <div className="card p-8 text-center max-w-xl mx-auto">
                        <h2 className="text-base font-semibold text-slate-700 mb-1">Waiting for teacher…</h2>
            <p className="text-sm text-slate-400">Your teacher will start the first slide shortly.</p>
          </div>
        )}

        {currentPage && <StudentSlide key={currentPage.id} page={currentPage} ink={ink} submitted={submitted} drafts={drafts} sessionId={session.id} onSubmit={submitResponse} />}

        {submitError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
            {submitError}
          </div>
        )}

        {/* In a class it opens by itself. Without one, a student beside them may need it. */}
        {!session.class_name && !mine && <div className="text-center pb-4">
          <p className="text-sm text-slate-600">
            Code: <span className="font-mono tracking-widest">{code?.toUpperCase()}</span>
          </p>
        </div>}
      </div>

      {joined && (around.slides || around.with_teacher) && (
        <footer className="sticky bottom-0 z-10 bg-white border-t border-slate-200 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          {around.slides && <Slides slides={around.slides} open={currentPage?.id} onOpen={goTo} />}
          {around.with_teacher && (
            <div className="max-w-2xl mx-auto flex items-stretch gap-2">
              {FEELINGS.map(f => (
                <button key={f.value} type="button" aria-pressed={around.check === f.value} onClick={() => tap(f.value)}
                  className={`flex-1 min-h-12 inline-flex items-center justify-center gap-1.5 rounded-xl border-2 px-1 text-sm sm:text-base whitespace-nowrap font-semibold ${around.check === f.value ? 'border-primary-600 bg-primary-50 text-primary-900' : 'border-slate-200 text-slate-800'}`}>
                  <Icon path={f.icon} size={1} className={f.color} />{f.label}
                </button>
              ))}
              <button type="button" onClick={sendHelp} disabled={helpSent} title={helpSent ? 'Your teacher knows' : 'Raise your hand for help'} aria-label={helpSent ? 'Your teacher knows' : 'Raise your hand for help'}
                className={`min-w-12 min-h-12 inline-flex items-center justify-center gap-2 rounded-xl border-2 px-2 font-semibold ${helpSent ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-slate-200 text-slate-800'}`}>
                <Icon path={helpSent ? mdiHandBackRight : mdiHandBackRightOutline} size={1} /><span className="max-sm:hidden">{helpSent ? 'Your teacher knows' : 'Help'}</span>
              </button>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

// At their own pace: the way through the slides, and where questions are left
function Slides({ slides, open, onOpen }) {
  const at = Math.max(0, slides.findIndex(p => p.id === open));
  const left = slides.filter(p => p.answered < p.questions);
  const go = 'min-h-12 min-w-24 justify-center text-base!';
  return (
    <nav aria-label="Slides" className="max-w-2xl mx-auto flex items-center gap-3 mb-2">
      <button type="button" disabled={at === 0} onClick={() => onOpen(slides[at - 1])} className={`btn-secondary ${go}`}><Icon path={mdiArrowLeft} size={0.9} />Back</button>
      <div className="flex-1 min-w-0 text-center">
        <p className="font-semibold text-slate-900">{at + 1} of {slides.length}</p>
        {at === slides.length - 1 && left.length > 0
          ? <button type="button" onClick={() => onOpen(left[0])} className="min-h-11 text-sm font-medium text-primary-700 underline">Slide {slides.indexOf(left[0]) + 1} isn’t handed in yet</button>
          : !left.length && slides.some(p => p.questions) ? <p className="text-sm font-semibold text-green-700">All handed in</p>
            : <p className="text-sm text-slate-600">{slides.filter(p => p.questions && p.answered >= p.questions).length} of {slides.filter(p => p.questions).length} handed in</p>}
      </div>
      <button type="button" disabled={at === slides.length - 1} onClick={() => onOpen(slides[at + 1])} className={`btn-primary ${go}`}>Next<Icon path={mdiArrowRight} size={0.9} /></button>
    </nav>
  );
}
