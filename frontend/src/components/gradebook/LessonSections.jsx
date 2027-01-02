import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiAccountGroupOutline, mdiChevronDown, mdiChevronRight } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';

const day = at => new Date(at).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

// Which of the teacher's classes had this lesson, and when
export default function LessonSections({ lessonId, onStart }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  const { data: sections = [] } = useQuery({ queryKey: ['lesson-sections', lessonId], queryFn: () => api.get(`/gradebook/lessons/${lessonId}/sections`), enabled: can('gradebook.view'), staleTime: 0 });
  const had = sections.filter(s => s.session);
  if (!had.length) return null;
  return (
    <section className="card px-4 py-3 mb-5">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="w-full flex items-center gap-2 text-left pointer-coarse:min-h-11">
        <Icon path={mdiAccountGroupOutline} size={0.85} className="text-primary-700" /><span className="font-semibold text-slate-900">Your Sections</span>
        <span className="text-sm text-slate-600">{had.length} of {sections.length} had this lesson</span><Icon path={open ? mdiChevronDown : mdiChevronRight} size={0.85} className="ml-auto text-slate-500" />
      </button>
      {open && (
        <div className="mt-2">
          <p className="text-sm text-slate-600 mb-2">Every start is fresh, and each section keeps its own answers. Changes to the lesson only count for the next ones.</p>
          <ul>
            {sections.map(({ class_id: id, name, session: s }) => (
              <li key={id} className="flex flex-wrap items-center gap-x-4 border-t border-slate-200 py-2.5 text-sm">
                <span className="font-medium text-slate-900 sm:w-56">{name}</span>
                <span className={s ? 'text-slate-800' : 'text-slate-600'}>{!s ? 'Not taught yet' : s.status === 'active' ? 'Open now' : day(s.started_at)}</span>
                {!s && <button type="button" onClick={() => onStart(id)} className="ml-auto font-semibold text-primary-700 hover:underline pointer-coarse:min-h-11">Start</button>}
                {s && <span className="ml-auto flex items-center gap-4"><strong className="text-slate-900">{s.average === null ? '' : `${s.average}%`}</strong>
                  <Link className="font-semibold text-primary-700 hover:underline" to={`/classpulse/sessions/${s.id}/${s.status === 'active' ? 'teach' : 'results'}`}>{s.status === 'active' ? 'Continue' : 'Results'}</Link></span>}
              </li>
            ))}
          </ul>
          {had.length > 1 && <Link to={`/classpulse/gradebook?view=compare&lesson=${lessonId}`} className="inline-flex items-center mt-1 pointer-coarse:min-h-11 text-sm font-semibold text-primary-700 hover:underline">Compare Sections</Link>}
        </div>
      )}
    </section>
  );
}
