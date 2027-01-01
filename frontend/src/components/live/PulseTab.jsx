import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../../lib/api';

// Launch a ClassPulse lesson for this class. Several can run one after another.
export default function PulseTab({ onLaunch, launching, classId, mayLaunch }) {
  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['classpulse-lessons-published'],
    queryFn:  () => api.get('/classpulse/lessons?status=published'),
  });
  const { data: sessions = [] } = useQuery({
    queryKey: ['classpulse-sessions'],
    queryFn:  () => api.get('/classpulse/sessions?limit=10'),
    // "Is a session live right now?" must not serve the app-default 60s
    // stale cache — a session started moments ago has to show as Rejoin.
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const liveForClass = sessions.find(s => s.status === 'active' && s.class_id === classId);

  return (
    <div className="max-w-2xl space-y-2">
      <p className="text-sm text-slate-600 mb-3">Students in this class join live and answer as you present. <Link to="/classpulse/lessons" className="text-primary-700 font-semibold hover:underline">Open Lesson Library</Link></p>
      {liveForClass && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-emerald-800 truncate">
              {liveForClass.lesson_title || 'Live session'} is already running
            </p>
            <p className="text-xs text-emerald-600">Code {liveForClass.join_code?.toUpperCase()}</p>
          </div>
          <Link to={`/classpulse/sessions/${liveForClass.id}/teach`} className="btn btn-sm btn-primary flex-shrink-0">
            Rejoin
          </Link>
        </div>
      )}

      {isLoading && <p className="text-sm text-slate-400 text-center py-6">Loading lessons…</p>}
      {!isLoading && lessons.length === 0 && (
        <div className="text-center py-6">
          <p className="text-sm text-slate-400 mb-3">No published lessons yet.</p>
          <Link to="/classpulse/lessons/new" className="btn btn-sm btn-primary">Build a Lesson</Link>
        </div>
      )}
      {lessons.map(l => (
        <div key={l.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 hover:border-primary-300 transition-colors">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-800 truncate">{l.title}</p>
            <p className="text-xs text-slate-400">
              {l.page_count ? `${l.page_count} slides` : l.subject || 'Lesson'}
            </p>
          </div>
          <button
            onClick={() => onLaunch(l.id)}
            disabled={launching || !mayLaunch}
            className="btn btn-sm btn-primary flex-shrink-0 disabled:opacity-40"
          >
            {launching ? 'Starting…' : 'Start'}
          </button>
        </div>
      ))}
    </div>
  );
}
