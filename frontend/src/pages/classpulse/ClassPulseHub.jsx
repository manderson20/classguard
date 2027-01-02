import { useDeferredValue, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { keepPreviousData, useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiChevronRight, mdiFilePdfBox, mdiGoogle, mdiMagnify, mdiPlus, mdiPoll } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { slidesFromPdf } from '../../lib/pdfSlides';
import PageHeader from '../../components/page/PageHeader';
import Tabs from '../../components/page/Tabs';
import QuickQuestionModal from '../../components/classpulse/QuickQuestionModal';
import SessionTable from '../../components/classpulse/SessionTable';
import StartSessionModal from '../../components/StartPulseSessionModal';

const SIZE = 25;

function Begin({ icon, title, text, main, ...rest }) {
  return (
    <button type="button" {...rest} className={`rounded-2xl p-5 text-left shadow-sm border flex lg:flex-col items-center lg:items-start gap-4 disabled:opacity-60 ${main ? 'bg-primary-600 border-primary-600 text-white hover:bg-primary-700' : 'bg-white border-slate-200 hover:border-primary-600'}`}>
      <Icon path={icon} size={1.5} className={`flex-shrink-0 ${main ? '' : 'text-primary-700'}`} />
      <span className="flex-1 w-full">
        <span className={`flex items-center justify-between gap-2 font-bold ${main ? '' : 'text-slate-900'}`}>{title}<Icon path={mdiChevronRight} size={0.9} /></span>
        <span className={`block text-sm mt-0.5 ${main ? 'text-primary-50' : 'text-slate-600'}`}>{text}</span>
      </span>
    </button>
  );
}

export default function ClassPulseHub() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { can } = useAuth();
  const pdf = useRef(null);
  const [step, setStep] = useState(null);
  const [asking, setAsking] = useState(false);
  const [starting, setStarting] = useState(null);
  const [tab, setTab] = useState('recent');
  const [search, setSearch] = useState('');
  const words = useDeferredValue(search.trim());

  const { data: live = [] } = useQuery({
    queryKey: ['classpulse-sessions'], queryFn: () => api.get('/classpulse/sessions?limit=20'),
    select: list => list.filter(s => s.status === 'active' && !s.due_at), staleTime: 0, refetchOnMount: 'always',
  });
  const list = useInfiniteQuery({
    queryKey: ['classpulse-history', tab, words], initialPageParam: 0, placeholderData: keepPreviousData, staleTime: 0,
    queryFn: ({ pageParam }) => api.get(`/classpulse/sessions?limit=${SIZE}&offset=${pageParam}&archived=${tab === 'archived'}&search=${encodeURIComponent(words)}`),
    getNextPageParam: (last, all) => (last.length === SIZE ? all.length * SIZE : undefined),
  });
  const archive = s => api.put(`/classpulse/sessions/${s.id}/archive`, { archived: !s.archived_at })
    .then(() => qc.invalidateQueries({ queryKey: ['classpulse-history'] }), e => tell('That didn’t work', e.message));

  const addPdf = async file => {
    setStep('Opening…');
    try {
      const lesson = await api.post('/classpulse/lessons', { title: file.name.replace(/\.pdf$/i, '').slice(0, 200) || 'Untitled Lesson' });
      try {
        const { problem } = await slidesFromPdf(file, lesson.id, (n, of) => setStep(`Page ${n} of ${of}…`));
        if (problem) tell('Not every page was added', problem);
        navigate(`/classpulse/lessons/${lesson.id}/edit`);
      } catch (e) {
        await api.delete(`/classpulse/lessons/${lesson.id}`).catch(() => {}); // it is still empty
        throw e;
      }
    } catch (e) { tell('The PDF wasn’t added', e.message); setStep(null); }
  };

  const edit = can('lessons.edit');
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="ClassPulse" actions={(
        <>
          {edit && <Link to="/classpulse/lessons/new?kind=cards" className="btn-secondary">New Flashcards</Link>}
          <Link to="/classpulse/lessons" className="btn-secondary">Lesson Library</Link>
        </>
      )}>
        Interactive lessons and live answers
      </PageHeader>

      {/* The way back in after closing the lesson's tab */}
      {live.map(s => (
        <div key={s.id} className="bg-green-50 border border-green-200 rounded-xl px-5 py-4 mb-5 flex items-center justify-between gap-4 flex-wrap text-sm text-green-900">
          <div>
            <p><strong>{s.lesson_title || 'A lesson'}</strong> is live now</p>
            <p>{[s.class_name || `Code ${s.join_code?.toUpperCase()}`, `${s.student_count} joined`].join(' · ')}</p>
          </div>
          <Link to={`/classpulse/sessions/${s.id}/teach`} className="btn-primary">Back to the Lesson</Link>
        </div>
      ))}

      {edit && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-8">
          <Begin main icon={mdiGoogle} title="Use Google Slides" text="Pick a presentation from your Drive." disabled={!!step} onClick={() => navigate('/classpulse/lessons/new?from=google')} />
          <Begin icon={mdiFilePdfBox} title="Use a PDF" text={step || 'Each page becomes a slide.'} disabled={!!step} onClick={() => pdf.current.click()} />
          <Begin icon={mdiPlus} title="Start Empty" text="Build it slide by slide." disabled={!!step} onClick={() => navigate('/classpulse/lessons/new')} />
          <Begin icon={mdiPoll} title="Ask One Question" text="Live in seconds, no lesson needed." disabled={!!step} onClick={() => setAsking(true)} />
          <input ref={pdf} type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { const [file] = e.target.files; e.target.value = ''; if (file) addPdf(file); }} />
        </div>
      )}

      <div className="relative">
        <Tabs tabs={[['recent', 'Recent Sessions'], ['archived', 'Archived']]} value={tab} onChange={setTab} />
        <div className="relative mb-4 sm:absolute sm:right-0 sm:-top-3 sm:w-72">
          <Icon path={mdiMagnify} size={0.8} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 pointer-events-none" />
          <input type="search" className="input pl-10!" placeholder="Search by lesson or class" aria-label="Search by lesson or class" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
      </div>
      <SessionTable sessions={list.data?.pages.flat() || []} loading={list.isLoading} withClass onArchive={edit ? archive : null}
        empty={words ? 'No lesson or class with these words.' : tab === 'archived' ? 'Nothing is archived. Archiving takes an old session out of the list and keeps its results.' : 'No lessons taught yet.'} />
      {list.hasNextPage && <p className="text-center mt-4"><button type="button" className="btn-secondary" disabled={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>{list.isFetchingNextPage ? 'Loading…' : 'Show More'}</button></p>}

      {asking && <QuickQuestionModal onClose={() => setAsking(false)} onReady={lesson => { setAsking(false); setStarting(lesson); }} />}
      {starting && <StartSessionModal lesson={starting} onClose={() => setStarting(null)} />}
    </div>
  );
}
