import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useNavigate, Link } from 'react-router';
import { useSocket } from '../../contexts/SocketContext';
import { Icon } from '@mdi/react';
import { mdiAccountMultipleOutline, mdiCheck, mdiCheckCircleOutline, mdiClose, mdiLockOpenVariantOutline, mdiLockOutline, mdiPencil } from '@mdi/js';
import api from '../../lib/api';
import useInk from '../../lib/useInk';
import { ask, tell } from '../../lib/ask';
import { accessOf, NAMES, shown, toSend } from '../../lib/lessonAccess';
import Modal from '../../components/Modal';
import JoinCode from '../../components/classpulse/JoinCode';
import LessonAccess from '../../components/classpulse/LessonAccess';
import { kindLabel, ON_SLIDE } from '../../lib/pulseKinds';
import { HelpLink } from '../../components/page/PageHeader';
import Choice from '../../components/page/Choice';
import { AnswerButtons, NumberBars, SlideAnswers } from '../../components/classpulse/AnswerViews';
import { CardsBoard } from '../../components/classpulse/CardsBoard';
import { AnswerControls, ClassTools, dueText, OwnPace, PaceModal } from '../../components/classpulse/RunControls';
import { VideoControls } from '../../components/classpulse/ClassVideo';
import { VideoOff } from '../../components/classpulse/VideoPlayer';
import { DrawAnswer } from '../../components/classpulse/SlideAnswers';
import SlideExtras from '../../components/classpulse/SlideExtras';
import SlideBox, { Drawing, useSlidePicture } from '../../components/classpulse/SlideBox';

const ICON_BUTTON = 'inline-flex items-center justify-center rounded-lg p-1.5 -m-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900 flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

// ---------------------------------------------------------------------------
// Pulse Score Gauge (SVG arc, no library needed)
// ---------------------------------------------------------------------------
const GAUGE_CX = 100, GAUGE_CY = 105, GAUGE_R = 72;
const GAUGE_START = 225, GAUGE_SWEEP = 270;

