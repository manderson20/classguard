import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheck } from '@mdi/js';
import api from '../../lib/api';
import { rightWords } from '../../lib/pulseKinds';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import { OnSlide } from '../../components/classpulse/AnswerViews';
import { useSlidePicture } from '../../components/classpulse/SlideBox';
import { MarkIcon } from '../../components/gradebook/Marks';
import { points } from '../../components/gradebook/LessonGrid';

function Answer({ lesson, question, cell }) {
  const needsPicture = ['draw', 'drag'].includes(question.question_type) || cell?.answer?.work?.drawing;
  const loaded = useSlidePicture(needsPicture && question.page.image_url ? { ...question.page, session_id: lesson.id } : null);
  const picture = question.page.image_url ? loaded : null;
  const answer = cell?.answer;
  if (!answer) return <p className="text-slate-600">No answer.</p>;
  const { work } = answer;
  return (
    <>
      {answer.drawing ? <OnSlide answer={answer} picture={picture} markers={question.settings?.markers} className="rounded-xl ring-1 ring-slate-300 max-w-2xl" />
        : answer.option_ids?.length ? (
          <ul className="space-y-1.5">{question.options.map((o) => {
            const on = answer.option_ids.includes(o.id);
            return (
              <li key={o.id} className={`flex items-center gap-2 rounded-lg border px-3 py-2 ${on ? 'border-primary-600 bg-primary-50 font-semibold text-slate-900' : 'border-slate-200 text-slate-700'}`}>
                {o.text}{on && <span className="sr-only"> (chosen)</span>}{o.is_correct && <span className="ml-auto inline-flex items-center gap-1 text-sm font-medium text-green-800"><Icon path={mdiCheck} size={0.7} />Right Answer</span>}
              </li>
            );
          })}</ul>
        ) : <p className="text-lg text-slate-900 leading-relaxed whitespace-pre-wrap break-words">{answer.numeric_value ?? answer.text_value}</p>}
      {rightWords(question) && <p className="text-sm text-slate-600 mt-3">Right answer: {rightWords(question)}</p>}
      {answer.tries > 1 && <p className="text-sm text-slate-600 mt-3">{answer.tries} tries</p>}
      {work && (
        <section className="mt-5">
          <h3 className="text-sm font-semibold text-slate-900 mb-2">Their Work</h3>
          {work.note && <p className="text-slate-900 whitespace-pre-wrap break-words mb-3">{work.note}</p>}
          {work.drawing && <OnSlide answer={{ drawing: work.drawing }} picture={null} className="rounded-xl ring-1 ring-slate-300 max-w-lg" />}
        </section>
      )}
    </>
  );
}

function ScoreForm({ question, cell, busy, onSave }) {
  const rubric = question.settings?.rubric;
  const [lines, setLines] = useState(() => cell?.rubric || rubric?.map(() => null) || []);
  const [score, setScore] = useState(cell?.score ?? '');
  const [note, setNote] = useState(cell?.note || '');
  const choose = (i, n) => {
    const next = lines.map((x, k) => (k === i ? n : x));
    setLines(next);
    setScore(Math.round(next.reduce((a, b) => a + (b || 0), 0) * 100) / 100);
  };
  const save = e => { e.preventDefault(); onSave({ score, note, ...(rubric && { rubric: lines }) }, true); };
  return (
    <form className="card p-4" onSubmit={save}>
      <div className="flex items-center justify-between">
        <label className="font-semibold text-slate-900" htmlFor="score">Score</label>
        <RowMenu label="this score" items={[
          cell?.state !== 'left_out' && { label: 'Leave Out for This Student', onClick: () => onSave({ left_out: true, note }) },
          (cell?.by_hand || cell?.state === 'left_out') && { label: 'Undo My Change', onClick: () => onSave({ reset: true }) },
        ]} />
      </div>
      <div className="flex items-center gap-2 mt-1">
        <input id="score" type="number" min="0" max={question.points} step="any" required className="input w-24! text-xl! font-bold text-center" value={score} onChange={e => setScore(e.target.value)} />
        <span className="text-slate-600">of {question.points}</span>
      </div>
      {cell?.state === 'left_out' && <p className="text-sm text-slate-600 mt-2">Left out: this question doesn’t count for this student.</p>}
      {rubric?.map((l, i) => {
        const steps = Number.isInteger(l.points) && l.points <= 6 ? Array.from({ length: l.points + 1 }, (_, n) => n) : null;
        return (
          <div key={i} role="group" aria-label={l.text} className="mt-4">
            <p className="text-sm font-medium text-slate-900 mb-1">{l.text}</p>
            {steps ? <div className="flex gap-1.5">{steps.map(n => (
              <button key={n} type="button" aria-pressed={lines[i] === n} onClick={() => choose(i, n)}
                className={`flex-1 h-9 pointer-coarse:h-11 rounded-lg border text-sm font-semibold ${lines[i] === n ? 'bg-primary-600 border-primary-600 text-white' : 'border-slate-300 text-slate-700 hover:border-slate-500'}`}>{n}</button>
            ))}</div> : <input type="number" min="0" max={l.points} step="any" className="input w-24!" aria-label={`${l.text}, of ${l.points}`} value={lines[i] ?? ''} onChange={e => choose(i, e.target.value === '' ? null : Number(e.target.value))} />}
          </div>
        );
      })}
      <label className="block mt-4"><span className="label">Note to the Student (Optional)</span><textarea rows={2} maxLength={1000} className="input resize-y" value={note} onChange={e => setNote(e.target.value)} /></label>
      <button className="btn-primary w-full justify-center mt-4" disabled={busy}>{busy ? 'Saving…' : 'Save and Next'}</button>
    </form>
  );
}

