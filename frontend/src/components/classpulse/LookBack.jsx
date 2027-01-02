import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiNotebookOutline } from '@mdi/js';

const day = at => new Date(at).toLocaleDateString([], { month: 'long', day: 'numeric' });

// For a student: slides that teachers shared as notes, and what they wrote to them.
// me: what GET /my-lesson gives.
export default function LookBack({ me: { notes = [], feedback = [] }, large }) {
  const title = `font-bold text-slate-900 mb-2 ${large ? 'text-xl' : 'text-lg'}`;
  return (
    <>
      {notes.length > 0 && (
        <section className="w-full text-left">
          <h2 className={title}>Notes</h2>
          <div className="space-y-2">
            {notes.map(n => (
              <Link key={n.id} to={`/pulse/notes/${n.id}${large ? '?from=my-lesson' : ''}`} className="card flex items-center gap-4 px-5 py-3 min-h-16 hover:border-primary-600">
                <Icon path={mdiNotebookOutline} size={1} className="text-primary-700 flex-shrink-0" />
                <span><span className="block font-semibold text-slate-900">{n.title || 'Lesson'}</span><span className="block text-sm text-slate-600">{[n.class_name, day(n.started_at)].filter(Boolean).join(' · ')}</span></span>
              </Link>
            ))}
          </div>
        </section>
      )}
      {feedback.length > 0 && (
        <section className="w-full text-left">
          <h2 className={title}>From Your Teacher</h2>
          <ul className="card divide-y divide-slate-200">
            {feedback.map((f, i) => (
              <li key={i} className="px-5 py-3">
                <p className="text-sm text-slate-600">{[f.title, f.prompt].filter(Boolean).join(': ')}</p>
                <p className="text-slate-900 whitespace-pre-wrap break-words">{f.note}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
