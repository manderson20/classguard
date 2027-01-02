import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiChevronLeft, mdiChevronRight, mdiFilePdfBox } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { downloadFile } from '../../lib/download';
import { NoteSlide } from '../../components/classpulse/ShareNotesModal';

// The slides of a lesson that a teacher shared, as a student looks back at them.
export default function LessonNotes() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const back = params.get('from') === 'my-lesson' ? '/my-lesson' : '/pulse';
  const { user, loading } = useAuth();
  const [index, setIndex] = useState(0);
  const [saving, setSaving] = useState(null);
  const { data: notes, error } = useQuery({ queryKey: ['notes', id], queryFn: () => api.get(`/lesson-notes/${id}`), enabled: !!user });
  const count = notes?.pages.length || 0;
  useEffect(() => {
    const key = e => { const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (step && count) setIndex(i => Math.min(count - 1, Math.max(0, i + step))); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [count]);

  const save = async () => {
    setSaving('busy');
    try { await downloadFile(`/lesson-notes/${id}/pdf`, `${notes.title}.pdf`); setSaving(null); } catch (e) { setSaving(e.message); }
  };
  if (!loading && !user) return <p className="p-10 text-center"><Link to={`/login?next=${encodeURIComponent(`/pulse/notes/${id}`)}`} className="btn-primary">Sign In to See These Notes</Link></p>;
  if (!notes) return <p className={`p-10 text-center ${error ? 'text-red-700' : 'text-slate-500'}`}>{error?.message || 'Loading…'}</p>;
  const page = notes.pages[index];
  return (
    <div className="min-h-dvh bg-slate-100 flex flex-col">
      <header className="bg-white border-b border-slate-200 px-4 sm:px-5 py-3 flex items-center justify-between gap-4">
        <div className="min-w-0">
          <Link to={back} className="text-sm text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">← My Lessons</Link>
          <h1 className="font-bold text-slate-900 truncate">{notes.title}</h1>
          <p className="text-sm text-slate-600 truncate">{[notes.class_name, 'Notes'].filter(Boolean).join(' · ')}</p>
        </div>
        <button type="button" onClick={save} disabled={saving === 'busy'} className="btn-secondary min-h-11 flex-shrink-0"><Icon path={mdiFilePdfBox} size={0.8} />{saving === 'busy' ? 'Saving…' : 'Save as PDF'}</button>
      </header>
      <main className="flex-1 w-full max-w-5xl mx-auto p-3 sm:p-5 flex flex-col justify-center">
        {saving && saving !== 'busy' && <p role="alert" className="text-red-700 mb-3">{saving}</p>}
        <div className="rounded-xl overflow-hidden shadow-sm ring-1 ring-slate-300 bg-white"><NoteSlide key={page.id} page={page} sessionId={id} ink large /></div>
        {page.image_url && page.body && <p className="mt-3 text-slate-800 whitespace-pre-wrap">{page.body}</p>}
        <div className="flex items-center justify-between mt-4">
          <button type="button" className="btn-secondary min-h-12 disabled:opacity-40" disabled={!index} onClick={() => setIndex(index - 1)}><Icon path={mdiChevronLeft} size={0.8} />Back</button>
          <span className="text-slate-700">Slide {index + 1} of {count}</span>
          <button type="button" className="btn-primary min-h-12 disabled:opacity-40" disabled={index === count - 1} onClick={() => setIndex(index + 1)}>Next<Icon path={mdiChevronRight} size={0.8} /></button>
        </div>
        {count > 1 && (
          <ul className="flex gap-2 overflow-x-auto mt-4 p-1" aria-label="Slides">
            {notes.pages.map((p, i) => (
              <li key={p.id} className="w-28 flex-shrink-0">
                <button type="button" aria-label={`Slide ${i + 1}`} aria-current={i === index || undefined} onClick={() => setIndex(i)} className={`block w-full rounded-md overflow-hidden ring-2 ${i === index ? 'ring-primary-600' : 'ring-transparent'}`}><NoteSlide page={p} sessionId={id} ink /></button>
              </li>
            ))}
          </ul>
        )}
        {notes.google_url && <p className="mt-5 text-center"><a href={notes.google_url} target="_blank" rel="noreferrer" className="inline-flex items-center min-h-11 font-medium text-primary-700 hover:underline">Open the Original Google Slides</a></p>}
      </main>
    </div>
  );
}
