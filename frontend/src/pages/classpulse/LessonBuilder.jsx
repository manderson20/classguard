import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams, useNavigate, useSearchParams } from 'react-router';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import LessonStatus from '../../components/classpulse/LessonStatus';
import Modal from '../../components/Modal';
import ReadySlidesModal from '../../components/classpulse/ReadySlidesModal';
import { slidesFromPdf } from '../../lib/pdfSlides';
import LessonSections from '../../components/gradebook/LessonSections';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import CardsEditor from '../../components/classpulse/CardsEditor';
import SlideEditor from '../../components/classpulse/SlideEditor';
import { VideoModal } from '../../components/classpulse/VideoEditor';
import SlideThumbs from '../../components/classpulse/SlideThumbs';
import StartSessionModal from '../../components/StartPulseSessionModal';

// ---------------------------------------------------------------------------
// Import from Google Slides — lists the teacher's own decks (read-only via
// domain-wide delegation) and appends one image page per slide.
// ---------------------------------------------------------------------------
function SlidesImportModal({ lessonId, onImported, onClose }) {
  const [search, setSearch]     = useState('');
  const [decks, setDecks]       = useState(null); // null = loading
  const [error, setError]       = useState(null);
  const [importing, setImporting] = useState(null); // deck id while running

  const load = useCallback(async (term) => {
    setDecks(null);
    setError(null);
    try {
      setDecks(await api.get(`/classpulse/google-slides/presentations?search=${encodeURIComponent(term || '')}`));
    } catch (e) {
      setError(e.message || 'Failed to list presentations');
      setDecks([]);
    }
  }, []);

  useEffect(() => { load(''); }, [load]);

  const runImport = async (deck) => {
    setImporting(deck.id);
    setError(null);
    try {
      const result = await api.post(`/classpulse/lessons/${lessonId}/import-slides`, { presentation_id: deck.id });
      onImported(result);
    } catch (e) {
      setError(e.message || 'Import failed');
      setImporting(null);
    }
  };

  return (
    <Modal title="Import from Google Slides" onClose={importing ? () => {} : onClose}
      footer={<button type="button" onClick={onClose} disabled={!!importing} className="btn-secondary">Close</button>}>
      <p className="text-sm text-slate-500 mb-4">
        Each slide becomes an image page at the end of this lesson. Your presentation isn&apos;t changed.
      </p>
      <form className="flex gap-2 mb-3" onSubmit={e => { e.preventDefault(); load(search); }}>
        <input type="search" className="input" placeholder="Search your presentations…" aria-label="Search your presentations" value={search} onChange={e => setSearch(e.target.value)} />
        <button className="btn-secondary">Search</button>
      </form>
      {error && <p className="rounded-lg bg-red-50 border border-red-200 px-4 py-3 text-sm text-red-800">{error}</p>}
      {decks === null && <p className="text-sm text-slate-500 text-center py-6">Loading your presentations…</p>}
      {decks?.length === 0 && !error && <p className="text-sm text-slate-500 text-center py-6">No presentations found.</p>}
      <ul className="divide-y divide-slate-100 text-sm">
        {decks?.map(d => (
          <li key={d.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block font-medium text-slate-900 truncate">{d.name}</span>
              <span className="block text-slate-500">Modified {new Date(d.modifiedTime).toLocaleDateString()}</span>
            </span>
            <button type="button" onClick={() => runImport(d)} disabled={!!importing} aria-label={`Import ${d.name}`} className="btn-secondary">
              {importing === d.id ? 'Importing…' : 'Import'}
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Lesson header (title / metadata editor)
// ---------------------------------------------------------------------------
function LessonHeader({ lesson, onSaved, canPresent, children }) {
  const first = `Add at least one ${lesson.kind === 'cards' ? 'card' : 'slide'} first`;
  const [open,        setOpen]        = useState(false);
  const [presenting,  setPresenting]  = useState(false);
  const navigate = useNavigate();
  const [title,       setTitle]       = useState(lesson.title || '');
  const [description, setDescription] = useState(lesson.description || '');
  const [subject,     setSubject]     = useState(lesson.subject || '');
  const [gradeLevel,  setGradeLevel]  = useState(lesson.grade_level || '');
  const [folder,      setFolderName]  = useState(lesson.folder || '');
  const [status,      setStatus]      = useState(lesson.status || 'draft');
  const [tagsInput,   setTagsInput]   = useState((lesson.tags || []).join(', '));
  const [saving,      setSaving]      = useState(false);

  const save = async () => {
    if (!title.trim()) return;
    setSaving(true);
    try {
      const updated = await api.put(`/classpulse/lessons/${lesson.id}`, {
        title: title.trim(),
        description: description || null,
        subject:     subject || null,
        grade_level: gradeLevel || null,
        folder:      folder.trim(), // '' clears the folder server-side
        status,
        tags: tagsInput.split(',').map(t => t.trim()).filter(Boolean),
      });
      onSaved(updated);
      setOpen(false);
    } catch (e) {
      tell('The lesson wasn\'t saved', e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Link to="/classpulse/lessons" className="text-sm text-primary-700 hover:underline inline-flex items-center pointer-coarse:min-h-11">← Lesson Library</Link>
      <PageHeader title={lesson.title} actions={(
        <>
          <button type="button" onClick={() => setOpen(true)} className="btn-secondary">Edit Details</button>
          {children}
          <button type="button" onClick={() => navigate(`/classpulse/lessons/${lesson.id}/practice`)} disabled={!canPresent}
            title={canPresent ? 'Try it with made-up students. Nothing is saved.' : first} className="btn-secondary">Practice</button>
          <button type="button" onClick={() => setPresenting(true)} disabled={!canPresent}
            title={canPresent ? 'Start this lesson with a class' : first} className="btn-primary">Start</button>
        </>
      )}>
        <span className="inline-flex flex-wrap items-center gap-x-3">
          <LessonStatus status={lesson.status} />
          {[lesson.subject, lesson.grade_level].filter(Boolean).join(' · ')}
        </span>
      </PageHeader>

      {canPresent && <LessonSections lessonId={lesson.id} onStart={setPresenting} />}
      {presenting && <StartSessionModal lesson={lesson} classId={typeof presenting === 'string' ? presenting : null} onClose={() => setPresenting(false)} />}

      {open && (
        <Modal title="Lesson Details" wide onClose={() => setOpen(false)} footer={(
          <>
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary">Cancel</button>
            <button form="lesson-details" disabled={saving || !title.trim()} className="btn-primary">{saving ? 'Saving…' : 'Save Lesson Details'}</button>
          </>
        )}>
        <form id="lesson-details" className="grid sm:grid-cols-2 gap-4" onSubmit={e => { e.preventDefault(); save(); }}>
          <label className="block">
            <span className="label">Title *</span>
            <input value={title} onChange={e => setTitle(e.target.value)} className="input" />
          </label>
          <label className="block">
            <span className="label">Status</span>
            <select value={status} onChange={e => setStatus(e.target.value)} className="input">
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </select>
          </label>
          <label className="block">
            <span className="label">Subject</span>
            <input value={subject} onChange={e => setSubject(e.target.value)} placeholder="e.g. Science" className="input" />
          </label>
          <label className="block">
            <span className="label">Grade Level</span>
            <input value={gradeLevel} onChange={e => setGradeLevel(e.target.value)} placeholder="e.g. 9th Grade" className="input" />
          </label>
          <label className="block">
            <span className="label">
              Folder <span className="text-slate-500 font-normal normal-case tracking-normal">(Organizes Your Library)</span>
            </span>
            <input value={folder} onChange={e => setFolderName(e.target.value)} placeholder="e.g. Biology / Unit 3" className="input" />
          </label>
          <label className="block sm:col-span-2">
            <span className="label">Description</span>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={2} className="input resize-none" />
          </label>
          <label className="block sm:col-span-2">
            <span className="label">
              Tags <span className="text-slate-500 font-normal normal-case tracking-normal">(Comma-Separated)</span>
            </span>
            <input value={tagsInput} onChange={e => setTagsInput(e.target.value)} placeholder="review, vocab, chapter 3" className="input" />
          </label>
        </form>
        </Modal>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------
// Main LessonBuilder
// ---------------------------------------------------------------------------
const count = (n, one, many) => n ? `${n} ${n === 1 ? one : many}` : null;
// What an update from Google Slides did
function WhatChanged({ changed, added, questions, skipped = [], gone = [], made, busy }) {
  if (busy) return <><strong>Students are in this lesson right now.</strong> Your changes in Google Slides aren’t here yet. End the lesson, then click Update from Google Slides.</>;
  const list = [count(changed, 'new picture', 'new pictures'), count(added, 'slide added', 'slides added'), count(questions, 'question from Google Slides', 'questions from Google Slides')].filter(Boolean);
  const many = gone.length !== 1;
  return (
    <>
      {made ? <strong>Your lesson is ready.</strong> : list.length ? <><strong>Updated from Google Slides.</strong> {list.join(', ')}. What you wrote here is still there.</> : <strong>Nothing changed in Google Slides.</strong>}
      {skipped.length > 0 && ` The question in Google Slides wasn’t used on ${skipped.length === 1 ? 'slide' : 'slides'} ${skipped.join(', ')}. ${made ? 'Open it in the panel there, and save it again.' : 'The one here was written in ClassGuard, or students have answered it.'}`}
      {gone.length > 0 && ` ${many ? 'Slides' : 'Slide'} ${gone.map(p => p.number).join(', ')} ${many ? 'aren’t' : 'isn’t'} in Google Slides any more. Delete ${many ? 'them' : 'it'} here if you don’t need ${many ? 'them' : 'it'}.`}
    </>
  );
}

export default function LessonBuilder() {
  const { id: lessonId } = useParams();
  const navigate = useNavigate();
  const isNew = !lessonId || lessonId === 'new';

  const [lesson,     setLesson]     = useState(null);
  const [pages,      setPages]      = useState([]);
  const [activePageId, setActivePid] = useState(null);
  const [adding, setAdding] = useState(false);
  const pictures = useRef(null);
  const [params] = useSearchParams();
  const kind = params.get('kind') === 'cards' ? 'cards' : 'slides';
  const [cardCount, setCardCount] = useState(0);
  const fromGoogle = params.get('from') === 'google'; // chosen on the start page
  const [showSlidesImport, setShowSlidesImport] = useState(fromGoogle);
  const [showReady, setShowReady] = useState(false);
  const pdf = useRef(null);
  const [step, setStep] = useState(null); // of a PDF
  const [addingVideo, setAddingVideo] = useState(false);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState(null);
  const [creating,   setCreating]   = useState(false);
  const [updated, setUpdated] = useState(null); // what the last update from Google Slides changed

  const deck = params.get('slides'); // opened from the ClassGuard panel in Google Slides

  // Create a brand-new lesson then redirect into edit mode
  useEffect(() => {
    if (!isNew) return;
    setCreating(true);
    if (deck) {
      api.post('/classpulse/open-slides', { presentation_id: deck })
        .then(({ id, updated, skipped, busy }) => {
          setCreating(false);
          setUpdated(updated || (busy ? { busy } : skipped?.length ? { made: true, skipped, gone: [] } : null));
          navigate(`/classpulse/lessons/${id}/edit`, { replace: true });
        })
        .catch(e => { setError(e.message || 'The presentation wasn’t opened'); setCreating(false); setLoading(false); });
      return;
    }
    api.post('/classpulse/lessons', { title: kind === 'cards' ? 'Untitled Flashcards' : 'Untitled Lesson', kind })
      .then(created => {
        // React Router preserves this component's state across the
        // /lessons/new -> /lessons/:id/edit navigate() (it doesn't remount),
        // so `creating` must be reset here on success too -- the render
        // guard below checks `creating` first, and it previously only ever
        // got reset in the .catch() branch, leaving a real, successfully
        // created+loaded lesson stuck on "Creating lesson..." forever.
        setCreating(false);
        navigate(`/classpulse/lessons/${created.id}/edit${fromGoogle ? '?from=google' : ''}`, { replace: true });
      })
      .catch(e => {
        setError(e.message || 'Failed to create lesson');
        setCreating(false);
        setLoading(false);
      });
  }, [isNew, navigate, kind, fromGoogle, deck]);

  // Fetch lesson (only when we have a real ID).
  // Guard on isNew only — not on creating, which stays true until the component
  // re-renders after the navigate() call and would block this effect from running.
  useEffect(() => {
    if (isNew) return;
    setLoading(true);
    api.get(`/classpulse/lessons/${lessonId}`)
      .then(data => {
        // API returns the lesson object directly with pages already nested
        // (each page has .questions, each question has .options — see getLessonDetail()).
        setLesson(data);
        setCardCount(data.cards?.length || 0);
        const sorted = [...(data.pages || [])].sort((a, b) => a.position - b.position);
        setPages(sorted);
        setActivePid(sorted[0]?.id || null);
      })
      .catch(e => setError(e.message || 'Failed to load lesson'))
      .finally(() => setLoading(false));
  }, [lessonId, isNew]);

  const activePage = pages.find(p => p.id === activePageId) || null;

  const reorder = async order => {
    setPages(order);
    try {
      await api.put(`/classpulse/lessons/${lessonId}/pages/reorder`, { order: order.map(p => p.id) });
      setPages(now => now.map((p, i) => ({ ...p, position: i + 1 })));
    } catch (e) {
      tell('The slides weren\'t moved', e.message);
    }
  };
  const movePage = step => {
    const order = [...pages];
    const at = order.indexOf(activePage);
    [order[at + step], order[at]] = [order[at], order[at + step]];
    reorder(order);
  };

  // New slides go after the one that is open
  const place = added => {
    const at = activePage ? pages.indexOf(activePage) + 1 : pages.length;
    const order = [...pages.slice(0, at), ...added.map(p => ({ questions: [], ...p })), ...pages.slice(at)];
    if (at === pages.length) setPages(order); else reorder(order);
    setActivePid(added[0].id);
  };

  const addSlides = async files => {
    setAdding(true);
    const added = [];
    try {
      for (const file of files.length ? files : [null]) {
        const page = await api.post(`/classpulse/lessons/${lessonId}/pages`, {});
        added.push(page);
        if (!file) continue;
        const form = new FormData();
        form.append('file', file);
        Object.assign(page, await api.post(`/classpulse/pages/${page.id}/image`, form));
      }
    } catch (e) {
      tell('Not every slide was added', e.message);
    }
    if (added.length) place(added);
    setAdding(false);
  };

  const addPdf = async file => {
    setAdding(true);
    try {
      const { slides, problem } = await slidesFromPdf(file, lessonId, (n, of) => setStep(`Page ${n} of ${of}…`));
      place(slides);
      if (problem) tell('Not every page was added', problem);
    } catch (e) { tell('The PDF wasn’t added', e.message); }
    setStep(null);
    setAdding(false);
  };

  const updateSlides = async () => {
    setAdding(true);
    try {
      const result = await api.post(`/classpulse/lessons/${lessonId}/update-slides`, {});
      setPages(result.pages);
      setUpdated(result);
    } catch (e) {
      tell('The slides weren’t updated', e.message);
    }
    setAdding(false);
  };

  const onPage = (id, change) => setPages(prev => prev.map(p => p.id === id ? change(p) : p));

  const onPageDeleted = id => {
    const at = pages.findIndex(p => p.id === id);
    const left = pages.filter(p => p.id !== id);
    setPages(left);
    setActivePid(left[Math.min(at, left.length - 1)]?.id || null);
  };

  const onLessonSaved = (updated) => setLesson(l => ({ ...l, ...updated }));

  if (creating || (isNew && !error)) {
    return (
      <div className="p-10 text-center">
        <div className="text-slate-500 text-sm">Creating lesson…</div>
      </div>
    );
  }

  if (loading) {
    return (
      <div className="p-10 text-center">
        <div className="text-slate-500 text-sm">Loading…</div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-10 text-center">
        <div>
          <p className="text-red-700 font-medium mb-3">{error}</p>
          <button onClick={() => navigate('/classpulse/lessons')} className="btn-secondary">
            Back to Library
          </button>
        </div>
      </div>
    );
  }

  if (lesson?.kind === 'cards') {
    const quiz = () => api.post(`/classpulse/lessons/${lesson.id}/quiz`, {})
      .then(made => navigate(`/classpulse/lessons/${made.id}/edit`), e => tell('The quiz wasn’t made', e.message));
    return (
      <div className="p-4 sm:p-6 max-w-7xl mx-auto">
        <LessonHeader lesson={lesson} onSaved={onLessonSaved} canPresent={cardCount > 0}>
          <button type="button" onClick={quiz} disabled={cardCount < 2} title="A new lesson with a multiple choice question for each card" className="btn-secondary">Make a Quiz</button>
        </LessonHeader>
        <CardsEditor key={lesson.id} lesson={lesson} onCount={setCardCount} />
      </div>
    );
  }

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      {lesson && (
        <LessonHeader
          lesson={lesson}
          onSaved={onLessonSaved}
          canPresent={pages.length > 0}
        />
      )}

      {showReady && <ReadySlidesModal lessonId={lessonId} onClose={() => setShowReady(false)} onAdded={added => { setShowReady(false); place(added); }} />}
      <input ref={pdf} type="file" accept="application/pdf,.pdf" className="hidden" onChange={e => { const [file] = e.target.files; e.target.value = ''; if (file) addPdf(file); }} />
      {showSlidesImport && (
        <SlidesImportModal
          lessonId={lessonId}
          onClose={() => setShowSlidesImport(false)}
          onImported={({ pages: newPages }) => {
            setShowSlidesImport(false);
            if (newPages.length) place(newPages);
          }}
        />
      )}

      {addingVideo && (
        <VideoModal title="Add a Video" allowed={lesson?.videos_allowed} onClose={() => setAddingVideo(false)}
          getPage={() => api.post(`/classpulse/lessons/${lessonId}/pages`, {})}
          dropPage={page => api.delete(`/classpulse/lessons/${lessonId}/pages/${page.id}`).catch(() => {})}
          onDone={(page, video) => { place([{ ...page, video }]); setAddingVideo(false); }} />
      )}

      <input ref={pictures} type="file" accept="image/png,image/jpeg" multiple className="hidden"
        onChange={e => { const files = [...e.target.files]; e.target.value = ''; if (files.length) addSlides(files); }} />

      {!pages.length && (
        <div className="card p-8 text-center">
          <h2 className="text-lg font-semibold text-slate-900">Where Do Your Slides Come From?</h2>
          <p role="status" className="text-slate-600 mt-1 mb-5">{step || 'You choose how students answer each slide next.'}</p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 max-w-4xl mx-auto">
            {[['Google Slides', 'Pick a presentation from your Drive.', () => setShowSlidesImport(true)],
              ['PDF', 'Each page becomes a slide.', () => pdf.current.click()],
              ['Ready-Made Slides', 'Warm-ups, checks and ways to end a lesson.', () => setShowReady(true)],
              ['Pictures', 'Each picture becomes a slide.', () => pictures.current.click()],
              ['Video', 'It stops where you want to ask something.', () => setAddingVideo(true)],
              ['Start Empty', 'Write the slides here.', () => addSlides([])]].map(([title, text, go]) => (
              <button key={title} type="button" disabled={adding} onClick={go} className="rounded-xl border border-slate-300 p-4 text-left hover:border-primary-600 disabled:opacity-50">
                <span className="block font-semibold text-primary-800">{title}</span><span className="block text-sm text-slate-600 mt-0.5">{text}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {updated && (
        <div role="status" className="rounded-xl border border-green-200 bg-green-50 px-4 py-3 mb-5 text-sm text-green-900 flex items-start gap-4">
          <p className="flex-1"><WhatChanged {...updated} /></p>
          <button type="button" onClick={() => setUpdated(null)} className="font-semibold hover:underline">Close</button>
        </div>
      )}

      {pages.length > 0 && (
        <div className="grid lg:grid-cols-[12.5rem_minmax(0,1fr)] gap-5 items-start">
          <div className={activePage ? 'max-lg:hidden' : ''}>
            <div className="card p-1.5 lg:max-h-[calc(100vh-15rem)] lg:overflow-y-auto">
              <SlideThumbs pages={pages} selected={activePage?.id} onSelect={setActivePid} />
            </div>
            <div className="mt-3"><RowMenu text={adding ? step || 'Working…' : 'Add Slide'} items={[
              { label: 'Empty Slide', disabled: adding, onClick: () => addSlides([]) },
              { label: 'Ready-Made Slides', disabled: adding, onClick: () => setShowReady(true) },
              { label: 'Pictures', disabled: adding, onClick: () => pictures.current.click() },
              { label: 'Video', disabled: adding, onClick: () => setAddingVideo(true) },
              { label: 'From a PDF', disabled: adding, onClick: () => pdf.current.click() },
              { label: 'From Google Slides', disabled: adding, onClick: () => setShowSlidesImport(true) },
              pages.some(p => p.google_slide_id || (p.image_url && lesson?.google_presentation_id)) && { label: 'Update from Google Slides', disabled: adding, onClick: updateSlides },
            ]} /></div>
          </div>
          {activePage && (
            <div className="min-w-0">
              <button type="button" onClick={() => setActivePid(null)} className="lg:hidden text-sm text-primary-700 hover:underline pointer-coarse:min-h-11 mb-2">← All Slides</button>
              <SlideEditor
                key={activePage.id}
                page={activePage}
                number={pages.indexOf(activePage) + 1}
                count={pages.length}
                lessonId={lessonId}
                videosAllowed={lesson?.videos_allowed}
                drawingAllowed={lesson?.drawing_allowed !== false}
                onPage={change => onPage(activePage.id, change)}
                onDeleted={onPageDeleted}
                onMove={movePage}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
