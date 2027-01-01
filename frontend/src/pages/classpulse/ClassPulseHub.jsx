import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import LessonStatus from '../../components/classpulse/LessonStatus';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import StartSessionModal from '../../components/StartPulseSessionModal';

const LINK = 'text-sm font-medium text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11';

function LessonCard({ lesson, onStart }) {
  return (
    <div className="card p-5 flex flex-col gap-2 text-sm">
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-semibold text-slate-900 line-clamp-2">{lesson.title}</h3>
        <LessonStatus status={lesson.status} />
      </div>
      {lesson.subject && (
        <p className="text-slate-500">{lesson.subject}{lesson.grade_level ? ` · ${lesson.grade_level}` : ''}</p>
      )}
      {lesson.tags?.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {lesson.tags.slice(0, 3).map(t => <span key={t} className="badge-slate">{t}</span>)}
        </div>
      )}
      <div className="flex gap-2 mt-auto pt-2">
        <Link to={`/classpulse/lessons/${lesson.id}/edit`} className="btn-secondary flex-1 justify-center">Edit</Link>
        <button type="button" onClick={() => onStart(lesson)} className="btn-primary flex-1 justify-center">Start</button>
      </div>
    </div>
  );
}

export default function ClassPulseHub() {
  const [startLesson, setStartLesson] = useState(null);

  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['classpulse-lessons'],
    queryFn:  () => api.get('/classpulse/lessons?status=published&limit=6'),
  });

  const { data: allLessons } = useQuery({
    queryKey: ['classpulse-lessons-all'],
    queryFn:  () => api.get('/classpulse/lessons'),
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ['classpulse-sessions'],
    queryFn:  () => api.get('/classpulse/sessions?limit=8'),
    // Live-session banner must reflect right-now state, not the app-default
    // 60s stale cache.
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const liveSessions = sessions.filter(s => s.status === 'active');

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="ClassPulse" actions={(
        <>
          <Link to="/classpulse/lessons" className="btn-secondary">Lesson Library</Link>
          <Link to="/classpulse/lessons/new" className="btn-primary">New Lesson</Link>
        </>
      )}>
        Interactive lessons and live formative assessment
      </PageHeader>

      {/* Live session banner — the way back in after closing the teach tab */}
      {liveSessions.map(s => (
        <div key={s.id} className="bg-green-50 border border-green-200 rounded-xl px-5 py-4 mb-5 flex items-center justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3 text-sm">
            <span className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse flex-shrink-0" />
            <div>
              <p className="text-green-900"><strong>{s.lesson_title || 'Live session'}</strong> is live now</p>
              <p className="text-green-800">
                {s.class_name ? `${s.class_name} · ` : ''}Join code <strong>{s.join_code?.toUpperCase()}</strong> · {s.student_count} joined
              </p>
            </div>
          </div>
          <Link to={`/classpulse/sessions/${s.id}/teach`} className="btn-primary">Rejoin Session</Link>
        </div>
      ))}

      <Numbers items={[
        ['Total Lessons', allLessons?.length],
        ['Published', allLessons?.filter(l => l.status === 'published').length],
        ['Drafts', allLessons?.filter(l => l.status === 'draft').length],
      ]} />

      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-bold text-slate-900">Published Lessons</h2>
        <Link to="/classpulse/lessons" className={LINK}>View All</Link>
      </div>
      {isLoading || lessons.length === 0 ? (
        <div className="card p-10 text-center text-sm text-slate-500">
          {isLoading ? 'Loading…' : (
            <>
              <p className="mb-3">No published lessons yet</p>
              <Link to="/classpulse/lessons/new" className="btn-primary">Create Your First Lesson</Link>
            </>
          )}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {lessons.map(l => <LessonCard key={l.id} lesson={l} onStart={setStartLesson} />)}
        </div>
      )}

      {/* Recent sessions — stored results stay reachable after class ends */}
      {sessions.length > 0 && (
        <>
          <h2 className="text-lg font-bold text-slate-900 mt-8 mb-4">Recent Sessions</h2>
          <div className="table-card table-stack">
            <table>
              <thead><tr><th>Lesson</th><th>Class</th><th>Started</th><th>Students</th><th>Answers</th><th><span className="sr-only">Open</span></th></tr></thead>
              <tbody>
                {sessions.map(s => (
                  <tr key={s.id}>
                    <td className="font-medium text-slate-900">
                      <span className="inline-flex flex-wrap items-center gap-x-3">
                        {s.lesson_title || 'Untitled lesson'}{s.status === 'active' && <Status kind="good">Live</Status>}
                      </span>
                    </td>
                    <td data-label="Class">{s.class_name || '—'}</td>
                    <td data-label="Started">{new Date(s.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                    <td data-label="Students">{s.student_count}</td>
                    <td data-label="Answers">{s.response_count}</td>
                    <td className="md:text-right whitespace-nowrap">
                      <Link to={`/classpulse/sessions/${s.id}/${s.status === 'active' ? 'teach' : 'results'}`} className="font-medium text-primary-700 hover:underline">
                        {s.status === 'active' ? 'Rejoin' : 'View Results'}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {startLesson && <StartSessionModal lesson={startLesson} onClose={() => setStartLesson(null)} />}
    </div>
  );
}
