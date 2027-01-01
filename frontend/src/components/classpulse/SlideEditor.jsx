import { useRef, useState } from 'react';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import useAutosave from '../../lib/useAutosave';
import RowMenu from '../page/RowMenu';
import QuestionEditor from './QuestionEditor';
import SlideBox, { useSlidePicture } from './SlideBox';

const MAX_PICTURE = 10 * 1024 * 1024;

// One slide of a lesson: what is on it, and how students answer. Texts save by themselves.
export default function SlideEditor({ page, number, count, lessonId, drawingAllowed, onPage, onDeleted, onMove }) {
  const picture = useSlidePicture(page);
  const file = useRef(null);
  const [busy, setBusy] = useState(false);
  const [instructions] = useState(!!page.student_instructions);
  const newest = useRef(page);
  const { touch, flush, state } = useAutosave(() => {
    const { title, body, teacher_notes, student_instructions } = newest.current;
    return api.put(`/classpulse/lessons/${lessonId}/pages/${page.id}`, {
      title: title || '', body: body || '', teacher_notes: teacher_notes || '', student_instructions: student_instructions || '',
    });
  }, 'The slide');

  const set = (name, value) => {
    newest.current = { ...newest.current, [name]: value };
    onPage(p => ({ ...p, [name]: value }));
    touch();
  };
  const field = name => ({ value: page[name] || '', onChange: e => set(name, e.target.value) });

  const upload = async e => {
    const chosen = e.target.files?.[0];
    e.target.value = '';
    if (!chosen) return;
    if (chosen.size > MAX_PICTURE) { tell('This picture is too large', 'It can be 10 MB at most.'); return; }
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', chosen);
      const { image_url } = await api.post(`/classpulse/pages/${page.id}/image`, form);
      onPage(p => ({ ...p, image_url }));
    } catch (err) { tell('The picture wasn\'t added', err.message); }
    setBusy(false);
  };
  const removePicture = async () => {
    if (!await ask({ title: 'Remove the picture from this slide?', action: 'Remove' })) return;
    await api.delete(`/classpulse/pages/${page.id}/image`).then(() => onPage(p => ({ ...p, image_url: null })), err => tell('The picture wasn\'t removed', err.message));
  };
  const remove = async () => {
    if (!await ask({ title: `Delete slide ${number}?`, text: 'Answers students gave on it in earlier lessons are deleted too.' })) return;
    await flush();
    await api.delete(`/classpulse/lessons/${lessonId}/pages/${page.id}`).then(() => onDeleted(page.id), err => tell('The slide wasn\'t deleted', err.message));
  };

  return (
    <div className="grid xl:grid-cols-[minmax(0,1fr)_21rem] gap-5 items-start min-w-0">
      <div className="card p-4 min-w-0 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="font-semibold text-slate-900">Slide {number} of {count}</h2>
          <div className="flex items-center gap-3">
            <span role="status" className="text-sm text-slate-500">
              {{ saved: 'Saved', saving: 'Saving…' }[state] || <button type="button" onClick={flush} className="font-medium text-primary-700 hover:underline">Not Saved. Try Again</button>}
            </span>
            <RowMenu label={`slide ${number}`} items={[
              { label: page.image_url ? 'Change Picture' : 'Add Picture', onClick: () => file.current.click() },
              page.image_url && { label: 'Remove Picture', onClick: removePicture },
              { label: 'Move Up', disabled: number === 1, onClick: () => onMove(-1) },
              { label: 'Move Down', disabled: number === count, onClick: () => onMove(1) },
              { label: 'Delete Slide', danger: true, onClick: remove },
            ]} />
          </div>
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={upload} />

        {page.image_url
          ? <SlideBox picture={picture} alt={page.title || `Slide ${number}`} className="rounded-xl ring-1 ring-slate-300" />
          : (
            <button type="button" disabled={busy} onClick={() => file.current.click()} className="w-full rounded-xl border-2 border-dashed border-slate-300 py-8 text-sm font-medium text-primary-700 hover:border-primary-600 disabled:opacity-60">
              {busy ? 'Adding…' : 'Add a Picture'}
            </button>
          )}
        <label className="block"><span className="label">Title</span>
          <input maxLength={200} className="input" placeholder="Optional" {...field('title')} /></label>
        <label className="block"><span className="label">{page.image_url ? "Text Under the Picture" : "Text"}</span>
          <textarea rows={page.image_url ? 2 : 4} className="input resize-y" placeholder="Optional" {...field('body')} /></label>
        {instructions && (
          <label className="block"><span className="label">Student Instructions</span>
            <textarea rows={2} className="input resize-y" {...field('student_instructions')} /></label>
        )}
        <label className="block"><span className="label">Teacher Notes (Not Shown to Students)</span>
          <textarea rows={2} className="input resize-y" placeholder="Optional" {...field('teacher_notes')} /></label>
      </div>
      <QuestionEditor page={page} drawingAllowed={drawingAllowed} onQuestions={change => onPage(p => ({ ...p, questions: change(p.questions || []) }))} />
    </div>
  );
}
