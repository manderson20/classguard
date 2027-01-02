import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import { useSocket } from '../../contexts/SocketContext';
import { Icon } from '@mdi/react';
import { mdiCheckCircleOutline, mdiHandBackRightOutline } from '@mdi/js';
import api from '../../lib/api';
import useInk from '../../lib/useInk';
import CardsPlayer from '../../components/classpulse/CardsPlayer';
import StudentSlide from '../../components/classpulse/StudentSlide';

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

// practice: the student's half of a practice run (PracticeSession.jsx), which gives the code.
// mine: on the My Lesson page, { name, switchLabel, onSwitch, onOver }.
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
  const [helpSending,    setHelpSending]    = useState(false);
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
        if (data.page) {
          setCurrentPage(prev => {
            if (!resetFirst && prev?.id === data.page.id) return { ...prev, ink: data.page.ink };
            return data.page;
          });
          const pre = {};
          for (const q of data.page.questions || []) {
            if (q.already_responded) pre[q.id] = true;
          }
          const changed = resetFirst || !currentPage || currentPage.id !== data.page.id;
          setSubmitted(prev => (changed ? pre : prev));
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
    socket.on('classpulse:session_ended', onSessionEnded);

    // Right away when the connection or the page is back, not at the next poll
    const shown = () => { if (!document.hidden) rereadPage(); };
    socket.on('connect', rereadPage);
    document.addEventListener('visibilitychange', shown);
    const poll = setInterval(rereadPage, 10_000);

    return () => {
      socket.off('classpulse:page_changed', onPageChanged);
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
      await api.post(`/classpulse/sessions/${session.id}/response`, payload);
      setSubmitted(prev => ({ ...prev, [payload.question_id]: true }));
      return true;
    } catch (e) {
      setSubmitError(e.message || 'Your answer wasn\'t sent. Try again.');
      return false;
    }
  }, [session]);

  const sendHelp = useCallback(() => {
    if (!socket || !session || helpSent) return;
    setHelpSending(true);
    socket.emit('classpulse:help_request', { sessionId: session.id });
    setTimeout(() => {
      setHelpSending(false);
      setHelpSent(true);
    }, 500);
  }, [socket, session, helpSent]);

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
    <div className={practice ? '' : 'min-h-screen bg-slate-100'}>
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
          </div>
          <div className="flex items-center gap-2 ml-3 flex-shrink-0">
            {mine ? (
              <>
                <span className="text-xl font-bold text-slate-900 truncate max-w-[40vw]">{mine.name}</span>
                <button type="button" onClick={mine.onSwitch} className="btn-secondary min-h-11">{mine.switchLabel}</button>
              </>
            ) : <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-600 bg-emerald-50 border border-emerald-200 rounded-full px-2.5 py-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              Live
            </span>}
          </div>
        </div>
      </div>

      <div className="px-3 sm:px-4 py-4 sm:py-6 space-y-4">
        {/* Waiting state */}
        {flashcards && joined && <CardsPlayer sessionId={session.id} onEnded={over} />}
        {!currentPage && !flashcards && (
          <div className="card p-8 text-center max-w-xl mx-auto">
                        <h2 className="text-base font-semibold text-slate-700 mb-1">Waiting for teacher…</h2>
            <p className="text-sm text-slate-400">Your teacher will start the first slide shortly.</p>
          </div>
        )}

        {currentPage && <StudentSlide key={currentPage.id} page={currentPage} ink={ink} submitted={submitted} onSubmit={submitResponse} />}

        {submitError && (
          <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-3 text-sm text-rose-700">
            {submitError}
          </div>
        )}

        {/* Help request */}
        {joined && (
          <div className="text-center">
            <button
              onClick={sendHelp}
              disabled={helpSent || helpSending}
              className="inline-flex items-center gap-2 min-h-11 text-sm font-medium text-slate-700 hover:text-slate-900 disabled:opacity-60"
            >
              <Icon path={mdiHandBackRightOutline} size={0.8} />
              {helpSent ? 'Your teacher knows' : helpSending ? 'Sending…' : 'Raise Hand for Help'}
            </button>
          </div>
        )}

        {/* In a class it opens by itself. Without one, a student beside them may need it. */}
        {!session.class_name && !mine && <div className="text-center pb-4">
          <p className="text-sm text-slate-600">
            Code: <span className="font-mono tracking-widest">{code?.toUpperCase()}</span>
          </p>
        </div>}
      </div>
    </div>
  );
}
