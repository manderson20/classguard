import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiMagnify } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import { kindOf } from '../../lib/pulseKinds';
import { PARTS, SUBJECTS } from '../../lib/readySlides';
import AuthedImage from '../AuthedImage';
import Modal from '../Modal';

const TINT = { beginning: 'bg-amber-50', during: 'bg-sky-50', end: 'bg-violet-50' };

function Tile({ slide, on, onToggle, onRemove }) {
  const kind = slide.question && kindOf(slide.question.question_type);
  return (
    <li className="min-w-0">
      <button type="button" aria-pressed={on} onClick={onToggle} className={`flex flex-col w-full h-full text-left rounded-xl border-2 overflow-hidden bg-white ${on ? 'border-primary-600' : 'border-slate-200 hover:border-slate-400'}`}>
        <span className={`block aspect-video w-full overflow-hidden ${TINT[slide.part]}`}>
          {slide.has_picture ? <AuthedImage src={`/api/v1/classpulse/ready-slides/${slide.id}/image`} className="w-full h-full object-contain bg-white" />
            : (
              <span className="flex h-full flex-col justify-center gap-2 px-4 text-slate-900">
                <span className="font-semibold leading-snug line-clamp-3">{slide.question?.prompt || slide.title || slide.body}</span>
                {slide.question?.options.length > 0 && <span className="text-sm text-slate-700 truncate">{slide.question.options.join(' · ')}</span>}
              </span>
            )}
        </span>
        <span className="flex items-center gap-2 px-3 py-2.5 border-t border-slate-200 w-full">
          <span className="flex-1 min-w-0">
            <span className="block font-semibold text-slate-900 truncate">{slide.title || slide.question?.prompt || 'Slide'}</span>
            <span className="flex items-center gap-1.5 text-sm text-slate-600">{kind && <><Icon path={kind.icon} size={0.65} className="flex-shrink-0" />{kind.label}</>}{slide.shared && <span className="truncate">{kind && '· '}{slide.shared_by || 'Staff'}</span>}</span>
          </span>
          <span className={`flex-shrink-0 w-6 h-6 rounded-md border-2 flex items-center justify-center ${on ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-400'}`}>{on && <Icon path={mdiCheck} size={0.75} />}</span>
        </span>
      </button>
      {onRemove && <button type="button" onClick={onRemove} className="mt-1 text-sm font-medium text-red-700 hover:underline pointer-coarse:min-h-11">Remove for Everyone</button>}
    </li>
  );
}

