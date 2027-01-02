import { useRef, useState } from 'react';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import useAutosave from '../../lib/useAutosave';
import RowMenu from '../page/RowMenu';
import { useAuth } from '../../contexts/AuthContext';
import ExtrasEditor from './ExtrasEditor';
import { SaveReadySlideModal } from './ReadySlidesModal';
import QuestionEditor from './QuestionEditor';
import { VideoModal, VideoOptions, VideoQuestions } from './VideoEditor';
import SlideBox, { useSlidePicture } from './SlideBox';

// In the order the video comes to them
const inOrder = questions => [...questions].sort((a, b) => (a.at_seconds ?? Infinity) - (b.at_seconds ?? Infinity) || a.position - b.position || 0);

const MAX_PICTURE = 10 * 1024 * 1024;

// One slide of a lesson: what is on it, and how students answer. Texts save by themselves.
export default function SlideEditor({ page, number, count, lessonId, drawingAllowed, videosAllowed, onPage, onDeleted, onMove }) {
  const picture = useSlidePicture(page);
  const { can } = useAuth();
  const [sharing, setSharing] = useState(false);
  const file = useRef(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState({ id: page.questions?.[0]?.id });
  const [changing, setChanging] = useState(false);
  const [version, setVersion] = useState(0); // of the video, so that another one loads
  const side = useRef(null);
  // On a narrow screen, the question is below the video
  const choose = next => { setChosen(next); requestAnimationFrame(() => { if (!matchMedia('(min-width: 80rem)').matches) side.current.scrollIntoView({ behavior: 'smooth' }); }); };
  const onVideo = change => onPage(p => ({ ...p, video: change(p.video) }));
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
  const removeVideo = async () => {
    if (!await ask({ title: 'Remove the video from this slide?', text: 'Its questions stay on the slide.', action: 'Remove' })) return;
    await flush();
    await api.delete(`/classpulse/pages/${page.id}/video`).then(() => onPage(p => ({ ...p, video: null, questions: p.questions.map(q => ({ ...q, at_seconds: null })) })), err => tell('The video wasn’t removed', err.message));
  };
  const remove = async () => {
    if (!await ask({ title: `Delete slide ${number}?`, text: 'The results of lessons you already taught stay.' })) return;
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
              page.video && { label: 'Change Video', onClick: () => setChanging(true) },
              page.video && { label: 'Remove Video', onClick: removeVideo },
              !page.video && { label: page.image_url ? 'Change Picture' : 'Add Picture', onClick: () => file.current.click() },
              page.image_url && { label: 'Remove Picture', onClick: removePicture },
              !page.video && can('ready_slides.edit') && { label: 'Save as a Ready-Made Slide', onClick: () => flush().then(() => setSharing(true)) },
              { label: 'Move Up', disabled: number === 1, onClick: () => onMove(-1) },
              { label: 'Move Down', disabled: number === count, onClick: () => onMove(1) },
              { label: 'Delete Slide', danger: true, onClick: remove },
            ]} />
          </div>
        </div>
        <input ref={file} type="file" accept="image/png,image/jpeg" className="hidden" onChange={upload} />

        {page.video
          ? <VideoQuestions key={version} page={page} selected={chosen.id} onSelect={id => choose({ id })} onAdd={at => choose({ at })} onVideo={onVideo} />
          : page.image_url
          ? <SlideBox picture={picture} alt={page.title || `Slide ${number}`} className="rounded-xl ring-1 ring-slate-300" />
          : (
            <button type="button" disabled={busy} onClick={() => file.current.click()} className="w-full rounded-xl border-2 border-dashed border-slate-300 py-8 text-sm font-medium text-primary-700 hover:border-primary-600 disabled:opacity-60">
              {busy ? 'Adding…' : 'Add a Picture'}
            </button>
          )}
        <label className="block"><span className="label">Title</span>
          <input maxLength={200} className="input" placeholder="Optional" {...field('title')} /></label>
        <label className="block"><span className="label">{page.video ? 'Text Beside the Video' : page.image_url ? 'Text Under the Picture' : 'Text'}</span>
          <textarea rows={page.image_url || page.video ? 2 : 4} className="input resize-y" placeholder="Optional" {...field('body')} /></label>
        {instructions && (
          <label className="block"><span className="label">Student Instructions</span>
            <textarea rows={2} className="input resize-y" {...field('student_instructions')} /></label>
        )}
        <label className="block"><span className="label">Teacher Notes (Not Shown to Students)</span>
          <textarea rows={2} className="input resize-y" placeholder="Optional" {...field('teacher_notes')} /></label>
        <ExtrasEditor page={page} onPage={onPage} />
      </div>
      <div ref={side} className="space-y-5 min-w-0 scroll-mt-20">
        <QuestionEditor key={page.video ? chosen.id || `new-${chosen.at}` : 'slide'} page={page} drawingAllowed={drawingAllowed} chosen={chosen} onChoose={setChosen}
          onQuestions={change => onPage(p => ({ ...p, questions: p.video ? inOrder(change(p.questions || [])) : change(p.questions || []) }))} />
        {page.video && <VideoOptions page={page} allowed={videosAllowed} onVideo={onVideo} />}
      </div>
      {sharing && <SaveReadySlideModal page={page} onClose={() => setSharing(false)} />}
      {changing && <VideoModal title="Change Video" allowed={videosAllowed} getPage={() => page} onClose={() => setChanging(false)}
        onDone={(_, video) => { onVideo(() => video); setVersion(v => v + 1); setChanging(false); }} />}
    </div>
  );
}
