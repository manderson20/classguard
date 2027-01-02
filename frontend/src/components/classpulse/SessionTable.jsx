import { Link } from 'react-router';
import EmptyRow from '../page/EmptyRow';
import Status from '../page/Status';
import { dueText } from './RunControls';

// Lessons that were started, newest first, with the way back to one that is still
// live and to the results of the others. withClass: also name the class and the pace.
// onArchive(session): a way to put it aside, or back.
export default function SessionTable({ sessions, loading, withClass, empty, onArchive }) {
  return (
    <div className="table-card table-stack">
      <table>
        <thead><tr><th>Lesson</th>{withClass && <th>Class</th>}<th>Started</th>{withClass && <th>Pace</th>}<th>Students</th><th>Answers</th><th><span className="sr-only">Open</span></th></tr></thead>
        <tbody>
          {!sessions.length && <EmptyRow loading={loading} columns={withClass ? 7 : 5}>{empty}</EmptyRow>}
          {sessions.map(s => {
            const live = s.status === 'active';
            return (
              <tr key={s.id}>
                <td className="font-medium text-slate-900">
                  <span className="inline-flex flex-wrap items-center gap-x-3">{s.lesson_title || 'Untitled Lesson'}{live && <Status kind="good">{s.due_at ? `Open Until ${dueText(s.due_at)}` : 'Live'}</Status>}</span>
                </td>
                {withClass && <td data-label="Class">{s.class_name || '—'}</td>}
                <td data-label="Started">{new Date(s.started_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                {withClass && <td data-label="Pace">{s.mode === 'student_paced' ? 'Student' : 'Teacher'}</td>}
                <td data-label="Students">{s.student_count}</td>
                <td data-label="Answers">{s.response_count}</td>
                <td className="md:text-right whitespace-nowrap">
                  <Link to={`/classpulse/sessions/${s.id}/${live ? 'teach' : 'results'}`} className="font-medium text-primary-700 hover:underline">{live ? 'Rejoin' : 'View Results'}</Link>
                  {onArchive && !live && <button type="button" onClick={() => onArchive(s)} className="ml-5 font-medium text-primary-700 hover:underline pointer-coarse:min-h-11">{s.archived_at ? 'Put Back' : 'Archive'}</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