// Choose ready-made slides for a lesson. onAdded gets the new slides.
export default function ReadySlidesModal({ lessonId, onAdded, onClose }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [filter, setFilter] = useState('beginning');
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState([]);
  const { data: slides = [], isLoading, error } = useQuery({ queryKey: ['ready-slides'], queryFn: () => api.get('/classpulse/ready-slides'), staleTime: 0 });
  const add = useMutation({ mutationFn: () => api.post(`/classpulse/lessons/${lessonId}/ready-slides`, { ids: chosen }), onSuccess: ({ pages }) => onAdded(pages) });
  const remove = async slide => {
    if (!await ask({ title: `Remove “${slide.title || 'this slide'}” for everyone?`, text: 'Lessons that already use it keep their own copy.', action: 'Remove' })) return;
    await api.delete(`/classpulse/ready-slides/${slide.id}`).then(() => { setChosen(c => c.filter(id => id !== slide.id)); qc.invalidateQueries({ queryKey: ['ready-slides'] }); }, e => tell('The slide wasn’t removed', e.message));
  };
  const words = search.trim().toLowerCase();
  const shown = slides.filter(s => (words ? [s.title, s.body, s.question?.prompt].join(' ').toLowerCase().includes(words)
    : filter === 'shared' ? s.shared : s.part === filter || s.subjects.includes(filter)));
  const part = !words && PARTS.find(p => p[0] === filter);
  const groups = [['Part of the Lesson', PARTS], ['Subject', SUBJECTS], ['More', [['shared', 'Shared by Staff']]]];
  return (
    <Modal title="Ready-Made Slides" wide="full" onClose={onClose} footer={(
      <>
        {add.error && <p role="alert" className="mr-auto text-sm text-red-700">{add.error.message}</p>}
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={!chosen.length || add.isPending} onClick={() => add.mutate()}>{add.isPending ? 'Adding…' : chosen.length > 1 ? `Add ${chosen.length} Slides` : 'Add Slide'}</button>
      </>
    )}>
      <div className="relative mb-4">
        <Icon path={mdiMagnify} size={0.8} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
        <input type="search" className="input pl-10!" placeholder="Search slides" aria-label="Search slides" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <div className="sm:grid sm:grid-cols-[11rem_minmax(0,1fr)] gap-6">
        <label className="sm:hidden block mb-4"><span className="sr-only">Show</span>
          <select className="input" value={filter} onChange={e => { setFilter(e.target.value); setSearch(''); }}>{groups.map(([name, list]) => <optgroup key={name} label={name}>{list.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</optgroup>)}</select></label>
        <nav aria-label="Kinds of slides" className="max-sm:hidden space-y-4">
          {groups.map(([name, list]) => (
            <div key={name}>
              <p className="text-sm font-semibold text-slate-600 mb-1">{name}</p>
              {list.map(([key, text]) => <button key={key} type="button" aria-pressed={!words && filter === key} onClick={() => { setFilter(key); setSearch(''); }} className={`block w-full text-left rounded-lg px-2.5 py-1.5 text-sm pointer-coarse:min-h-11 ${!words && filter === key ? 'bg-primary-50 font-semibold text-primary-800' : 'text-slate-800 hover:bg-slate-50'}`}>{text}</button>)}
            </div>
          ))}
        </nav>
        <div className="min-w-0 sm:min-h-[26rem]">
          {part && <p className="text-sm text-slate-600 mb-3">{part[2]} You can change every word after you add it.</p>}
          {error ? <p className="text-red-700">{error.message}</p> : isLoading ? <p className="text-slate-500">Loading…</p>
            : !shown.length && <p className="text-slate-600">{words ? 'No slide has these words.' : 'Nobody shared a slide yet. In a lesson, open the ⋯ menu of a slide and choose Save as a Ready-Made Slide.'}</p>}
          <ul className="grid grid-cols-1 min-[28rem]:grid-cols-2 lg:grid-cols-3 gap-3">
            {shown.map(s => <Tile key={s.id} slide={s} on={chosen.includes(s.id)} onToggle={() => setChosen(c => (c.includes(s.id) ? c.filter(id => id !== s.id) : [...c, s.id]))}
              onRemove={s.shared && ((s.mine && can('ready_slides.edit')) || can('ready_slides_all.delete')) ? () => remove(s) : null} />)}
          </ul>
        </div>
      </div>
    </Modal>
  );
}

// Save a slide of a lesson for all staff
export function SaveReadySlideModal({ page, onClose }) {
  const qc = useQueryClient();
  const [part, setPart] = useState('beginning');
  const [subjects, setSubjects] = useState([]);
  const save = useMutation({ mutationFn: () => api.post(`/classpulse/pages/${page.id}/ready-slide`, { part, subjects }), onSuccess: () => qc.invalidateQueries({ queryKey: ['ready-slides'] }) });
  if (save.isSuccess) return (
    <Modal title="Save as a Ready-Made Slide" onClose={onClose} footer={<button type="button" className="btn-primary" onClick={onClose}>Done</button>}>
      <p className="text-slate-800">All staff can now find it under <strong>Shared by Staff</strong>. Changes you make to this slide later don’t change theirs.</p>
    </Modal>
  );
  return (
    <Modal title="Save as a Ready-Made Slide" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save for All Staff'}</button>
      </>
    )}>
      <p className="text-sm text-slate-600 mb-4">All staff can add a copy to their lessons, with your picture and questions. They see your name.{page.audio && ' The sound isn’t included.'}</p>
      <label className="block mb-4"><span className="label">Part of the Lesson</span>
        <select className="input" value={part} onChange={e => setPart(e.target.value)}>{PARTS.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select></label>
      <fieldset><legend className="label">Subjects (Optional)</legend>
        <div className="grid grid-cols-2 gap-x-4">
          {SUBJECTS.map(([key, text]) => <label key={key} className="flex items-center gap-2 py-1.5 text-sm text-slate-900 pointer-coarse:min-h-11"><input type="checkbox" className="w-4 h-4 accent-primary-600" checked={subjects.includes(key)} onChange={() => setSubjects(s => (s.includes(key) ? s.filter(x => x !== key) : [...s, key]))} />{text}</label>)}
        </div>
      </fieldset>
      {save.error && <p role="alert" className="text-sm text-red-700 mt-3">{save.error.message}</p>}
    </Modal>
  );
}
