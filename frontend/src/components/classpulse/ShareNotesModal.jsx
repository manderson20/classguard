import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiVideoOutline } from '@mdi/js';
import api from '../../lib/api';
import Modal from '../Modal';
import SlideBox, { Drawing, useSlidePicture } from './SlideBox';

export function NoteSlide({ page, sessionId, ink, large }) {
  const loaded = useSlidePicture(page.image_url ? { ...page, session_id: sessionId } : null);
  return (
    <SlideBox picture={page.image_url ? loaded : null} alt={page.title || 'Slide'}>
      {height => (
        <>
          {!page.image_url && (
            <span className={`absolute inset-0 overflow-hidden ${large ? 'p-[6%]' : 'p-3 text-xs'}`}>
              <b className={`block text-slate-900 ${large ? 'text-2xl sm:text-4xl mb-3' : 'text-sm'}`}>{page.title || (page.question_only ? 'Question Only' : 'Slide')}</b>
              <span className={`text-slate-700 whitespace-pre-wrap ${large ? 'text-lg sm:text-xl' : 'line-clamp-3'}`}>{page.body}</span>
            </span>
          )}
          {ink && <Drawing items={page.ink} height={height} />}
        </>
      )}
    </SlideBox>
  );
}

function Form({ sessionId, data, onClose }) {
  const qc = useQueryClient();
  const usable = data.pages.filter(p => p.image_url || p.body || p.title);
  const [chosen, setChosen] = useState(() => data.shared?.page_ids || usable.filter(p => !p.question_only).map(p => p.id));
  const [withInk, setWithInk] = useState(data.shared?.with_ink ?? true);
  const [link, setLink] = useState(data.shared?.google_link ?? false);
  const done = () => { qc.invalidateQueries({ queryKey: ['lesson-notes', sessionId] }); onClose(); };
  const share = useMutation({ mutationFn: () => api.put(`/lesson-notes/${sessionId}`, { page_ids: chosen, with_ink: withInk, google_link: link }), onSuccess: done });
  const stop = useMutation({ mutationFn: () => api.delete(`/lesson-notes/${sessionId}`), onSuccess: done });
  const error = share.error || stop.error, busy = share.isPending || stop.isPending;
  const row = (title, text, on, change) => (
    <label className="flex items-center justify-between gap-3 py-3 border-t border-slate-200 cursor-pointer">
      <span><span className="block text-sm font-medium text-slate-900">{title}</span>{text && <span className="block text-sm text-slate-600">{text}</span>}</span>
      <input type="checkbox" role="switch" className="w-4 h-4 accent-primary-600" checked={on} onChange={e => change(e.target.checked)} />
    </label>
  );
  return (
    <Modal title="Share Slides as Notes" wide="full" onClose={onClose} footer={(
      <>
        {data.shared && <button type="button" className="btn-secondary mr-auto text-red-700!" disabled={busy} onClick={() => stop.mutate()}>Stop Sharing</button>}
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={busy || !chosen.length} onClick={() => share.mutate()}>{busy ? 'Saving…' : data.shared ? 'Save' : 'Share with Class'}</button>
      </>
    )}>
      <p className="text-sm text-slate-600">{data.class_name || 'Everyone who joined'} can look back at these slides. Questions, answers and results are left out.</p>
      <p className="flex flex-wrap justify-between gap-x-4 text-sm mt-4 mb-3"><strong className="text-slate-900">{chosen.length} of {usable.length} slides</strong>{usable.some(p => p.question_only) && <span className="text-slate-600">Slides with only a question start unchecked</span>}</p>
      <ul className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
        {usable.map((p, i) => {
          const on = chosen.includes(p.id);
          return (
            <li key={p.id}>
              <label className={`block rounded-lg border-2 overflow-hidden cursor-pointer ${on ? 'border-primary-600' : 'border-slate-200'}`}>
                <span className={`block ${on ? '' : 'opacity-60'}`}>{p.video && !p.image_url ? <span className="aspect-video bg-slate-900 text-white flex items-center justify-center"><Icon path={mdiVideoOutline} size={1.4} title="Video" /></span> : <NoteSlide page={p} sessionId={sessionId} ink={withInk} />}</span>
                <span className="flex items-center gap-2 px-2.5 py-2 text-sm text-slate-900 border-t border-slate-200">
                  <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={on} onChange={() => setChosen(list => (on ? list.filter(x => x !== p.id) : [...list, p.id]))} />
                  <span className="truncate">{p.title || `Slide ${i + 1}`}</span>
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {data.pages.some(p => p.ink.length > 0) && row('Include My Writing on the Slides', null, withInk, setWithInk)}
      {data.has_google && row('Link to the Original Google Slides', 'Students can open it only if you shared it with them in Google', link, setLink)}
      {error && <p role="alert" className="text-sm text-red-700 mt-2">{error.message}</p>}
    </Modal>
  );
}

export default function ShareNotesModal({ sessionId, onClose }) {
  const { data, error } = useQuery({ queryKey: ['lesson-notes', sessionId], queryFn: () => api.get(`/lesson-notes/${sessionId}/setup`), staleTime: 0, gcTime: 0 });
  if (data) return <Form sessionId={sessionId} data={data} onClose={onClose} />;
  return <Modal title="Share Slides as Notes" onClose={onClose}><p className={error ? 'text-red-700' : 'text-slate-500'}>{error?.message || 'Loading…'}</p></Modal>;
}
