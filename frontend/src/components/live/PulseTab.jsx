import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../../lib/api';
import StartPulseSessionModal from '../StartPulseSessionModal';
import EmptyRow from '../page/EmptyRow';
import QuickQuestionModal from '../classpulse/QuickQuestionModal';
import SessionTable from '../classpulse/SessionTable';

// Start a ClassPulse lesson in this class. It opens on the students' devices by
// itself, and ends with the class.
export default function PulseTab({ classId, mayLaunch }) {
  const [starting, setStarting] = useState(null);
  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['classpulse-lessons-published'],
    queryFn:  () => api.get('/classpulse/lessons?status=published'),
  });
  const { data: sessions = [] } = useQuery({
    queryKey: ['classpulse-sessions', classId],
    queryFn:  () => api.get(`/classpulse/sessions?limit=10&class_id=${classId}`),
    staleTime: 0, // one that was started a moment ago has to show
    refetchOnMount: 'always',
  });
  const [asking, setAsking] = useState(false);
  const live = sessions.find(s => s.status === 'active' && !s.due_at);
  const earlier = sessions.filter(s => s !== live);

  return (
    <div className="space-y-6">
      {starting && <StartPulseSessionModal lesson={starting} inClass={classId} onClose={() => setStarting(null)} />}
      {asking && <QuickQuestionModal onClose={() => setAsking(false)} onReady={lesson => { setAsking(false); setStarting(lesson); }} />}
      {live && (
        <div className="rounded-xl border border-green-200 bg-green-50 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 text-sm text-green-900">
            <p><strong>{live.lesson_title || 'A lesson'}</strong> is live now</p>
            <p>{live.student_count} joined · {live.response_count} answers</p>
          </div>
          <Link to={`/classpulse/sessions/${live.id}/teach`} className="btn-primary">Back to the Lesson</Link>
        </div>
      )}
      <section>
        <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 mb-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900">Start a Lesson</h2>
            <p className="text-sm text-slate-600">It opens by itself on every student’s device.{live && ' The lesson that is live now ends.'}</p>
          </div>
          <span className="inline-flex items-center gap-4">
            <Link to="/classpulse/lessons" className="text-sm font-medium text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">Lesson Library</Link>
            {mayLaunch && <button type="button" className="btn-secondary" onClick={() => setAsking(true)}>Ask One Question</button>}
          </span>
        </div>
        <div className="table-card table-stack">
          <table>
            <thead><tr><th>Lesson</th><th>What’s in It</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {!lessons.length && (
                <EmptyRow loading={isLoading} columns={3}>No published lessons yet. <Link to="/classpulse/lessons/new" className="font-medium text-primary-700 hover:underline">Make your first one</Link></EmptyRow>
              )}
              {lessons.map(l => (
                <tr key={l.id}>
                  <td className="font-medium text-slate-900">{l.title}{l.subject && <span className="block font-normal text-slate-500">{l.subject}</span>}</td>
                  <td data-label="What’s in It">{l.kind === 'cards' ? `${l.card_count} flashcards` : `${l.page_count ?? 0} slides`}</td>
                  <td className="md:text-right whitespace-nowrap">
                    {mayLaunch && (
                      <span className="inline-flex items-center gap-4">
                        <Link to={`/classpulse/lessons/${l.id}/practice`} className="font-medium text-primary-700 hover:underline">Practice</Link>
                        <button type="button" onClick={() => setStarting(l)} className="btn-primary">Start</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {earlier.length > 0 && (
        <section>
          <h2 className="text-lg font-bold text-slate-900 mb-3">Other Lessons in This Class</h2>
          <SessionTable sessions={earlier} />
        </section>
      )}
    </div>
  );
}
