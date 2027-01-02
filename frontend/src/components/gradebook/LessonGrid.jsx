import { Link } from 'react-router';
import { useAuth } from '../../contexts/AuthContext';
import useSmallScreen from '../../lib/useSmallScreen';
import { Legend, Mark } from './Marks';

export const points = n => `${n} ${n === 1 ? 'point' : 'points'}`;

function Total({ student }) {
  return (
    <>
      <b className="text-slate-900 whitespace-nowrap">{student.of || student.earned ? `${student.earned} of ${student.of}` : '—'}</b>
      {student.to_grade > 0 && <span className="block text-sm text-primary-700 whitespace-nowrap">{student.to_grade} to grade</span>}
    </>
  );
}

// Every student and question of one lesson. A result opens its answer.
export default function LessonGrid({ lesson }) {
  const { can } = useAuth();
  const small = useSmallScreen();
  const { questions, students } = lesson;
  if (!questions.length) return <p className="card p-8 text-center text-sm text-slate-600">No question in this lesson has points. Look at the answers under Questions.</p>;
  const cell = (student, i) => {
    const mark = <Mark cell={student.cells[i]} small={small} />;
    return can('gradebook.edit') ? (
      <Link to={`/classpulse/sessions/${lesson.id}/grade?question=${questions[i].id}&student=${student.id}`} aria-label={`${student.name}, question ${i + 1}`} className="block rounded-md hover:ring-2 hover:ring-primary-600">{mark}</Link>
    ) : mark;
  };
  const legend = <Legend cells={students.flatMap(s => s.cells)} />;

  if (small) {
    return (
      <div className="space-y-3">
        {legend}
        {students.map(s => (
          <section key={s.id} className="card p-4">
            <div className="flex justify-between gap-4"><h3 className="font-semibold text-slate-900">{s.name}</h3><p className="text-right">{s.absent ? <span className="text-slate-600">Absent</span> : <Total student={s} />}</p></div>
            {!s.absent && (
              <ul className="grid grid-cols-5 gap-1.5 mt-2">
                {questions.map((q, i) => <li key={q.id} className="text-center text-sm text-slate-600">{i + 1}{cell(s, i)}</li>)}
              </ul>
            )}
          </section>
        ))}
        <ol className="card p-4 space-y-1 text-sm text-slate-700">{questions.map((q, i) => <li key={q.id}>{i + 1}. {q.prompt} ({points(q.points)})</li>)}</ol>
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3">{legend}</div>
      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th>Student</th><th>Total</th>
              {questions.map((q, i) => (
                <th key={q.id} className="align-top min-w-28 max-w-44 normal-case whitespace-normal!"><span className="text-slate-900 line-clamp-2" title={q.prompt}>{i + 1}. {q.prompt}</span>
                  <span className="block font-normal text-slate-600">{points(q.points)}{q.settings?.extra && ', extra credit'}</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {students.map(s => (
              <tr key={s.id}>
                <td className="font-medium text-slate-900">{s.name}</td>
                {s.absent ? <td colSpan={questions.length + 1} className="text-slate-600">Absent. Nothing counts against them.</td> : (
                  <><td><Total student={s} /></td>{questions.map((q, i) => <td key={q.id} className="px-1.5!">{cell(s, i)}</td>)}</>
                )}
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold text-slate-900">
              <td>Class Average</td><td>{lesson.average === null ? '—' : `${lesson.average}%`}</td>
              {questions.map(q => (
                <td key={q.id} className="text-center">{q.average === null ? '—' : `${q.average}%`}{q.to_grade > 0 && <span className="block text-sm font-normal text-primary-700">{q.to_grade} to grade</span>}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  );
}
