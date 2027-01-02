import { useState, useEffect, useCallback, useMemo } from 'react';
import { useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useSocket } from '../../contexts/SocketContext';
import api from '../../lib/api';
import useInk from '../../lib/useInk';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiLockOutline, mdiTimerOutline } from '@mdi/js';
import useTimeLeft, { clock } from '../../lib/useTimeLeft';
import { NumberBars, OnSlide, SlideAnswers } from '../../components/classpulse/AnswerViews';
import { CardsOnScreen } from '../../components/classpulse/CardsBoard';
import JoinCode from '../../components/classpulse/JoinCode';
import { VideoOnScreen } from '../../components/classpulse/ClassVideo';
import { VideoOff } from '../../components/classpulse/VideoPlayer';
import SlideExtras from '../../components/classpulse/SlideExtras';
import SlideBox, { Drawing, useSlidePicture } from '../../components/classpulse/SlideBox';

// Classroom display screen view ("Show to Class") — a clean, anonymous, full-screen results
// display the teacher puts on the board while students answer on their own
// devices. Mentimeter-style: big join code, the current slide/question, and
// live aggregates (bars for choices, a word cloud for free text). Never shows
// names; flagged and hidden responses are excluded.

// Small English stopword list for the word cloud — enough to keep "the/and"
// from dominating without pretending to be NLP.
const STOPWORDS = new Set([
  'the','a','an','and','or','but','is','are','was','were','be','been','to','of',
  'in','on','at','for','with','it','its','this','that','these','those','i','we',
  'you','they','he','she','my','our','your','their','me','us','them','so','as',
  'if','then','than','not','no','yes','do','does','did','have','has','had','can',
  'will','would','just','very','really','about','into','out','up','down','also',
]);

