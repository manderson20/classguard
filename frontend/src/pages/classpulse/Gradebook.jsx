import { Link, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiPencilOutline } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { many } from '../../lib/filters';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';
import CompareSections from '../../components/gradebook/CompareSections';
import ExportMenu from '../../components/gradebook/ExportMenu';

const day = date => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
// A school year starts in July, so that summer school is a part of the next one
function schoolYear(now = new Date()) { return day(new Date(now.getFullYear() - (now.getMonth() < 6 ? 1 : 0), 6, 1)); }
const daysAgo = n => { const d = new Date(); d.setDate(d.getDate() - n); return day(d); };
const short = at => new Date(at).toLocaleDateString([], { month: 'short', day: 'numeric' });
const percent = n => (n === null ? '—' : `${n}%`);

function Pick({ label, value, onChange, children }) {
  return <label className="max-sm:w-full"><span className="label">{label}</span><select className="input sm:w-52!" value={value} onChange={e => onChange(e.target.value)}>{children}</select></label>;
}

function ClassBook({ book }) {
  const { can } = useAuth();
  const waiting = book.lessons.find(l => l.to_grade);
  if (!book.lessons.length) return <p className="card p-8 text-center text-sm text-slate-600">No lesson with points in this time.</p>;
  return (
    <>
      {waiting && (
        <div className="rounded-lg bg-primary-50 border border-primary-200 px-4 py-2.5 mb-4 text-sm text-slate-900 flex flex-wrap items-center gap-x-2 gap-y-1">
          <Icon path={mdiPencilOutline} size={0.75} className="text-primary-700" />
          <span><strong>{many(book.to_grade, 'answer')} still {book.to_grade === 1 ? 'needs' : 'need'} grading.</strong> {book.to_grade === 1 ? 'It doesn’t' : 'They don’t'} count in the totals yet.</span>
          {can('gradebook.edit') && <Link to={`/classpulse/sessions/${waiting.id}/grade`} className="ml-auto font-semibold text-primary-700 hover:underline">Grade Now</Link>}
        </div>
      )}
      <div className="table-card">
        <table>
          <thead>
            <tr>
              <th className="sticky left-0 bg-slate-50 z-1">Student</th><th>Total</th>
              {book.lessons.map(l => (
                <th key={l.id} className="normal-case min-w-32 max-w-48"><Link to={`/classpulse/sessions/${l.id}/results`} className="text-primary-700 hover:underline line-clamp-2">{l.title}</Link>
                  <span className="block font-normal text-slate-600">{short(l.started_at)} · {l.points} points</span></th>
              ))}
            </tr>
          </thead>
          <tbody>
            {book.students.map(s => (
              <tr key={s.id}>
                <td className="sticky left-0 bg-white z-1 font-medium text-slate-900">{s.name}</td>
                <td className="whitespace-nowrap"><b className="text-slate-900 text-base">{percent(s.percent)}</b>{s.of > 0 && <span className="text-slate-600 ml-2">{s.earned} of {s.of}</span>}</td>
                {s.scores.map((x, i) => (
                  <td key={book.lessons[i].id}>{!x ? <span className="text-slate-600">Absent</span> : (
                    <span className="inline-flex items-center gap-2"><span className="font-medium text-slate-900 tabular-nums">{x.of || x.earned ? x.earned : '—'}</span>
                      {x.to_grade > 0 && <span className="inline-flex items-center gap-1 font-medium text-primary-700" title={`${x.to_grade} to grade`}><Icon path={mdiPencilOutline} size={0.6} title="To grade" />{x.to_grade}</span>}</span>
                  )}</td>
                ))}
              </tr>
            ))}
            <tr className="bg-slate-50 font-semibold text-slate-900"><td className="sticky left-0 bg-slate-50 z-1">Class Average</td><td>{percent(book.average)}</td>{book.lessons.map(l => <td key={l.id}>{percent(l.average)}</td>)}</tr>
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function Gradebook() {
  const [params, setParams] = useSearchParams();
  const get = key => params.get(key) || '';
  const set = patch => setParams(old => { const next = new URLSearchParams(old); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); return next; }, { replace: true });
  const compare = get('view') === 'compare';
  const { data: choices, error } = useQuery({ queryKey: ['gradebook-choices'], queryFn: () => api.get('/gradebook/choices') });
  const classId = get('class') || choices?.classes[0]?.id || '';
  const lessonId = compare ? get('lesson') || choices?.lessons.find(l => l.class_ids.length > 1)?.id || choices?.lessons[0]?.id || '' : get('lesson');
  const time = get('time') || 'year';
  const [from, to] = time === 'choose' ? [get('from'), get('to')] : [time === 'month' ? daysAgo(30) : schoolYear(), ''];
  const what = compare ? { view: 'compare', lesson_id: lessonId, from, to } : { view: 'class', class_id: classId, lessons: lessonId, from, to };
  const query = new URLSearchParams(Object.entries(what).filter(([k, v]) => v && k !== 'view')).toString();
  const { data, error: failed } = useQuery({
    queryKey: ['gradebook', compare, query], queryFn: () => api.get(`/gradebook${compare ? '/compare' : ''}?${query}`),
    enabled: !!(compare ? lessonId : classId), staleTime: 0,
  });
  const lessons = choices?.lessons.filter(l => compare || l.class_ids.includes(classId)) || [];
  const empty = choices && !choices.classes.length;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Gradebook" actions={data && <ExportMenu what={what} disabled={compare ? !data.questions.length : !data.lessons.length} />}>Scores from your ClassPulse lessons</PageHeader>
      {(error || failed) && <p role="alert" className="text-sm text-red-700 mb-4">{(error || failed).message}</p>}
      {empty ? <p className="card p-8 text-center text-sm text-slate-600">Start a ClassPulse lesson with a class. Its scores show here.</p> : choices && (
        <>
          <div className="flex flex-wrap items-end gap-3 mb-4">
            {!compare && <Pick label="Class" value={classId} onChange={v => set({ class: v, lesson: '' })}>{choices.classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</Pick>}
            <Pick label={compare ? 'Lesson' : 'Lessons'} value={lessonId} onChange={v => set({ lesson: v })}>
              {!compare && <option value="">All Lessons</option>}{lessons.map(l => <option key={l.id} value={l.id}>{l.title}</option>)}
            </Pick>
            <Pick label="Dates" value={time} onChange={v => set({ time: v === 'year' ? '' : v, ...(v === 'choose' && { from: schoolYear(), to: day(new Date()) }) })}>
              <option value="year">This School Year</option><option value="month">Last 30 Days</option><option value="choose">Choose Dates</option>
            </Pick>
            {time === 'choose' && [['from', 'From'], ['to', 'To']].map(([key, label]) => (
              <label key={key}><span className="label">{label}</span><input type="date" className="input w-auto!" value={get(key)} onChange={e => set({ [key]: e.target.value })} /></label>
            ))}
            <div className="sm:ml-auto"><Choice label="What to show" value={compare ? 'compare' : 'scores'} onChange={v => set({ view: v === 'compare' ? v : '', lesson: '' })} options={[['scores', 'Scores'], ['compare', 'Compare Sections']]} /></div>
          </div>
          {!data ? !failed && <p className="p-8 text-center text-sm text-slate-500">Loading…</p>
            : !compare ? <ClassBook book={data} />
            : data.questions.length ? <CompareSections key={lessonId} data={data} /> : <p className="card p-8 text-center text-sm text-slate-600">No answers to this lesson in this time.</p>}
        </>
      )}
    </div>
  );
}