// One answer after the other, for written and drawn answers and for changing a score.
export default function GradeAnswers() {
  const { id } = useParams();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [hideNames, setHideNames] = useState(false);
  const { data: lesson, error } = useQuery({ queryKey: ['gradebook-lesson', id], queryFn: () => api.get(`/gradebook/sessions/${id}`) });
  const questions = lesson?.questions || [];
  const index = Math.max(0, params.get('question') ? questions.findIndex(q => q.id === params.get('question')) : questions.findIndex(q => q.to_grade));
  const question = questions[index];
  const open = (q, s) => setParams({ question: q, ...(s && { student: s }) }, { replace: true });
  // Who still has to be graded first, and the order stays while the teacher goes through it
  const [order, setOrder] = useState({});
  useEffect(() => {
    if (lesson && question && !order[question.id]) setOrder(o => ({ ...o, [question.id]: lesson.students.filter(s => s.cells[index]).sort((a, b) => (b.cells[index].state === 'grade') - (a.cells[index].state === 'grade')).map(s => s.id) }));
  }, [lesson, question, index, order]);
  const wanted = lesson?.students.find(s => s.id === params.get('student'));
  const ids = question ? order[question.id] || [] : [];
  const list = [...(wanted && !ids.includes(wanted.id) ? [wanted.id] : []), ...ids].map(x => lesson.students.find(s => s.id === x)).filter(Boolean);
  const student = wanted || list[0];
  const at = list.indexOf(student);

  const save = useMutation({
    mutationFn: ({ body }) => api.put(`/gradebook/sessions/${id}/scores`, { question_id: question.id, student_id: student.id, ...body }),
    onSuccess: async (_, { next }) => {
      const after = list.slice(at + 1).concat(list.slice(0, at)).find(s => s.cells[index]?.state === 'grade') || (student.cells[index]?.state !== 'grade' && list[at + 1]);
      await qc.invalidateQueries({ queryKey: ['gradebook-lesson', id] });
      qc.invalidateQueries({ queryKey: ['gradebook'] });
      if (!next) return;
      const other = !after && questions.find((q, i) => i !== index && q.to_grade);
      if (after) open(question.id, after.id); else if (other) open(other.id);
    },
  });
  if (error) return <p className="p-10 text-center text-sm text-red-700">{error.message}</p>;
  if (!lesson) return <p className="p-10 text-center text-sm text-slate-500">Loading…</p>;
  const nameOf = s => (hideNames ? `Student ${lesson.students.indexOf(s) + 1}` : s.name);
  const cell = student?.cells[index] || null;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <Link to={`/classpulse/sessions/${id}/results`} className="text-sm text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">← {lesson.title}</Link>
      <PageHeader title="Grade Answers">{[lesson.class_name, lesson.to_grade ? `${lesson.to_grade} left to grade` : 'Everything is graded'].filter(Boolean).join(' · ')}</PageHeader>
      {!question ? <p className="card p-8 text-center text-sm text-slate-600">No question in this lesson has points.</p> : (
        <>
          <select aria-label="Question" className="input mb-4 max-w-2xl" value={question.id} onChange={e => open(e.target.value)}>
            {questions.map((q, i) => <option key={q.id} value={q.id}>{i + 1}. {q.prompt}{q.to_grade ? ` (${q.to_grade} to grade)` : ''}</option>)}
          </select>
          <div className="grid gap-5 items-start lg:grid-cols-[14rem_minmax(0,1fr)_18rem]">
            <div className="card p-2 max-lg:order-3">
              <label className="flex items-center justify-between gap-3 px-3 py-2 text-sm font-medium text-slate-900 cursor-pointer">Hide Names<input type="checkbox" className="w-4 h-4 accent-primary-600" checked={hideNames} onChange={e => setHideNames(e.target.checked)} /></label>
              <ul className="lg:max-h-[calc(100vh-22rem)] overflow-y-auto">
                {list.map(s => {
                  const c = s.cells[index];
                  return (
                    <li key={s.id}><button type="button" aria-current={s === student || undefined} onClick={() => open(question.id, s.id)}
                      className={`w-full flex items-center justify-between gap-2 px-3 py-2 pointer-coarse:min-h-11 rounded-lg text-sm text-left text-slate-900 ${s === student ? 'bg-primary-50 font-semibold' : 'hover:bg-slate-50'}`}>
                      <span className="truncate">{nameOf(s)}</span>{c && <span className="inline-flex items-center gap-1 tabular-nums"><MarkIcon state={c.state} />{c.score}</span>}
                    </button></li>
                  );
                })}
              </ul>
            </div>
            <div className="card p-5 min-w-0">
              <p className="text-sm text-slate-600">Question {index + 1} · {points(question.points)}</p>
              <h2 className="font-semibold text-slate-900 mb-4">{question.prompt}</h2>
              {student ? <><p className="text-sm font-medium text-slate-600 mb-2">{nameOf(student)}</p><Answer key={`${question.id}-${student.id}`} lesson={lesson} question={question} cell={cell} /></> : <p className="text-slate-600">Nobody answered this question.</p>}
            </div>
            {student && (
              <div>
                <ScoreForm key={`${question.id}-${student.id}-${cell?.state}-${cell?.score}-${!!cell?.by_hand}`} question={question} cell={cell} busy={save.isPending} onSave={(body, next) => save.mutate({ body, next })} />
                {save.error && <p role="alert" className="text-sm text-red-700 mt-2">{save.error.message}</p>}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
