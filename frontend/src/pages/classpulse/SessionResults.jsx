import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import Choice from '../../components/page/Choice';
import ExportMenu from '../../components/gradebook/ExportMenu';
import LessonGrid from '../../components/gradebook/LessonGrid';
import ShareNotesModal from '../../components/classpulse/ShareNotesModal';
import { useParams, Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiFlagOutline } from '@mdi/js';
import api from '../../lib/api';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import { NumberBars, SlideAnswers } from '../../components/classpulse/AnswerViews';
import { CardExample } from '../../components/classpulse/CardParts';
import { CardsTable } from '../../components/classpulse/CardsBoard';
import { useSlidePicture } from '../../components/classpulse/SlideBox';
import { kindLabel } from '../../lib/pulseKinds';
import { clock } from '../../lib/useTimeLeft';

// Post-session results view — the stored answers from a ClassPulse session,
// readable after the fact. Reached from the session-ended screen, the Hub's
// recent-sessions list, or a bookmarked URL.

function fmtDate(ts) {
  if (!ts) return '—';
  return new Date(ts).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

const num = n => Math.round(n * 100) / 100;
// How often they tried and what they got, where the question has points or tries
function Score({ answer, of }) {
  const graded = answer.score !== null && answer.score !== undefined;
  const text = [answer.tries > 1 && `${answer.tries} tries`, graded && `${num(answer.score)} of ${num(of)}`].filter(Boolean).join(' · ');
  return text ? <span className="ml-auto text-slate-600 whitespace-nowrap">{text}</span> : null;
}

function McResults({ question, studentsById }) {
  const total = question.responses.length;
  const counts = {};
  for (const r of question.responses) {
    for (const oid of (r.option_ids || [])) counts[oid] = (counts[oid] || 0) + 1;
  }
  const max = Math.max(...question.options.map(o => counts[o.id] || 0), 1);
  const graded = question.options.some(o => o.is_correct);

  return (
    <div className="space-y-4">
      {/* Tally bars */}
      <div className="space-y-2">
        {question.options.map(o => (
          <div key={o.id}>
            <div className="flex items-center justify-between mb-0.5">
              <span className={`text-sm font-medium ${o.is_correct ? 'text-emerald-700' : 'text-slate-600'}`}>
                {o.text}{o.is_correct && <Icon path={mdiCheck} size={0.7} className="inline ml-1" title="Correct" />}
              </span>
              <span className="text-sm font-semibold text-slate-700">{counts[o.id] || 0}</span>
            </div>
            <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full ${o.is_correct ? 'bg-emerald-400' : 'bg-primary-400'}`}
                style={{ width: `${((counts[o.id] || 0) / max) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Per-student answers */}
      <details className="group">
        <summary className="text-sm font-medium text-primary-700 cursor-pointer select-none pointer-coarse:py-3">
          Show Each Student's Answer ({total})
        </summary>
        <div className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-lg">
          {question.responses.map((r, i) => {
            const picked = question.options.filter(o => (r.option_ids || []).includes(o.id));
            const correct = r.is_right;
            return (
              <div key={i} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span className="text-slate-700">{studentsById[r.student_id]?.full_name || 'Unknown student'}</span>
                <Score answer={r} of={question.points} />
                {graded ? (
                  <Status kind={correct ? 'good' : 'off'} title={correct ? 'Correct' : 'Not correct'}>
                    {picked.map(o => o.text).join(', ') || '—'}
                  </Status>
                ) : <span className="text-slate-900">{picked.map(o => o.text).join(', ') || '—'}</span>}
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}

function TextResults({ question, studentsById }) {
  return (
    <div className="divide-y divide-slate-100 border border-slate-100 rounded-lg">
      {question.responses.map((r, i) => (
        <div key={i} className={`px-3 py-2 ${r.is_flagged ? 'bg-amber-50' : ''}`}>
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">
              {studentsById[r.student_id]?.full_name || 'Unknown student'}
            </span>
            {r.is_flagged && <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700"><Icon path={mdiFlagOutline} size={0.6} />Flagged</span>}
          </div>
          <p className="text-sm text-slate-700 mt-0.5 whitespace-pre-wrap">{r.text_value || '—'}</p>
        </div>
      ))}
    </div>
  );
}

function NumberResults({ question, studentsById }) {
  return (
    <div className="space-y-4">
      <NumberBars answers={question.responses} showRight />
      <details>
        <summary className="text-sm font-medium text-primary-700 cursor-pointer select-none pointer-coarse:py-3">Show Each Student's Answer ({question.responses.length})</summary>
        <div className="mt-2 divide-y divide-slate-100 border border-slate-100 rounded-lg">
          {question.responses.map(r => (
            <div key={r.student_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
              <span className="text-slate-700">{studentsById[r.student_id]?.full_name || 'Unknown student'}</span>
                <Score answer={r} of={question.points} />
              {r.is_right === null ? <span className="text-slate-900">{r.numeric_value}</span>
                : <Status kind={r.is_right ? 'good' : 'off'} title={r.is_right ? 'Correct' : 'Not correct'}>{r.numeric_value}</Status>}
            </div>
          ))}
        </div>
      </details>
    </div>
  );
}

function SlideResults({ question, studentsById, sessionId }) {
  const picture = useSlidePicture(question.image_url ? { id: question.page_id, image_url: question.image_url, session_id: sessionId } : null);
  const shown = question.image_url ? picture : null;
  const nameOf = r => studentsById[r.student_id]?.full_name || 'Unknown student';
  return <SlideAnswers answers={question.responses} picture={shown} markers={question.settings?.markers} nameOf={nameOf} together={question.question_type === 'drag'} />;
}

const RESULTS = { multiple_choice: McResults, true_false: McResults, poll: McResults, number: NumberResults, draw: SlideResults, drag: SlideResults };

export default function SessionResults() {
  const { id: sessionId } = useParams();
  const { can } = useAuth();
  const [view, setView] = useState('students');
  const [sharing, setSharing] = useState(false);
  const { data: grid } = useQuery({
    queryKey: ['gradebook-lesson', sessionId], queryFn: () => api.get(`/gradebook/sessions/${sessionId}`).catch(() => null),
    enabled: can('gradebook.view'), staleTime: 0, refetchInterval: q => (q.state.data?.status === 'active' ? 5000 : false),
  });

  const { data: report, isLoading, error } = useQuery({
    queryKey: ['classpulse-report', sessionId],
    queryFn:  () => api.get(`/classpulse/sessions/${sessionId}/report`),
  });

  if (isLoading) {
    return <div className="p-10 text-center text-slate-500 text-sm">Loading results…</div>;
  }
  if (error || !report) {
    return (
      <div className="p-10 text-center">
        <p className="text-red-700 text-sm mb-3">{error?.message || 'Results not found'}</p>
        <Link to="/classpulse" className="btn btn-secondary text-sm">Back to ClassPulse</Link>
      </div>
    );
  }

  const { session, participation, students, questions, cards } = report;
  const studentsById = Object.fromEntries(students.map(s => [s.student_id, s]));

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <Link to="/classpulse" className="text-sm text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">← ClassPulse</Link>
      <PageHeader title={session.lesson_title || 'Session Results'} actions={(
        <>
          {!cards && can('lessons.edit') && session.status !== 'active' && <button type="button" onClick={() => setSharing(true)} className="btn-secondary">Share Slides as Notes</button>}
          {grid?.questions.length > 0 && <ExportMenu what={{ view: 'lesson', session_id: session.id }} name={session.lesson_title} />}
          {session.status === 'active' && <Link to={`/classpulse/sessions/${session.id}/teach`} className="btn-primary">Rejoin Live Session</Link>}
        </>
      )}>
        {session.class_name ? `${grid?.class_name || session.class_name} · ` : ''}
        {fmtDate(session.started_at)} · {session.duration_minutes} min
        {session.status === 'active' && ' · Still live'}
      </PageHeader>

      <Numbers items={[
        ['Students Joined', participation.total_joined],
        ['Responded', participation.responded],
        ['Participation', `${participation.participation_pct}%`],
      ]} />

      {sharing && <ShareNotesModal sessionId={session.id} onClose={() => setSharing(false)} />}
      {grid?.questions.length > 0 && (
        <div className="mb-4"><Choice label="What to show" value={view} onChange={setView} options={[['students', 'Students'], ['questions', 'Questions']]} /></div>
      )}
      {grid?.questions.length > 0 && view === 'students' && <LessonGrid lesson={grid} />}

      {cards && (
        <div className="space-y-6">
          <CardsTable cards={cards.list} of={participation.total_joined} />
          <section>
            <h2 className="text-lg font-bold text-slate-900 mb-3">Cards Each Student Knows</h2>
            <ul className="card divide-y divide-slate-100">
              {students.map(s => <li key={s.student_id} className="flex justify-between gap-4 px-4 py-2.5 text-sm"><span className="text-slate-900">{s.full_name}</span><span className="text-slate-700">{cards.known_by[s.student_id] || 0} of {cards.list.length}</span></li>)}
            </ul>
          </section>
          {cards.list.some(c => c.examples.length) && (
            <section>
              <h2 className="text-lg font-bold text-slate-900 mb-3">Examples</h2>
              <div className="grid gap-3 grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))]">
                {cards.list.flatMap(c => c.examples.map(e => (
                  <figure key={e.id} className="card overflow-hidden flex flex-col">
                    <div className="flex-1"><CardExample example={e} /></div>
                    <figcaption className="border-t border-slate-200 px-3 py-2 text-sm text-slate-700"><strong className="block text-slate-900">{c.term}</strong>{e.name}</figcaption>
                  </figure>
                )))}
              </div>
            </section>
          )}
        </div>
      )}
      {questions.length === 0 && !cards && (
        <p className="card p-8 text-center text-sm text-slate-500">No responses were recorded in this session.</p>
      )}
      <div className={`grid lg:grid-cols-2 gap-5 items-start ${grid?.questions.length > 0 && view === 'students' ? 'hidden' : ''}`}>
      {questions.map(q => {
        const Results = RESULTS[q.question_type] || TextResults;
        return (
        <section key={q.question_id} className={`card p-5 space-y-3 ${q.question_type === 'draw' ? 'lg:col-span-2' : ''}`}>
          <div>
            <p className="text-sm text-slate-500">
              {q.page_title || `Slide ${q.page_position}`} · {kindLabel(q.question_type)}{q.at_seconds !== null && q.at_seconds !== undefined && ` · ${clock(Math.floor(q.at_seconds))} in the video`}
            </p>
            <h2 className="text-base font-semibold text-slate-900 mt-0.5">{q.prompt}</h2>
          </div>
          <Results question={q} studentsById={studentsById} sessionId={session.id} />
          {q.skipped?.length > 0 && (
            <p className="text-sm text-slate-700"><strong className="text-slate-900">{q.points ? 'Not Answered, 0 Points:' : 'Not Answered:'}</strong> {q.skipped.map(id => studentsById[id]?.full_name || 'Unknown student').join(', ')}</p>
          )}
        </section>
        );
      })}
      </div>
    </div>
  );
}
