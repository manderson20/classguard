import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiAlertOutline } from '@mdi/js';
import api from '../../lib/api';
import StudentJoin from './StudentJoin';
import TeachSession from './TeachSession';

const VIEWS = [['teacher', 'Your View'], ['student', 'A Student’s View']];

// A lesson with a few made-up students, before the real class: the teacher's page
// and a student's page side by side. The server deletes it when it ends.
export default function PracticeSession() {
  const { id: lessonId } = useParams();
  const navigate = useNavigate();
  const [view, setView] = useState('teacher'); // on a phone, where one fits
  const [answering, setAnswering] = useState(true);
  const { data: session, error } = useQuery({
    queryKey: ['classpulse-practice', lessonId],
    queryFn:  () => api.post('/classpulse/sessions/start', { lesson_id: lessonId, practice: true }),
    staleTime: Infinity, gcTime: 0, retry: false, refetchOnWindowFocus: false, refetchOnReconnect: false,
  });
  const { data: blocked = [] } = useQuery({
    queryKey: ['classpulse-blocked-sites', lessonId],
    queryFn:  () => api.get(`/classpulse/lessons/${lessonId}/blocked-sites`),
  });
  const id = session?.id;

  // The made-up students answer one after the other, as a class would
  useEffect(() => {
    if (!id || !answering) return;
    let timer, off = false;
    const next = async () => {
      const left = await api.post(`/classpulse/sessions/${id}/practice-answer`, {}).then(r => r.left).catch(() => 0);
      if (!off) timer = setTimeout(next, left ? 900 : 2500);
    };
    timer = setTimeout(next, 1500);
    return () => { off = true; clearTimeout(timer); };
  }, [id, answering]);

  const end = async () => {
    await api.post(`/classpulse/sessions/${id}/end`, {}).catch(() => {}); // one left open is deleted later
    navigate(`/classpulse/lessons/${lessonId}/edit`);
  };

  if (error) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4 text-center">
        <div><p role="alert" className="text-red-700 mb-3">{error.message}</p><button type="button" onClick={() => navigate('/classpulse/lessons')} className="btn-secondary">Back to the Library</button></div>
      </div>
    );
  }
  if (!session) return <p className="min-h-screen flex items-center justify-center text-sm text-slate-500">Loading…</p>;

  const shown = key => (view === key ? '' : 'max-lg:hidden');
  return (
    <div className="h-dvh flex flex-col bg-slate-200">
      <header className="bg-amber-50 border-b border-amber-200 px-4 py-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1 max-sm:basis-full">
          <h1 className="font-bold text-amber-950">Practice Run</h1>
          <p className="text-sm text-amber-900">Made-up students answer too. Nothing is saved, and no student’s device opens anything.</p>
        </div>
        <button type="button" onClick={() => setAnswering(a => !a)} className="btn-secondary">{answering ? 'Pause Made-Up Answers' : 'Resume Made-Up Answers'}</button>
        <button type="button" onClick={end} className="btn-primary">End Practice</button>
      </header>
      {blocked.map(({ host, students, of }) => (
        <p key={host} role="alert" className="bg-red-50 border-b border-red-200 px-4 py-2 text-sm text-red-900 flex items-start gap-2">
          <Icon path={mdiAlertOutline} size={0.8} className="flex-shrink-0" />
          <span><strong>{host}</strong> is blocked for {students === of ? 'all of your students' : `${students} of your ${of} students`}. Ask for it to be unblocked, or use another website.</span>
        </p>
      ))}
      <div className="lg:hidden grid grid-cols-2 bg-white border-b border-slate-200">
        {VIEWS.map(([key, label]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key)}
            className={`min-h-11 text-sm font-semibold border-b-2 ${view === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-600'}`}>{label}</button>
        ))}
      </div>
      <div className="flex-1 min-h-0 grid lg:grid-cols-2 lg:gap-3 lg:p-3">
        <section aria-label={VIEWS[0][1]} className={`min-h-0 flex flex-col bg-slate-50 lg:rounded-xl overflow-hidden lg:border border-slate-300 ${shown('teacher')}`}>
          <p className="max-lg:hidden px-4 py-2 text-sm font-semibold text-slate-700 bg-white border-b border-slate-200">{VIEWS[0][1]}</p>
          <div className="flex-1 min-h-0"><TeachSession sessionId={id} practice /></div>
        </section>
        <section aria-label={VIEWS[1][1]} className={`min-h-0 flex flex-col bg-slate-100 lg:rounded-xl overflow-hidden lg:border border-slate-300 ${shown('student')}`}>
          <p className="max-lg:hidden px-4 py-2 text-sm font-semibold text-slate-700 bg-white border-b border-slate-200">{VIEWS[1][1]}</p>
          <div className="flex-1 min-h-0 overflow-y-auto"><StudentJoin code={session.join_code} practice /></div>
        </section>
      </div>
    </div>
  );
}