function buildWordCloud(texts, maxWords = 30) {
  const counts = new Map();
  for (const t of texts) {
    for (const raw of String(t || '').toLowerCase().split(/[^a-z0-9']+/)) {
      const w = raw.replace(/^'+|'+$/g, '');
      if (w.length < 3 || STOPWORDS.has(w)) continue;
      counts.set(w, (counts.get(w) || 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, maxWords);
}

function WordCloud({ texts }) {
  const words = useMemo(() => buildWordCloud(texts), [texts]);
  if (!words.length) return null;
  const max = words[0][1];
  // Deterministic pseudo-shuffle so the layout is stable between re-renders
  const display = [...words].sort((a, b) => a[0].localeCompare(b[0]));
  return (
    <div className="flex flex-wrap items-baseline justify-center gap-x-5 gap-y-2 py-4">
      {display.map(([word, count]) => {
        const scale = 0.9 + (count / max) * 2.2; // 0.9rem → 3.1rem
        const emphasis = count / max;
        return (
          <span
            key={word}
            style={{ fontSize: `${scale}rem`, opacity: 0.45 + emphasis * 0.55 }}
            className={`font-bold leading-none ${emphasis > 0.66 ? 'text-primary-600' : emphasis > 0.33 ? 'text-primary-500' : 'text-slate-500'}`}
          >
            {word}
          </span>
        );
      })}
    </div>
  );
}

function BigBars({ options, total }) {
  const max = Math.max(...options.map(o => o.count), 1);
  return (
    <div className="space-y-4">
      {options.map(o => (
        <div key={o.id}>
          <div className="flex items-center justify-between mb-1">
            <span className={`text-xl font-semibold ${o.is_correct ? 'text-green-700' : 'text-slate-700'}`}>{o.is_correct && <Icon path={mdiCheck} size={1.1} className="inline mr-1" title="Right" />}{o.text}</span>
            <span className="text-lg text-slate-400 font-mono">
              {o.count}{total > 0 ? ` · ${Math.round((o.count / total) * 100)}%` : ''}
            </span>
          </div>
          <div className="h-6 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-700 ${o.is_correct ? 'bg-green-500' : 'bg-primary-500'}`}
              style={{ width: `${(o.count / max) * 100}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

// The one answer the teacher chose, without the name
function OneAnswer({ question, answer, picture }) {
  const chosen = question.options.filter(o => answer.option_ids?.includes(o.id)).map(o => o.text).join(', ');
  const text = chosen || (answer.numeric_value !== null && question.type === 'number' ? String(answer.numeric_value) : stripRating(answer.text_value));
  return (
    <section className="bg-white rounded-3xl shadow-sm border border-slate-200 px-5 sm:px-8 py-6">
      <p className="text-xl text-slate-600 mb-4">{question.prompt}</p>
      {answer.drawing
        ? <OnSlide answer={answer} picture={picture} markers={question.settings?.markers} className="rounded-xl ring-1 ring-slate-300 mx-auto max-w-[110vh]" />
        : <p className={`font-bold text-slate-900 leading-snug break-words whitespace-pre-wrap py-4 ${text.length > 160 ? 'text-3xl' : 'text-5xl'}`}>{text}</p>}
    </section>
  );
}

// Exit tickets prefix their comment with "Rating: N/4 —"; strip it
// so the mechanical word doesn't dominate the cloud.
const stripRating = (t) => String(t || '').replace(/^rating:\s*\d\/\d\s*(—|-)?\s*/i, '');

export default function PresentSession() {
  const { id: sessionId } = useParams();
  const { socket } = useSocket();
  const [showCode, setShowCode] = useState(false);
  const [liveResponses, setLiveResponses] = useState({}); // { questionId: [payload] }

  const { data: dashboard, refetch, dataUpdatedAt } = useQuery({
    queryKey: ['classpulse-present', sessionId],
    queryFn:  () => api.get(`/classpulse/sessions/${sessionId}/dashboard`),
    refetchInterval: 10_000, // poll fallback — socket is the fast path
    staleTime: 0,
  });

  // Fresh REST data supersedes the live-socket cache: the server upserts a
  // response BEFORE emitting it, so everything the socket delivered is in
  // the poll result — and a response the teacher hid must not resurrect
  // from a stale cached payload (this screen faces the class).
  useEffect(() => {
    if (dataUpdatedAt) setLiveResponses({});
  }, [dataUpdatedAt]);

  const onPageChanged = useCallback(() => {
    setLiveResponses({});
    refetch();
  }, [refetch]);

  useEffect(() => {
    if (!socket || !sessionId) return;
    const join = () => socket.emit('classpulse:join_dashboard', sessionId);
    const back = () => { join(); refetch(); };
    join();
    socket.on('connect', back);

    const onResponse = (payload) => {
      setLiveResponses(prev => {
        const existing = (prev[payload.questionId] || []).filter(r => r.studentId !== payload.studentId);
        return { ...prev, [payload.questionId]: [...existing, payload] };
      });
    };

    // Drawings, markers and numbers don't come along with the message
    let soon = null;
    const readSoon = () => { soon ||= setTimeout(() => { soon = null; refetch(); }, 1000); };
    const onAnswer = payload => { onResponse(payload); if (['drawing', 'numeric'].includes(payload.responseType)) readSoon(); };
    const onChanged = () => { setLiveResponses({}); refetch(); };

    socket.on('classpulse:response', onAnswer);
    socket.on('classpulse:answers_changed', onChanged);
    socket.on('classpulse:cards_changed', readSoon);
    socket.on('classpulse:cards_step', onChanged);
    socket.on('classpulse:run_changed', onChanged);
    socket.on('classpulse:page_changed', onPageChanged);
    return () => {
      clearTimeout(soon);
      socket.off('connect', back);
      socket.off('classpulse:response', onAnswer);
      socket.off('classpulse:answers_changed', onChanged);
      socket.off('classpulse:cards_changed', readSoon);
      socket.off('classpulse:cards_step', onChanged);
      socket.off('classpulse:run_changed', onChanged);
      socket.off('classpulse:page_changed', onPageChanged);
      socket.emit('classpulse:leave_dashboard', sessionId);
    };
  }, [socket, sessionId, onPageChanged, refetch]);

  const { session, students, pages, run, video, video_run: videoRun } = dashboard || {};
  // A video that the class watches together: only the question that is open
  const filmed = video && session.mode !== 'student_paced' && !video.off;
  const questionAggregates = filmed ? dashboard.questionAggregates.filter(a => a.question.id === videoRun.question_id) : dashboard?.questionAggregates;
  const asked = filmed ? dashboard.questionAggregates.map(a => a.question) : [];
  const { seconds, closed } = useTimeLeft(run);
  const currentPage = pages?.find(p => p.id === session?.current_page_id) || null;
  const picture = useSlidePicture(currentPage);
  const slide = currentPage?.image_url ? picture : null;
  const [ink] = useInk(sessionId, currentPage?.id, dashboard?.ink, refetch);
  const flipped = id => session?.flipped_question_ids?.includes(id) || false;
  const onBoard = id => session?.board_question_ids?.includes(id);
  const chosen = questionAggregates?.flatMap(a => a?.responses.filter(x => x.id === session?.shown_response_id).map(answer => ({ question: a.question, answer })) || [])[0];
  const answersOnSlide = questionAggregates?.some(a => (a?.question.type === 'drag' && a.responses.length) || (a?.question.type === 'draw' && onBoard(a.question.id)));
  const joinedCount = students?.length ?? 0;

  if (dashboard && session?.status === 'ended') {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <p className="text-3xl font-bold text-slate-300">The Lesson Is Over</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* A lesson in a class opens by itself. Without one, students read the code
          from the back row. */}
      <header className="bg-primary-600 text-white px-4 sm:px-8 py-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 flex-shrink-0">
        <div className="min-w-0">
          <p className="text-primary-200 text-sm">{session?.class_name || 'ClassPulse'}</p>
          <h1 className="text-xl font-bold truncate">{session?.lesson_title || 'Live Session'}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 sm:flex-shrink-0">
          {seconds ? (
            <p role="timer" className={`inline-flex items-center gap-2 rounded-xl px-4 py-1 text-5xl font-black tabular-nums ${seconds <= 10 ? 'bg-red-600 text-white' : 'bg-white text-slate-900'}`}><Icon path={mdiTimerOutline} size={1.6} />{clock(seconds)}</p>
          ) : closed && questionAggregates?.length > 0 && <p className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-xl font-bold text-slate-900"><Icon path={mdiLockOutline} size={1} />Answers Are Closed</p>}
          {session && (!session.class_id || showCode) && <div className="sm:text-right"><JoinCode dark code={session.join_code} /></div>}
          {session?.class_id && (
            <button type="button" onClick={() => setShowCode(s => !s)} className="text-sm font-medium text-white underline underline-offset-2 pointer-coarse:min-h-11">
              {showCode ? 'Hide the Code' : 'Let Someone Else Join'}
            </button>
          )}
          <div className="text-center bg-primary-500/60 rounded-xl px-4 py-2">
            <p className="text-3xl font-bold leading-none">{joinedCount}</p>
            <p className="text-[10px] text-primary-200 uppercase tracking-wide mt-1">joined</p>
          </div>
        </div>
      </header>

      <main className={`flex-1 overflow-y-auto px-4 sm:px-8 py-6 mx-auto w-full ${filmed ? questionAggregates.length ? 'max-w-[110rem] grid gap-6 items-start xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]' : 'max-w-[135vh]' : 'max-w-5xl space-y-6'}`}>
        {filmed && <VideoOnScreen key={currentPage.id} sessionId={sessionId} pageId={currentPage.id} video={video} run={videoRun} questions={asked} onChange={refetch} />}
        {video?.off && <VideoOff />}
        {filmed && chosen && <OneAnswer {...chosen} picture={slide} />}
        {dashboard?.cards && <CardsOnScreen cards={dashboard.cards} joined={joinedCount} />}
        {!currentPage && !dashboard?.cards && (
          <div className="text-center py-24 text-slate-400 text-2xl">Waiting for the first slide…</div>
        )}

        {!filmed && chosen && <OneAnswer {...chosen} picture={slide} />}

        {!chosen && <SlideExtras page={currentPage} className="bg-white rounded-3xl shadow-sm border border-slate-200 px-5 sm:px-8 py-4" />}
        {!chosen && !filmed && currentPage && (currentPage.title || currentPage.body || !answersOnSlide || ink.length > 0) && (
          <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
            {currentPage.title && (
              <div className="px-8 pt-6">
                <h2 className="text-3xl font-bold text-slate-800">{currentPage.title}</h2>
              </div>
            )}
            {(ink.length > 0 || (currentPage.image_url && !answersOnSlide)) && (
              <SlideBox picture={slide} alt={currentPage.title || 'Slide'} className="mx-auto mt-4 max-w-[92vh]">{height => <Drawing items={ink} height={height} />}</SlideBox>
            )}
            {currentPage.body && (
              <p className="px-8 py-5 text-xl text-slate-700 leading-relaxed whitespace-pre-wrap">{currentPage.body}</p>
            )}
            {!currentPage.body && !currentPage.image_url && !ink.length && !questionAggregates?.length && (
              <p className="px-8 py-6 text-slate-400 italic">No text on this slide</p>
            )}
            <div className="pb-4" />
          </div>
        )}

        {!chosen && questionAggregates?.map(agg => {
          if (!agg) return null;
          const { question, responses: restResponses, aggregate } = agg;
          // Merge REST rows with live socket payloads (normalized), exclude
          // anything flagged or hidden — this screen faces the class.
          const live = (liveResponses[question.id] || [])
            .filter(r => !r.isHidden && !restResponses.some(rr => rr.student_id === r.studentId));
          const cleanRest = restResponses.filter(r => !r.is_flagged);
          const total = cleanRest.length + live.length;

          let displayOptions = aggregate?.options || [];
          if (aggregate?.type === 'tally' && live.length) {
            const tally = {};
            for (const r of live) for (const oid of (r.optionIds || [])) tally[oid] = (tally[oid] || 0) + 1;
            displayOptions = displayOptions.map(o => ({ ...o, count: o.count + (tally[o.id] || 0) }));
          }
          const texts = [
            ...cleanRest.map(r => stripRating(r.text_value)),
            ...live.map(r => stripRating(r.textValue)),
          ].filter(Boolean);

          return (
            <div key={question.id} className="bg-white rounded-3xl shadow-sm border border-slate-200 px-5 sm:px-8 py-6">
              <div className="flex items-start justify-between gap-4 mb-5">
                <div>
                  {filmed && <p className="text-lg text-slate-600 mb-1">Question {asked.findIndex(q => q.id === question.id) + 1} of {asked.length}</p>}
                  <h3 className="text-2xl font-bold text-slate-800 leading-snug">{question.prompt}</h3>
                </div>
                <span className="text-lg font-bold text-primary-600 bg-primary-50 rounded-full px-4 py-1 flex-shrink-0">
                  {total} {total === 1 ? 'answer' : 'answers'}
                </span>
              </div>

              {run?.revealed && question.right && <p className="rounded-xl bg-green-50 border border-green-200 px-5 py-3 mb-5 text-2xl text-green-900">Right answer: <strong>{question.right.text}</strong></p>}

              {aggregate?.type === 'tally' && (
                // This screen faces the class: what is right shows only once the
                // teacher says so.
                <BigBars options={displayOptions.map(o => ({ ...o, is_correct: run?.revealed && o.is_correct }))} total={total} />
              )}

              {aggregate?.type === 'number' && <NumberBars answers={cleanRest} showRight={run?.revealed} large />}
              {aggregate?.type === 'drag' && cleanRest.length > 0 && <SlideAnswers answers={cleanRest} picture={slide} markers={question.settings?.markers} together={!flipped(question.id)} large />}
              {aggregate?.type === 'draw' && (onBoard(question.id)
                ? <SlideAnswers answers={cleanRest} picture={slide} together={flipped(question.id)} large />
                : <p className="text-center text-slate-500 text-xl py-6">{total ? 'The drawings are on their way.' : 'Draw on your own screen.'}</p>)}

              {aggregate?.type === 'list' && (
                texts.length
                  ? <WordCloud texts={texts} />
                  : <p className="text-center text-slate-300 text-xl py-8">Waiting for answers…</p>
              )}
            </div>
          );
        })}
      </main>
    </div>
  );
}