function polarXY(cx, cy, r, deg) {
  const rad = (deg - 90) * (Math.PI / 180);
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function arcPath(cx, cy, r, fromDeg, toDeg) {
  const s = polarXY(cx, cy, r, fromDeg);
  const e = polarXY(cx, cy, r, toDeg);
  const large = toDeg - fromDeg > 180 ? 1 : 0;
  return `M ${s.x.toFixed(2)} ${s.y.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${e.x.toFixed(2)} ${e.y.toFixed(2)}`;
}

function scoreColor(score) {
  if (score >= 80) return '#10b981'; // emerald
  if (score >= 60) return '#f59e0b'; // amber
  if (score >= 40) return '#f97316'; // orange
  return '#ef4444';                  // red
}

function scoreLabel(score) {
  if (score >= 80) return 'Class is Engaged';
  if (score >= 60) return 'Some Confusion';
  if (score >= 40) return 'Losing Momentum';
  return 'Needs Attention';
}

function PulseGauge({ score, participation, comprehension, focus }) {
  const endDeg = GAUGE_START + Math.max(1, (score / 100) * GAUGE_SWEEP);
  const bgEnd  = GAUGE_START + GAUGE_SWEEP;
  const color  = scoreColor(score);

  return (
    <div className="flex flex-col items-center">
      <svg viewBox="10 20 180 148" className="w-40">
        {/* Background arc */}
        <path
          d={arcPath(GAUGE_CX, GAUGE_CY, GAUGE_R, GAUGE_START, bgEnd)}
          fill="none" stroke="#e2e8f0" strokeWidth="14" strokeLinecap="round"
        />
        {/* Score arc */}
        <path
          d={arcPath(GAUGE_CX, GAUGE_CY, GAUGE_R, GAUGE_START, endDeg)}
          fill="none" stroke={color} strokeWidth="14" strokeLinecap="round"
          style={{ transition: 'all 0.6s ease' }}
        />
        {/* Score text */}
        <text x={GAUGE_CX} y={GAUGE_CY + 8} textAnchor="middle"
          fontSize="30" fontWeight="700" fill={color}>
          {score}
        </text>
        <text x={GAUGE_CX} y={GAUGE_CY + 26} textAnchor="middle"
          fontSize="10.5" fill="#64748b">
          {scoreLabel(score)}
        </text>
      </svg>
      {/* Sub-scores */}
      <div className="flex gap-3 text-center mt-1">
        {[
          { label: 'Participation', value: participation },
          { label: 'Comprehension', value: comprehension },
          { label: 'Focus', value: focus },
        ].map(s => (
          <div key={s.label}>
            <p className="text-sm font-bold text-slate-800">{s.value}%</p>
            <p className="text-xs text-slate-500">{s.label}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// MC bar chart
// ---------------------------------------------------------------------------
function McBarChart({ options, totalResponses }) {
  const max = Math.max(...options.map(o => o.count), 1);
  return (
    <div className="space-y-2 mt-2">
      {options.map(opt => {
        return (
          <div key={opt.id}>
            <div className="flex items-center justify-between mb-0.5">
              <span className={`text-sm font-medium flex-1 mr-2 ${opt.is_correct ? 'text-emerald-700' : 'text-slate-600'}`}>
                {opt.text}{opt.is_correct && <Icon path={mdiCheck} size={0.7} className="inline ml-1" title="Correct" />}
              </span>
              <span className="text-sm font-semibold text-slate-700 flex-shrink-0">{opt.count}</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-500 ${opt.is_correct ? 'bg-emerald-400' : 'bg-primary-400'}`}
                style={{ width: `${(opt.count / max) * 100}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Response feed (short answer / exit ticket)
// ---------------------------------------------------------------------------
function ResponseFeed({ responses, ...buttons }) {
  return (
    <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
      {responses.length === 0 && (
        <p className="text-sm text-slate-500 text-center py-4">No responses yet</p>
      )}
      {responses.map((r, i) => (
        <div key={r.id || i} className={`flex items-start gap-3 text-sm px-3 py-2 rounded-lg border ${r.is_flagged ? 'border-amber-300 bg-amber-50' : 'border-slate-200 bg-slate-50'}`}>
          <span className="text-slate-500">#{r.anonymousOrder}</span>
          <p className="text-slate-800 flex-1 min-w-0 break-words">{r.text_value}</p>
          {r.id && <AnswerButtons answer={r} {...buttons} />}
        </div>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Question aggregate panel
// ---------------------------------------------------------------------------
function QuestionPanel({ agg, liveResponses, joinedCount, picture, session, onBoardChange, onShow }) {
  const { question, responses: restResponses, hidden = [], aggregate } = agg;
  const onBoard = session.board_question_ids?.includes(question.id);
  const flipped = session.flipped_question_ids?.includes(question.id) || false;

  // Merge REST responses with any live socket responses that arrived since the last poll.
  // Socket payloads use camelCase (studentId/textValue) while REST rows use
  // snake_case — normalize the live rows so the feed below can render either.
  const allLive = liveResponses[question.id] || [];
  const knownStudentIds = new Set(restResponses.map(r => r.student_id));
  const newLive = allLive
    .filter(r => !r.isHidden && !knownStudentIds.has(r.studentId))
    .map((r, i) => ({
      ...r,
      student_id:     r.studentId,
      text_value:     r.textValue,
      option_ids:     r.optionIds,
      anonymousOrder: restResponses.length + i + 1,
    }));
  const merged   = [...restResponses, ...newLive];
  const total    = merged.length;

  // For MC: merge tally with live socket option hits
  let displayOptions = aggregate?.options || [];
  if (aggregate?.type === 'tally' && newLive.length > 0) {
    const liveTally = {};
    for (const r of newLive) {
      for (const oid of (r.optionIds || [])) {
        liveTally[oid] = (liveTally[oid] || 0) + 1;
      }
    }
    displayOptions = displayOptions.map(o => ({
      ...o,
      count: o.count + (liveTally[o.id] || 0),
    }));
  }

  const [flagging, setFlagging] = useState({});
  const [hiding,   setHiding]   = useState({});

  const handleFlag = useCallback(async (resp) => {
    if (flagging[resp.id]) return;
    setFlagging(f => ({ ...f, [resp.id]: true }));
    try {
      if (resp.is_flagged) await api.delete(`/classpulse/responses/${resp.id}/flag`);
      else                 await api.post(`/classpulse/responses/${resp.id}/flag`, {});
      // The server then tells this page to read the answers again
    } catch (e) { tell('The answer wasn\'t flagged', e.message); }
    setFlagging(f => ({ ...f, [resp.id]: false }));
  }, [flagging]);

  const handleHide = useCallback(async (resp) => {
    if (hiding[resp.id]) return;
    setHiding(h => ({ ...h, [resp.id]: true }));
    try {
      await api.post(`/classpulse/responses/${resp.id}/hide`, {});
    } catch (e) { tell('The answer wasn\'t changed', e.message); }
    setHiding(h => ({ ...h, [resp.id]: false }));
  }, [hiding]);

  const buttons = { onFlag: handleFlag, onHide: handleHide, onShow, shown: session.shown_response_id };
  const onSlide = ['draw', 'drag'].includes(aggregate?.type);
  const together = (aggregate?.type === 'drag') !== flipped;

  return (
    <section className="card p-5 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="text-sm text-slate-500">
            {kindLabel(question.type)}
          </span>
          <p className="font-semibold text-slate-900 mt-0.5 leading-snug">{question.prompt}</p>
        </div>
        <span className="text-sm font-bold text-slate-700 bg-slate-100 rounded-full px-3 py-0.5 flex-shrink-0">
          {total}{joinedCount > 0 ? `/${joinedCount}` : ''}{' '}
          <span className="font-normal text-slate-600">responded</span>
        </span>
      </div>

      {(aggregate?.type === 'tally') && (
        <McBarChart options={displayOptions} totalResponses={total} />
      )}

      {(aggregate?.type === 'list') && (
        <ResponseFeed responses={merged} {...buttons} />
      )}

      {aggregate?.type === 'number' && <NumberBars answers={restResponses} showRight />}

      {question.right && <p className="text-sm text-slate-600">Right answer: <strong className="text-green-700">{question.right.text}</strong></p>}

      {onSlide && restResponses.length > 0 && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <Choice label="Show the answers" options={[[false, 'Side by Side'], [true, 'On One Slide']]} value={together} onChange={next => next !== together && onBoardChange(question.id, { flipped: !flipped })} />
            {aggregate.type === 'draw' && <button type="button" onClick={() => onBoardChange(question.id, { show: !onBoard })} className={onBoard ? 'btn-secondary' : 'btn-primary'}>{onBoard ? 'Take off the Class Screen' : 'Show on the Class Screen'}</button>}
            {aggregate.type === 'draw' && <p className="text-sm text-slate-600 basis-full">{onBoard ? 'The class screen shows these drawings, without names.' : 'Only you see these. Hide any you don\'t want on the class screen first.'}</p>}
          </div>
          <SlideAnswers answers={restResponses} picture={picture} markers={question.settings?.markers} together={together} nameOf={a => a.student_name} actions={a => <AnswerButtons answer={a} {...buttons} />} />
        </>
      )}

      {hidden.length > 0 && (
        <details>
          <summary className="text-sm font-medium text-slate-700 cursor-pointer select-none pointer-coarse:py-3">Hidden from the Class ({hidden.length})</summary>
          <div className="mt-2 opacity-80">
            {onSlide
              ? <SlideAnswers answers={hidden} picture={picture} markers={question.settings?.markers} nameOf={a => a.student_name} actions={a => <AnswerButtons answer={a} hidden onHide={handleHide} />} />
              : hidden.map(a => (
                <div key={a.id} className="flex items-center justify-between gap-3 text-sm py-1.5">
                  <span className="min-w-0 break-words">{a.text_value ?? a.numeric_value ?? a.student_name}</span><AnswerButtons answer={a} hidden onHide={handleHide} />
                </div>
              ))}
          </div>
        </details>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
function timeSince(ts, now) {
  const diff = Math.round((now - ts) / 1000);
  if (diff < 60) return `${diff}s ago`;
  return `${Math.round(diff / 60)}m ago`;
}

function StudentRow({ name, dot, note, count, onBringBack }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      <span className={`w-2 h-2 mt-1.5 rounded-full flex-shrink-0 ${dot}`} />
      <span className="min-w-0 flex-1">
        <span className="block text-slate-800 truncate">{name}</span>
        {note && <span className="block text-slate-600 line-clamp-2 break-words" title={note}>{note}</span>}
      </span>
      {count && <span className="text-slate-600 whitespace-nowrap">{count}</span>}
      {onBringBack && <button type="button" onClick={onBringBack} aria-label={`Bring back ${name}`} className="font-medium text-primary-700 hover:underline flex-shrink-0 pointer-coarse:min-h-11">Bring Back</button>}
    </li>
  );
}

// What students can use besides the lesson, changed while it goes on.
function ChangeAccess({ session, onClose, onDone }) {
  const [value, setValue] = useState(() => shown({ access: accessOf(session), websites: session.websites }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const save = () => {
    setSaving(true);
    api.put(`/classpulse/sessions/${session.id}/access`, toSend(value)).then(onDone).catch((e) => { setError(e.message); setSaving(false); });
  };
  return (
    <Modal title="Change What Students Can Use" onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary" disabled={saving}>Cancel</button>
        <button type="button" onClick={save} className="btn-primary" disabled={saving}>{saving ? 'Changing…' : 'Change'}</button>
      </>
    )}>
      <LessonAccess value={value} onChange={setValue} inClass={!!session.lesson_session_id} />
      {error && <p role="alert" className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------
// practice: the teacher's half of a practice run (PracticeSession.jsx), which gives the id.
export default function TeachSession({ sessionId: given, practice }) {
  const params = useParams();
  const sessionId = given || params.id;
  const navigate          = useNavigate();
  const { socket }        = useSocket();

  const [dashboard,     setDashboard]     = useState(null);
  const [pulseScore,    setPulseScore]    = useState(null);
  const [liveResponses, setLiveResponses] = useState({});  // { questionId: [response, ...] }
  const [helpRequests,  setHelpRequests]  = useState([]);
  const [offTaskAlerts, setOffTask]       = useState([]);
  const [liveJoined,    setLiveJoined]    = useState([]);   // names that joined via socket
  const [sessionEnded,  setSessionEnded]  = useState(false);
  const [loading,       setLoading]       = useState(true);
  const [error,         setError]         = useState(null);
  const [navigating,    setNavigating]    = useState(false);
  const [ending,        setEnding]        = useState(false);
  const [asking,        setAsking]        = useState(null); // 'access' or 'code'
  const [elsewhere,     setElsewhere]     = useState({});   // { studentId: { title, url } }
  const [now,           setNow]           = useState(Date.now());
  const [pacing,        setPacing]        = useState(false);

  const pollRef = useRef(null);

  // Relative-time ticker for "X ago" labels
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 10_000);
    return () => clearInterval(t);
  }, []);

  // Fetch full dashboard state (also used for periodic refresh)
  const fetchDashboard = useCallback(async () => {
    try {
      const data = await api.get(`/classpulse/sessions/${sessionId}/dashboard`);
      setDashboard(data);
      // REST is authoritative (server upserts before emitting) — clearing the
      // live-socket cache here means a hidden response can't linger merged in.
      setLiveResponses({});
      setPulseScore(data.pulseScore);
      setElsewhere(data.elsewhere);
      if (data.session?.status === 'ended') setSessionEnded(true);
      setError(null);
    } catch (e) {
      setError(e.message || 'Failed to load session');
    } finally {
      setLoading(false);
    }
  }, [sessionId]);

  // Initial load + polling every 30 s
  useEffect(() => {
    fetchDashboard();
    pollRef.current = setInterval(fetchDashboard, 30_000);
    return () => clearInterval(pollRef.current);
  }, [fetchDashboard]);

  // Socket: join dashboard room + event listeners
  useEffect(() => {
    if (!socket || !sessionId) return;

    // Also after the connection was lost, as on an iPad that went to sleep
    const join = () => socket.emit('classpulse:join_dashboard', sessionId);
    const back = () => { join(); fetchDashboard(); };
    join();
    socket.on('connect', back);

    const onResponse = (payload) => {
      setLiveResponses(prev => {
        const existing = prev[payload.questionId] || [];
        // Deduplicate by studentId (last response wins — backend upserts)
        const filtered = existing.filter(r => r.studentId !== payload.studentId);
        return {
          ...prev,
          [payload.questionId]: [...filtered, payload],
        };
      });
    };

    // Drawings, markers, numbers and the id that the buttons need don't come along
    // with the message, so read them, at most once a second.
    let soon = null;
    const readSoon = () => { soon ||= setTimeout(() => { soon = null; fetchDashboard(); }, 1000); };
    const onAnswer = payload => { onResponse(payload); readSoon(); };

    const onPulseScore = (score) => setPulseScore(score);

    const onStudentJoined = ({ studentId, studentName, ts }) => {
      setLiveJoined(prev => {
        if (prev.some(s => s.studentId === studentId)) return prev;
        return [...prev, { studentId, studentName, ts }];
      });
      // The presence list and "N joined" header both come from the REST
      // dashboard — without this refetch a join wouldn't show for up to 30 s,
      // exactly while the teacher is watching the class file in.
      fetchDashboard();
    };

    const onHelpRequest = (payload) => {
      setHelpRequests(prev => [{ ...payload, ts: payload.ts || Date.now() }, ...prev].slice(0, 20));
    };

    const onOffTask = (payload) => {
      setOffTask(prev => [{ ...payload, ts: Date.now() }, ...prev].slice(0, 20));
    };

    const onPageChanged = () => {
      // Clear live responses for the new page; re-fetch dashboard
      setLiveResponses({});
      fetchDashboard();
    };

    const onWhere = ({ studentId, page }) => setElsewhere(({ [studentId]: _, ...rest }) => (page ? { ...rest, [studentId]: page } : rest));
    const onSessionEnded = () => setSessionEnded(true);

    socket.on('classpulse:response',       onAnswer);
    socket.on('classpulse:answers_changed', fetchDashboard);
    socket.on('classpulse:cards_changed', readSoon);
    socket.on('classpulse:check_changed', readSoon);
    socket.on('classpulse:run_changed', fetchDashboard);
    socket.on('classpulse:cards_step', fetchDashboard);
    socket.on('classpulse:pulse_score',    onPulseScore);
    socket.on('classpulse:student_joined', onStudentJoined);
    socket.on('classpulse:help_request',   onHelpRequest);
    socket.on('classpulse:off_task_alert', onOffTask);
    socket.on('classpulse:page_changed',   onPageChanged);
    socket.on('classpulse:lock_changed',   fetchDashboard);
    socket.on('classpulse:where',          onWhere);
    socket.on('classpulse:session_ended',  onSessionEnded);

    return () => {
      clearTimeout(soon);
      socket.off('connect', back);
      socket.off('classpulse:response',       onAnswer);
      socket.off('classpulse:answers_changed', fetchDashboard);
      socket.off('classpulse:cards_changed', readSoon);
      socket.off('classpulse:check_changed', readSoon);
      socket.off('classpulse:run_changed', fetchDashboard);
      socket.off('classpulse:cards_step', fetchDashboard);
      socket.off('classpulse:pulse_score',    onPulseScore);
      socket.off('classpulse:student_joined', onStudentJoined);
      socket.off('classpulse:help_request',   onHelpRequest);
      socket.off('classpulse:off_task_alert', onOffTask);
      socket.off('classpulse:page_changed',   onPageChanged);
      socket.off('classpulse:lock_changed',   fetchDashboard);
      socket.off('classpulse:where',          onWhere);
      socket.off('classpulse:session_ended',  onSessionEnded);
      socket.emit('classpulse:leave_dashboard', sessionId);
    };
  }, [socket, sessionId, fetchDashboard]);

  const navigate_ = useCallback(async (dir) => {
    if (navigating) return;
    setNavigating(true);
    try {
      await api.post(`/classpulse/sessions/${sessionId}/${dir}`, {});
      setLiveResponses({});
      await fetchDashboard();
    } catch {}
    setNavigating(false);
  }, [navigating, sessionId, fetchDashboard]);

  const goTo = async (pageId) => {
    if (pageId === session?.current_page_id || navigating) return;
    setNavigating(true);
    try {
      await api.post(`/classpulse/sessions/${sessionId}/goto`, { page_id: pageId });
      setLiveResponses({});
      await fetchDashboard();
    } catch {}
    setNavigating(false);
  };

  const endSession = useCallback(async () => {
    if (!await ask({ title: 'End this lesson?', text: 'Students can’t answer any more. You can see the results afterwards.', action: 'End Lesson' })) return;
    setEnding(true);
    try {
      await api.post(`/classpulse/sessions/${sessionId}/end`, {});
      setSessionEnded(true);
    } catch {
      setEnding(false);
    }
  }, [sessionId]);

  const setOnBoard = useCallback(async (questionId, change) => {
    await api.post(`/classpulse/sessions/${sessionId}/board`, { question_id: questionId, ...change }).catch(e => tell('The class screen wasn\'t changed', e.message));
    fetchDashboard();
  }, [sessionId, fetchDashboard]);

  const showAnswer = useCallback(async id => {
    await api.post(`/classpulse/sessions/${sessionId}/show-answer`, { response_id: id }).catch(e => tell('The class screen wasn\'t changed', e.message));
    fetchDashboard();
  }, [sessionId, fetchDashboard]);

  const [opened, setOpened] = useState(null);
  const bringBack = studentId => api.post(`/classpulse/sessions/${sessionId}/open-again`, studentId ? { student_id: studentId } : {})
    .then((r) => {
      if (!studentId) setOpened(r.students);
      else if (!r.students) tell('The lesson wasn’t opened', 'This student is offline, or in a test, the Penalty Box or another class.');
    }).catch(e => tell('The lesson wasn’t opened', e.message));

  const openPage = dashboard?.pages?.find(p => p.id === dashboard.session?.current_page_id);
  const slidePicture = useSlidePicture(openPage);
  const [ink, write] = useInk(sessionId, openPage?.id, dashboard?.ink, fetchDashboard);
  const [writing, setWriting] = useState(false);

  const dismissHelp = (idx) =>
    setHelpRequests(prev => prev.filter((_, i) => i !== idx));

  const dismissOffTask = (idx) =>
    setOffTask(prev => prev.filter((_, i) => i !== idx));

  // ---------------------------------------------------------------------------
  // Loading / error / ended states
  // ---------------------------------------------------------------------------

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] p-4">
        <div className="text-slate-400 text-sm">Loading session…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] p-4">
        <div className="text-center">
          <p className="text-red-700 font-medium mb-3">{error}</p>
          <button onClick={() => navigate('/classpulse')} className="btn-secondary">
            Back to ClassPulse
          </button>
        </div>
      </div>
    );
  }

  if (sessionEnded) {
    return (
      <div className="flex items-center justify-center min-h-[70vh] p-4">
        <div className="card p-8 max-w-sm w-full text-center">
          <Icon path={mdiCheckCircleOutline} size={2} className="text-green-600 mx-auto mb-3" />
          <h1 className="text-xl font-bold text-slate-800 mb-2">The Lesson Is Over</h1>
          {pulseScore && (
            <p className="text-sm text-slate-500 mb-1">
              Final Pulse Score: <span className="font-bold" style={{ color: scoreColor(pulseScore.score) }}>{pulseScore.score}</span>
            </p>
          )}
          <p className="text-sm text-slate-500 mb-6">The answers are saved.</p>
          <div className="flex flex-col gap-3">
            <button
              onClick={() => navigate(`/classpulse/sessions/${sessionId}/results`)}
              className="btn-primary w-full justify-center"
            >
              View Results
            </button>
            {dashboard?.session?.class_id && (
              <button
                onClick={() => navigate(`/classes/${dashboard.session.class_id}/lesson`)}
                className="btn-secondary w-full justify-center"
              >
                Back to Class
              </button>
            )}
            <div className="flex gap-3">
              <button onClick={() => navigate('/classpulse/lessons')} className="btn-secondary flex-1 justify-center">
                Lesson Library
              </button>
              <button onClick={() => navigate('/classpulse')} className="btn-secondary flex-1 justify-center">
                ClassPulse Hub
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // Derive display values
  // ---------------------------------------------------------------------------
  const { session, students, absent, pages, questionAggregates: all, cards, run, checks, progress, video, video_run: videoRun } = dashboard || {};
  const ownPace = session?.mode === 'student_paced';
  // In a video that the class watches together: the open question first, then those before it
  const filmed = !!video && !ownPace;
  const order = id => (id === videoRun.question_id ? 0 : 1);
  const questionAggregates = filmed ? all.filter(a => a.question.id === videoRun.question_id || a.total_responses > 0).sort((a, b) => order(a.question.id) - order(b.question.id)) : all;
  const pulse = pulseScore || { score: 0, participation: 0, comprehension: 0, focus: 100 };

  const currentPageIdx = pages?.findIndex(p => p.id === session?.current_page_id) ?? -1;
  const currentPage    = pages?.[currentPageIdx] ?? null;
  const atStart        = currentPageIdx <= 0;
  const atEnd          = currentPageIdx >= (pages?.length ?? 0) - 1;

  const PRESENCE_TIMEOUT_MS = 90_000;
  const activeStudents     = students?.filter(s => now - new Date(s.last_seen_at).getTime() < PRESENCE_TIMEOUT_MS) ?? [];
  const disconnectedStudents = students?.filter(s => now - new Date(s.last_seen_at).getTime() >= PRESENCE_TIMEOUT_MS) ?? [];
  const studentCount       = activeStudents.length;

  const access = accessOf(session);
  const opensByItself = !!session?.lesson_session_id;
  const sheet = { picture: currentPage?.image_url ? slidePicture : null, alt: currentPage?.title || 'Slide' };

  return (
    <div className={`flex flex-col ${practice ? 'h-full overflow-y-auto' : 'md:h-[calc(100%+5rem)] md:-mb-20 md:overflow-hidden'}`}>

      {asking === 'access' && <ChangeAccess session={session} onClose={() => setAsking(null)} onDone={() => { setAsking(null); setOffTask([]); fetchDashboard(); }} />}
      {asking === 'code' && (
        <Modal title="Let Someone Else Join" onClose={() => setAsking(null)}>
          <p className="text-sm text-slate-700 mb-4">For an iPad, or a device without ClassGuard.</p>
          <JoinCode code={session.join_code} />
        </Modal>
      )}

      {/* ── Header ───────────────────────────────────────────────────────── */}
      <header className="bg-white border-b border-slate-200 px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-3 flex-shrink-0">
        <div className="min-w-0 flex-1 max-xl:basis-full">
          {/* Way back to the live class view this lesson was launched from */}
          {session?.class_id && (
            <Link
              to={`/classes/${session.class_id}/lesson`}
              className="text-sm text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11"
              title="Back to the live class. This lesson keeps running."
            >
              ← Class
            </Link>
          )}
          <h1 className="text-lg font-bold text-slate-900 truncate leading-tight">{session?.lesson_title || 'Live Session'}</h1>
          <p className="text-sm text-slate-500">
            {practice ? 'Made-up class' : session?.class_name || 'No class'} ·{' '}
            <span className="inline-flex items-center gap-1.5 font-medium text-green-700">
              <span className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />{studentCount} joined
            </span>
          </p>
        </div>

        {!practice && !session?.class_id && <div className="flex items-center gap-2 bg-primary-50 border border-primary-200 rounded-lg px-3 py-1.5 text-primary-700">
          <span className="text-sm">Code</span>
          <span className="font-mono font-bold tracking-widest text-lg leading-tight">{session?.join_code?.toUpperCase()}</span>
        </div>}

        {!practice && <HelpLink />}
        {/* Classroom display screen view: anonymous live results for the board */}
        <button type="button" className="btn-secondary"
          onClick={() => window.open(`/classpulse/sessions/${sessionId}/present`, '_blank', 'noopener')}
          title="Open the results screen for the classroom display screen">
          Show to Class
        </button>
        {!(practice && cards) && <button type="button" onClick={() => setPacing(true)} className="btn-secondary">
          <Icon path={mdiAccountMultipleOutline} size={0.8} />{session?.due_at ? `Until ${dueText(session.due_at)}` : ownPace && !cards ? 'Own Pace' : 'Pace'}
        </button>}
        {!practice && !session?.due_at && <button type="button" onClick={() => setAsking('access')} title="Choose what students can use besides the lesson"
          className={access === 'tab' ? 'btn-secondary' : 'btn bg-amber-50 border border-amber-300 text-amber-800 hover:bg-amber-100'}>
          <Icon path={access === 'tab' ? mdiLockOpenVariantOutline : mdiLockOutline} size={0.7} />{NAMES[access]}
        </button>}
        {!practice && <button type="button" onClick={endSession} disabled={ending} className="btn-danger">{ending ? 'Ending…' : 'End Lesson'}</button>}
      </header>

      {/* ── Body ─────────────────────────────────────────────────────────── */}
      <div className="flex flex-1 max-md:flex-col-reverse md:overflow-hidden">

        {/* Left panel. A practice run has no room for it beside the student's view. */}
        {!practice && <aside className="md:w-64 flex-shrink-0 bg-white md:border-r border-slate-200 md:overflow-y-auto divide-y divide-slate-100">

            {/* Pulse gauge — neutral placeholder until someone joins, so the
                teacher isn't greeted by an alarming red 0 on an empty room */}
            {!cards && <div className="p-4 flex flex-col items-center">
              <p className="text-sm font-semibold text-slate-900 mb-2">Pulse Score</p>
              {studentCount === 0 || (currentPage && questionAggregates?.length === 0) ? (
                <div className="h-32 flex flex-col items-center justify-center text-center">
                  <span className="text-3xl font-bold text-slate-300">—</span>
                  <span className="text-xs text-slate-500 mt-1">
                    {studentCount === 0
                      ? 'Waiting for students to join'
                      : 'No question on this slide'}
                  </span>
                </div>
              ) : (
                <PulseGauge
                  score={pulse.score}
                  participation={pulse.participation}
                  comprehension={pulse.comprehension}
                  focus={pulse.focus}
                />
              )}
            </div>}

            {/* Students */}
            <div className="p-4">
              <p className="text-sm font-semibold text-slate-900 mb-2">
                In the Lesson ({studentCount}{disconnectedStudents.length > 0 ? `, ${disconnectedStudents.length} away` : ''})
              </p>
              <ul className="space-y-2 max-h-72 overflow-y-auto">
                {activeStudents.length === 0 && liveJoined.length === 0 && <li className="text-sm text-slate-500">Waiting for students…</li>}
                {[...activeStudents, ...disconnectedStudents].map(s => {
                  const away = disconnectedStudents.includes(s), page = elsewhere[s.student_id];
                  return (
                    <StudentRow key={s.student_id} name={s.full_name || s.email} dot={page ? 'bg-amber-500' : away ? 'bg-slate-300' : 'bg-green-500'}
                      note={page ? `On another tab: ${page.title || page.url}` : away && 'Away'}
                      count={cards && `${cards.known_by[s.student_id] || 0} of ${cards.list.length}`}
                      onBringBack={opensByItself && page && (() => bringBack(s.student_id))} />
                  );
                })}
              </ul>
            </div>

            {/* Students of the class who didn't open the lesson */}
            {absent?.length > 0 && (
              <div className="p-4">
                <p className="text-sm font-semibold text-slate-900 mb-2">Not in the Lesson ({absent.length})</p>
                <ul className="space-y-2 max-h-72 overflow-y-auto">
                  {absent.map(s => (
                    <StudentRow key={s.id} name={s.full_name} dot="bg-slate-300" note={s.in_test ? 'Lockdown test' : s.penalty_box ? 'Penalty Box' : s.online ? 'Online' : 'Offline'}
                      count={cards && `${cards.known_by[s.student_id] || 0} of ${cards.list.length}`}
                      onBringBack={opensByItself && s.online && !s.in_test && !s.penalty_box && (() => bringBack(s.id))} />
                  ))}
                </ul>
                {opensByItself && absent.filter(s => s.online).length > 1 && <button type="button" onClick={() => bringBack()} className="btn-secondary w-full justify-center mt-3">Open It for Them Again</button>}
                {opened !== null && <p role="status" className="text-sm text-slate-700 mt-2">{opened ? `Opened for ${opened} ${opened === 1 ? 'student' : 'students'}` : 'None of them can get it right now.'}</p>}
              </div>
            )}

            {session?.class_id && (
              <div className="p-4">
                <button type="button" onClick={() => setAsking('code')} className="text-sm font-medium text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">Let Someone Else Join</button>
              </div>
            )}

            {/* Help requests */}
            {helpRequests.length > 0 && (
              <div className="p-4">
                <p className="text-sm font-semibold text-slate-900 mb-2">
                  Help Requests ({helpRequests.length})
                </p>
                <div className="space-y-1.5">
                  {helpRequests.map((h, i) => (
                    <div key={i} className="bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-amber-900">{h.studentName}</p>
                        {h.message && (
                          <p className="text-sm text-amber-800 break-words">{h.message}</p>
                        )}
                        <p className="text-xs text-amber-800">{timeSince(h.ts, now)}</p>
                      </div>
                      <button type="button" onClick={() => dismissHelp(i)} className={ICON_BUTTON} title="Dismiss" aria-label="Dismiss"><Icon path={mdiClose} size={0.7} /></button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Off-task alerts */}
            {offTaskAlerts.length > 0 && (
              <div className="p-4">
                <p className="text-sm font-semibold text-slate-900 mb-2">
                  Off-Task ({offTaskAlerts.length})
                </p>
                <div className="space-y-1.5">
                  {offTaskAlerts.map((a, i) => {
                    const alertStudent = students?.find(s => s.student_id === a.studentId);
                    return (
                    <div key={i} className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-red-800">{alertStudent?.full_name || alertStudent?.email || 'Unknown'}</p>
                        {a.title && <p className="text-sm text-red-700 break-words line-clamp-2">{a.title}</p>}
                        <p className="text-xs text-red-700">{timeSince(a.ts, now)}</p>
                      </div>
                      <button type="button" onClick={() => dismissOffTask(i)} className={ICON_BUTTON} title="Dismiss" aria-label="Dismiss"><Icon path={mdiClose} size={0.7} /></button>
                    </div>
                    );
                  })}
                </div>
              </div>
            )}
        </aside>}

        {/* Main content */}
        <main className="flex-1 min-w-0 md:overflow-y-auto p-4 sm:p-6 space-y-5">

          <ClassTools sessionId={sessionId} checks={checks} onChange={fetchDashboard} />
          {progress && <OwnPace students={students} pages={pages} progress={progress} />}

          {cards && <CardsBoard sessionId={sessionId} cards={cards} joined={students.length} onChange={fetchDashboard} />}

          {/* No page yet */}
          {!currentPage && !cards && (
            <div className="card p-10 text-center">
              <p className="text-slate-500 text-sm">No slide selected. Use the navigation below to start.</p>
            </div>
          )}

          {/* Current slide */}
          {currentPage && (
            <div className="card overflow-hidden">
              <div className="bg-primary-600 px-5 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <p className="text-sm text-primary-100">Slide {currentPageIdx + 1} of {pages?.length ?? 0}</p>
                  {currentPage.title && <h2 className="text-white font-bold text-lg leading-snug mt-0.5">{currentPage.title}</h2>}
                </div>
                {!video && <button type="button" aria-pressed={writing} title={ownPace ? 'Students see it when they open this slide' : 'The class sees what you write right away'} onClick={() => setWriting(w => !w)} className="btn-secondary flex-shrink-0">
                  <Icon path={writing ? mdiCheck : mdiPencil} size={0.7} />{writing ? 'Done Writing' : currentPage.image_url ? 'Write on the Slide' : 'Write on a Sheet'}
                </button>}
              </div>

              {/* Imported slide image — what the students are seeing right now */}
              {writing ? (
                <div className="p-3 max-w-5xl mx-auto"><DrawAnswer key={currentPage.id} {...sheet} value={{ items: ink }} onChange={drawing => write(drawing?.items || [])} /></div>
              ) : (ink.length > 0 || (currentPage.image_url && !(slidePicture.url && questionAggregates?.some(a => ON_SLIDE.includes(a?.question.type) && a.responses.length)))) && (
                <div className="bg-slate-50">
                  <SlideBox {...sheet} className="max-w-3xl mx-auto" onPointerDown={e => e.pointerType === 'pen' && setWriting(true)}>
                    {height => <Drawing items={ink} height={height} />}
                  </SlideBox>
                </div>
              )}

              {/* Slide body — what the students are reading right now */}
              <SlideExtras page={currentPage} className="px-5 py-3 border-b border-slate-100" />
              {currentPage.body && (
                <div className="px-5 py-4">
                  <p className="text-sm text-slate-700 leading-relaxed whitespace-pre-wrap">{currentPage.body}</p>
                </div>
              )}
              {filmed && <VideoControls sessionId={sessionId} pageId={currentPage.id} video={video} run={videoRun} questions={all.map(a => ({ ...a.question, answers: a.total_responses }))} onChange={fetchDashboard} />}
              {video && ownPace && (video.off ? <div className="p-5"><VideoOff teacher /></div> : <p className="px-5 py-4 text-slate-700">Each student watches {video.title ? `“${video.title}”` : 'the video'} on their own. It stops at the questions.</p>)}
              {!video && !currentPage.body && questionAggregates?.length === 0 && (
                <div className="px-5 py-4">
                  <p className="text-sm text-slate-500">This slide has no questions.</p>
                </div>
              )}
              {questionAggregates?.length > 0 && (!filmed || videoRun.question_id) && <AnswerControls sessionId={sessionId} pageId={currentPage.id} run={run} ownPace={ownPace} hasRight={questionAggregates.some(a => a?.question.right && (!filmed || a.question.id === videoRun.question_id))} onChange={fetchDashboard} />}
              {/* Teacher notes — never shown to students */}
              {currentPage.teacher_notes && (
                <div className="m-5 rounded-xl bg-amber-50 border border-amber-200 px-4 py-3">
                  <p className="text-xs font-semibold text-amber-700 mb-1">Teacher Notes (Private)</p>
                  <p className="text-sm text-amber-800 leading-relaxed whitespace-pre-wrap">{currentPage.teacher_notes}</p>
                </div>
              )}
            </div>
          )}

          {/* Question aggregates */}
          {questionAggregates?.map(agg => (
            agg && (
              <QuestionPanel
                key={agg.question.id}
                agg={agg}
                liveResponses={liveResponses}
                joinedCount={studentCount}
                picture={currentPage?.image_url ? slidePicture : null}
                session={session}
                onBoardChange={setOnBoard}
                onShow={showAnswer}
              />
            )
          ))}

          {/* Empty aggregate state — count live socket responses too, or this
              keeps saying "waiting" while answers stream in between polls */}
          {currentPage && !filmed && questionAggregates?.length > 0 &&
            questionAggregates.every(a => a && a.total_responses === 0 && !(liveResponses[a.question.id]?.length)) && (
            <div className="text-center text-sm text-slate-500 py-2">
              Waiting for student responses…
            </div>
          )}
        </main>
      </div>

      {pacing && <PaceModal session={session} onClose={() => setPacing(false)} onChange={fetchDashboard} />}

      {/* ── Navigation footer ────────────────────────────────────────────── */}
      {!cards && <footer className={`bg-white border-t border-slate-200 px-4 py-3 flex items-center gap-3 flex-shrink-0 ${practice ? 'sticky bottom-0' : 'max-md:sticky max-md:-bottom-20 max-md:-mb-20'}`}>
        <button
          onClick={() => navigate_('previous')}
          disabled={navigating || atStart}
          className="btn-secondary"
        >
          ← Prev
        </button>

        <div className="flex-1 text-center">
          {currentPage ? (
            <>
            <select
              className="input w-full sm:hidden"
              aria-label="Go to slide"
              value={session?.current_page_id || ''}
              disabled={navigating}
              onChange={e => goTo(e.target.value)}
            >
              {pages?.map((p, idx) => <option key={p.id} value={p.id}>Slide {idx + 1} of {pages.length}</option>)}
            </select>
            <div className="hidden flex-wrap items-center justify-center sm:flex">
              {pages?.map((p, idx) => (
                <button
                  key={p.id}
                  onClick={() => goTo(p.id)}
                  title={p.title || `Slide ${idx + 1}`}
                  aria-label={`Slide ${idx + 1}`}
                  aria-current={p.id === session?.current_page_id || undefined}
                  className="p-1.5 pointer-coarse:px-3 pointer-coarse:py-4"
                >
                  <span className={`block w-2.5 h-2.5 rounded-full ${p.id === session?.current_page_id ? 'bg-primary-600 scale-125' : 'bg-slate-300 hover:bg-slate-400'}`} />
                </button>
              ))}
            </div>
            </>
          ) : (
            <span className="text-xs text-slate-400">
              {pages?.length ? `${pages.length} slide${pages.length !== 1 ? 's' : ''} in this lesson` : ''}
            </span>
          )}
        </div>

        <button
          onClick={() => navigate_('next')}
          disabled={navigating || atEnd}
          className="btn-primary"
        >
          Next →
        </button>
      </footer>}
    </div>
  );
}
