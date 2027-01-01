import { useState, useEffect, useCallback, useRef } from 'react';
import { Link, useParams, useNavigate } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiArrowDown, mdiArrowUp, mdiCheck, mdiClose } from '@mdi/js';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import LessonStatus from '../../components/classpulse/LessonStatus';
import Modal from '../../components/Modal';
import ListPanels from '../../components/page/ListPanels';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import StartSessionModal from '../../components/StartPulseSessionModal';
import AuthedImage from '../../components/AuthedImage';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------
const QUESTION_TYPES = [
  { value: 'multiple_choice', label: 'Multiple Choice' },
  { value: 'true_false',      label: 'True / False'    },
  { value: 'short_answer',    label: 'Short Answer'    },
  { value: 'exit_ticket',     label: 'Exit Ticket'     },
];

const PAGE_TYPES = [
  { value: 'content',      label: 'Content Slide'  },
  { value: 'question',     label: 'Question Slide' },
  { value: 'exit_ticket',  label: 'Exit Ticket'    },
];

const LINK = 'text-sm font-medium text-primary-700 hover:underline disabled:opacity-40 pointer-coarse:min-h-11';
const ICON_BUTTON = 'inline-flex items-center justify-center rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-30 pointer-coarse:min-h-11 pointer-coarse:min-w-11';
const failed = what => e => tell(what, e.message);

// ---------------------------------------------------------------------------
// Option editor (for MC / True-False)
// ---------------------------------------------------------------------------
function OptionEditor({ options, onChange }) {
  const add = () => onChange([...options, { text: '', is_correct: false }]);
  const update = (i, patch) => onChange(options.map((o, idx) => idx === i ? { ...o, ...patch } : o));
  const remove = i => onChange(options.filter((_, idx) => idx !== i));
  const markCorrect = i => onChange(options.map((o, idx) => ({ ...o, is_correct: idx === i })));

  return (
    <div className="space-y-2">
      {options.map((opt, i) => (
        <div key={i} className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => markCorrect(i)}
            title="Mark as correct"
            aria-label={`Mark option ${i + 1} as correct`}
            aria-pressed={!!opt.is_correct}
            className="inline-flex items-center justify-center flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-9"
          >
            <span className={`w-5 h-5 rounded-full border-2 inline-flex items-center justify-center text-white ${
              opt.is_correct ? 'bg-green-600 border-green-600' : 'border-slate-300 hover:border-green-500'
            }`}>{opt.is_correct && <Icon path={mdiCheck} size={0.6} />}</span>
          </button>
          <input
            value={opt.text}
            onChange={e => update(i, { text: e.target.value })}
            placeholder={`Option ${i + 1}`}
            aria-label={`Option ${i + 1}`}
            className="input"
          />
          <button
            type="button"
            onClick={() => remove(i)}
            aria-label={`Remove option ${i + 1}`}
            title="Remove"
            className={ICON_BUTTON}
          >
            <Icon path={mdiClose} size={0.7} />
          </button>
        </div>
      ))}
      {options.length < 8 && (
        <button
          type="button"
          onClick={add}
          className={LINK}
        >
          Add Option
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Question editor — inline within a page
// ---------------------------------------------------------------------------
function QuestionEditor({ question, pageId, onSaved, onDeleted }) {
  const [prompt,    setPrompt]    = useState(question.prompt || '');
  const [options,   setOptions]   = useState(question.options || []);
  const [settings,  setSettings]  = useState(question.settings || {});
  const [saving,    setSaving]    = useState(false);
  const [dirty,     setDirty]     = useState(false);

  const isNew = question.id === '_new';

  const needsOptions = ['multiple_choice', 'true_false'].includes(question.question_type);

  const save = useCallback(async () => {
    if (!prompt.trim()) return;
    setSaving(true);
    try {
      if (isNew) {
        const created = await api.post(`/classpulse/pages/${pageId}/questions`, {
          question_type: question.question_type,
          prompt: prompt.trim(),
          options: needsOptions ? options.filter(o => o.text.trim()) : [],
          settings,
        });
        onSaved(created);
      } else {
        const updated = await api.put(`/classpulse/questions/${question.id}`, {
          prompt: prompt.trim(),
          options: needsOptions ? options.filter(o => o.text.trim()) : undefined,
          settings,
        });
        onSaved(updated);
      }
      setDirty(false);
    } catch (e) {
      tell('The question wasn\'t saved', e.message);
    } finally {
      setSaving(false);
    }
  }, [prompt, options, settings, isNew, question, pageId, needsOptions, onSaved]);

  const del = async () => {
    if (isNew) { onDeleted(question.id); return; }
    if (!await ask({ title: 'Delete this question?' })) return;
    await api.delete(`/classpulse/questions/${question.id}`).then(() => onDeleted(question.id), failed('The question wasn\'t deleted'));
  };

  return (
    <div className="border border-slate-200 rounded-xl p-4 space-y-3 bg-white">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold text-sm text-slate-900">
          {QUESTION_TYPES.find(t => t.value === question.question_type)?.label || question.question_type}
        </span>
        <button type="button" onClick={del} className="text-sm font-medium text-red-700 hover:underline pointer-coarse:min-h-11">Delete</button>
      </div>

      <textarea
        value={prompt}
        onChange={e => { setPrompt(e.target.value); setDirty(true); }}
        placeholder="Question prompt…"
        aria-label="Question prompt"
        rows={2}
        className="input resize-none"
      />

      {needsOptions && (
        <OptionEditor
          options={options}
          onChange={opts => { setOptions(opts); setDirty(true); }}
        />
      )}

      {question.question_type === 'true_false' && options.length === 0 && (
        <p className="text-sm text-slate-500">
          True/False questions use "True" and "False" as options. ClassGuard adds them when you save.
        </p>
      )}

      {question.question_type === 'short_answer' && (
        <label className="flex items-center gap-2">
          <span className="text-sm text-slate-600">Maximum Characters:</span>
          <input
            type="number"
            min={50}
            max={2000}
            value={settings.max_chars || 500}
            onChange={e => { setSettings(s => ({ ...s, max_chars: parseInt(e.target.value) || 500 })); setDirty(true); }}
            className="input w-24!"
          />
        </label>
      )}

      <div className="flex justify-end">
        <button
          onClick={save}
          disabled={saving || !prompt.trim() || !dirty}
          className="btn-primary"
        >
          {saving ? 'Saving…' : isNew ? 'Add Question' : 'Save'}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page editor — right panel
// ---------------------------------------------------------------------------
function PageEditor({ page, number, count, lessonId, onPageUpdated, onPageDeleted, onQuestions, onMove }) {
  const [title,        setTitle]        = useState(page.title || '');
  const [body,         setBody]         = useState(page.body || '');
  const [teacherNotes, setTeacherNotes] = useState(page.teacher_notes || '');
  const [instructions, setInstructions] = useState(page.student_instructions || '');
  const [questions,    setQuestions]    = useState(page.questions || []);
  const [saving,       setSaving]       = useState(false);
  const [addQType,     setAddQType]     = useState('');
  const [imageBusy,    setImageBusy]    = useState(false);
  const [imageError,   setImageError]   = useState(null);
  const fileRef = useRef(null);

  const onImageChosen = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { setImageError('Image too large (maximum 10 MB)'); return; }
    setImageBusy(true);
    setImageError(null);
    try {
      const form = new FormData();
      form.append('file', file);
      const updated = await api.post(`/classpulse/pages/${page.id}/image`, form);
      onPageUpdated({ ...page, ...updated, questions });
    } catch (err) {
      setImageError(err.message || 'Upload failed');
    } finally {
      setImageBusy(false);
    }
  };

  const removeImage = async () => {
    setImageBusy(true);
    try {
      await api.delete(`/classpulse/pages/${page.id}/image`);
      onPageUpdated({ ...page, image_url: null, questions });
    } finally {
      setImageBusy(false);
    }
  };

  // Re-sync when parent switches to a different page
  useEffect(() => {
    setTitle(page.title || '');
    setBody(page.body || '');
    setTeacherNotes(page.teacher_notes || '');
    setInstructions(page.student_instructions || '');
    setQuestions(page.questions || []);
    setAddQType('');
  }, [page.id]);

  const savePage = async () => {
    setSaving(true);
    try {
      const updated = await api.put(`/classpulse/lessons/${lessonId}/pages/${page.id}`, {
        title:               title   || null,
        body:                body    || null,
        teacher_notes:       teacherNotes || null,
        student_instructions: instructions || null,
      });
      onPageUpdated({ ...page, ...updated });
    } catch (e) {
      tell('The slide wasn\'t saved', e.message);
    } finally {
      setSaving(false);
    }
  };

  const deletePage = async () => {
    if (!await ask({ title: 'Delete this slide?' })) return;
    await api.delete(`/classpulse/lessons/${lessonId}/pages/${page.id}`).then(() => onPageDeleted(page.id), failed('The slide wasn\'t deleted'));
  };

  const addQuestion = () => {
    if (!addQType) return;
    const stub = {
      id:            '_new',
      question_type: addQType,
      prompt:        '',
      options:       addQType === 'true_false'
        ? [{ text: 'True', is_correct: false }, { text: 'False', is_correct: false }]
        : addQType === 'multiple_choice' ? [{ text: '', is_correct: false }, { text: '', is_correct: false }]
        : [],
      settings: {},
    };
    setQuestions(qs => [...qs, stub]);
    setAddQType('');
  };

  // The lesson keeps them too, or they would be gone when you come back to this slide.
  const keepQuestions = next => {
    setQuestions(next);
    onQuestions(page.id, next.filter(q => q.id !== '_new'));
  };
  const onQuestionSaved = saved => keepQuestions(
    questions.map(q => (q.id === '_new' || q.id === saved.id) ? { ...q, ...saved } : q));
  const onQuestionDeleted = id => keepQuestions(questions.filter(q => q.id !== id));

  const showBody         = page.content_type === 'content' || !page.content_type;
  const showQuestions    = page.content_type === 'question' || page.content_type === 'exit_ticket';

  return (
    <div className="card p-5 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="font-semibold text-slate-900">
          {PAGE_TYPES.find(t => t.value === page.content_type)?.label || 'Slide'} <span className="font-normal text-slate-500">· {number} of {count}</span>
        </h3>
        <div className="flex items-center gap-1">
          <button type="button" onClick={() => onMove(-1)} disabled={number === 1} title="Move up" aria-label="Move up" className={ICON_BUTTON}><Icon path={mdiArrowUp} size={0.8} /></button>
          <button type="button" onClick={() => onMove(1)} disabled={number === count} title="Move down" aria-label="Move down" className={ICON_BUTTON}><Icon path={mdiArrowDown} size={0.8} /></button>
          <button type="button" onClick={deletePage} className="text-sm font-medium text-red-700 hover:underline ml-2 pointer-coarse:min-h-11">Delete Slide</button>
        </div>
      </div>

      {/* Title */}
      <div>
        <label className="label">Slide Title</label>
        <input
          value={title}
          onChange={e => setTitle(e.target.value)}
          placeholder="Add a title…"
          className="input"
        />
      </div>

      {/* Page image — imported Google Slide or a directly uploaded
          graphic/diagram */}
      {page.image_url && (
        <div>
          <AuthedImage
            key={page.image_url}
            src={`/api/v1/classpulse/slide-image/${page.id}`}
            alt={page.title || 'Slide'}
            className="w-full rounded-xl border border-slate-200"
          />
          <button
            type="button"
            onClick={removeImage}
            disabled={imageBusy}
            className="text-sm font-medium text-red-700 hover:underline mt-2 pointer-coarse:min-h-11"
          >
            Remove Image
          </button>
        </div>
      )}
      {!page.image_url && (
        <div>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg"
            className="hidden"
            onChange={onImageChosen}
          />
          <button
            type="button"
            onClick={() => fileRef.current?.click()}
            disabled={imageBusy}
            className="btn-secondary"
          >
            {imageBusy ? 'Uploading…' : 'Add an Image or Diagram'}
          </button>
          {imageError && <p className="text-sm text-red-700 mt-2">{imageError}</p>}
        </div>
      )}

      {/* Body — content slides */}
      {showBody && (
        <div>
          <label className="label">Content</label>
          <textarea
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder="Slide content, instructions, discussion prompt…"
            rows={5}
            className="input resize-y"
          />
        </div>
      )}

      {/* Student instructions */}
      <div>
        <label className="label">
          Student Instructions <span className="text-slate-500 font-normal normal-case tracking-normal">(Shown on Join Page)</span>
        </label>
        <textarea
          value={instructions}
          onChange={e => setInstructions(e.target.value)}
          placeholder="e.g. 'Read the paragraph, then answer the question below'"
          rows={2}
          className="input resize-none"
        />
      </div>

      {/* Teacher notes */}
      <div>
        <label className="label">
          Teacher Notes <span className="text-slate-500 font-normal normal-case tracking-normal">(Not Shown to Students)</span>
        </label>
        <textarea
          value={teacherNotes}
          onChange={e => setTeacherNotes(e.target.value)}
          placeholder="Discussion tips, pacing notes, answers…"
          rows={2}
          className="input resize-none"
        />
      </div>

      <button type="button" onClick={savePage} disabled={saving} className="btn-primary">
        {saving ? 'Saving…' : 'Save Slide'}
      </button>

      {/* Questions section */}
      {(showQuestions || questions.length > 0) && (
        <div className="pt-5 border-t border-slate-200 space-y-4">
          <h3 className="font-semibold text-slate-900">Questions</h3>

          {questions.map(q => (
            <QuestionEditor
              key={q.id}
              question={q}
              pageId={page.id}
              onSaved={onQuestionSaved}
              onDeleted={onQuestionDeleted}
            />
          ))}

          <div className="flex gap-2">
            <select
              value={addQType}
              onChange={e => setAddQType(e.target.value)}
              aria-label="Type of question"
              className="input sm:w-64!"
            >
              <option value="">Add a Question…</option>
              {QUESTION_TYPES.map(t => (
                <option key={t.value} value={t.value}>{t.label}</option>
              ))}
            </select>
            <button
              onClick={addQuestion}
              disabled={!addQType}
              className="btn-secondary"
            >
              Add
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Add-page panel
// ---------------------------------------------------------------------------
function AddPagePanel({ lessonId, currentPageCount, onAdded, onCancel }) {
  const [contentType, setContentType] = useState('content');
  const [title, setTitle]             = useState('');
  const [adding, setAdding]           = useState(false);

  const submit = async () => {
    setAdding(true);
    try {
      const page = await api.post(`/classpulse/lessons/${lessonId}/pages`, {
        content_type: contentType,
        title:        title || null,
        position:     currentPageCount + 1,
      });
      onAdded(page);
    } catch (e) {
      tell('The slide wasn\'t added', e.message);
    } finally {
      setAdding(false);
    }
  };

  return (
    <Modal title="Add Slide" onClose={onCancel} footer={(
      <>
        <button type="button" onClick={onCancel} className="btn-secondary">Cancel</button>
        <button form="add-slide" disabled={adding} className="btn-primary">{adding ? 'Adding…' : 'Add Slide'}</button>
      </>
    )}>
      <form id="add-slide" className="space-y-4" onSubmit={e => { e.preventDefault(); submit(); }}>
        <label className="block">
          <span className="label">Type</span>
          <select value={contentType} onChange={e => setContentType(e.target.value)} className="input">
            {PAGE_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <label className="block">
          <span className="label">Slide Title (Optional)</span>
          <input value={title} onChange={e => setTitle(e.target.value)} className="input" autoFocus />
        </label>
      </form>
    </Modal>
  );
}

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
function LessonHeader({ lesson, onSaved, canPresent, onImportSlides }) {
  const [open,        setOpen]        = useState(false);
  const [presenting,  setPresenting]  = useState(false);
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
          <button type="button" onClick={onImportSlides} className="btn-secondary"
            title="Import a Google Slides presentation. Each slide becomes an image page.">Import Slides</button>
          <button type="button" onClick={() => window.open(`/classpulse/lessons/${lesson.id}/preview`, '_blank', 'noopener')} disabled={!canPresent}
            title={canPresent ? 'See exactly what students will see (opens in a new tab)' : 'Add at least one slide first'} className="btn-secondary">Preview</button>
          <button type="button" onClick={() => setPresenting(true)} disabled={!canPresent}
            title={canPresent ? 'Start a live session with this lesson' : 'Add at least one slide first'} className="btn-primary">Present</button>
        </>
      )}>
        <span className="inline-flex flex-wrap items-center gap-x-3">
          <LessonStatus status={lesson.status} />
          {[lesson.subject, lesson.grade_level].filter(Boolean).join(' · ')}
        </span>
      </PageHeader>

      {presenting && <StartSessionModal lesson={lesson} onClose={() => setPresenting(false)} />}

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
export default function LessonBuilder() {
  const { id: lessonId } = useParams();
  const navigate = useNavigate();
  const isNew = !lessonId || lessonId === 'new';

  const [lesson,     setLesson]     = useState(null);
  const [pages,      setPages]      = useState([]);
  const [activePageId, setActivePid] = useState(null);
  const [showAddPage, setShowAdd]   = useState(false);
  const [showSlidesImport, setShowSlidesImport] = useState(false);
  const [loading,    setLoading]    = useState(true);
  const [error,      setError]      = useState(null);
  const [creating,   setCreating]   = useState(false);

  // Create a brand-new lesson then redirect into edit mode
  useEffect(() => {
    if (!isNew) return;
    setCreating(true);
    api.post('/classpulse/lessons', { title: 'Untitled Lesson', status: 'draft' })
      .then(created => {
        // React Router preserves this component's state across the
        // /lessons/new -> /lessons/:id/edit navigate() (it doesn't remount),
        // so `creating` must be reset here on success too -- the render
        // guard below checks `creating` first, and it previously only ever
        // got reset in the .catch() branch, leaving a real, successfully
        // created+loaded lesson stuck on "Creating lesson..." forever.
        setCreating(false);
        navigate(`/classpulse/lessons/${created.id}/edit`, { replace: true });
      })
      .catch(e => {
        setError(e.message || 'Failed to create lesson');
        setCreating(false);
        setLoading(false);
      });
  }, [isNew, navigate]);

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
        const sorted = [...(data.pages || [])].sort((a, b) => a.position - b.position);
        setPages(sorted);
        setActivePid(sorted[0]?.id || null);
      })
      .catch(e => setError(e.message || 'Failed to load lesson'))
      .finally(() => setLoading(false));
  }, [lessonId, isNew]);

  const activePage = pages.find(p => p.id === activePageId) || null;

  const movePage = async (idx, step) => {
    const newOrder = [...pages];
    [newOrder[idx + step], newOrder[idx]] = [newOrder[idx], newOrder[idx + step]];
    setPages(newOrder);
    try {
      await api.put(`/classpulse/lessons/${lessonId}/pages/reorder`, {
        order: newOrder.map(p => p.id),
      });
    } catch (e) {
      tell('The slide wasn\'t moved', e.message);
    }
    // Re-fetch to get canonical positions
    const data = await api.get(`/classpulse/lessons/${lessonId}`);
    const sorted = [...(data.pages || [])].sort((a, b) => a.position - b.position);
    setPages(prev => sorted.map(p => ({
      ...p,
      questions: prev.find(x => x.id === p.id)?.questions || [],
    })));
  };

  const onQuestions = (id, questions) => setPages(prev => prev.map(p => p.id === id ? { ...p, questions } : p));

  const onPageAdded = (page) => {
    const newPage = { ...page, questions: [] };
    setPages(prev => [...prev, newPage].sort((a, b) => a.position - b.position));
    setActivePid(page.id);
    setShowAdd(false);
  };

  const onPageUpdated = (updated) => {
    setPages(prev => prev.map(p => p.id === updated.id ? { ...updated, questions: p.questions } : p));
  };

  const onPageDeleted = (id) => {
    setPages(prev => {
      const remaining = prev.filter(p => p.id !== id);
      setActivePid(remaining[0]?.id || null);
      return remaining;
    });
  };

  const onLessonSaved = (updated) => setLesson(updated);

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

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      {lesson && (
        <LessonHeader
          lesson={lesson}
          onSaved={onLessonSaved}
          canPresent={pages.length > 0}
          onImportSlides={() => setShowSlidesImport(true)}
        />
      )}

      {showSlidesImport && (
        <SlidesImportModal
          lessonId={lessonId}
          onClose={() => setShowSlidesImport(false)}
          onImported={({ pages: newPages }) => {
            setShowSlidesImport(false);
            setPages(prev => {
              const merged = [...prev, ...newPages.map(p => ({ ...p, questions: [] }))]
                .sort((a, b) => a.position - b.position);
              return merged;
            });
            if (newPages[0]) setActivePid(newPages[0].id);
          }}
        />
      )}

      <SectionHeader title="Slides" actions={<button type="button" onClick={() => setShowAdd(true)} className="btn-secondary">Add Slide</button>} />

      <ListPanels
        label="Slides"
        empty="Add your first slide to get started"
        hint="Select a slide to edit"
        back="← All slides"
        selected={activePage?.id}
        onSelect={setActivePid}
        items={pages.map((p, i) => ({
          id: p.id,
          title: `${i + 1}. ${p.title || 'Untitled'}`,
          note: [
            PAGE_TYPES.find(t => t.value === p.content_type)?.label || 'Slide',
            p.questions?.length > 0 && `${p.questions.length} question${p.questions.length > 1 ? 's' : ''}`,
          ].filter(Boolean).join(' · '),
        }))}
      >
        {activePage && (
          <PageEditor
            key={activePage.id}
            page={activePage}
            number={pages.indexOf(activePage) + 1}
            count={pages.length}
            lessonId={lessonId}
            onPageUpdated={onPageUpdated}
            onPageDeleted={onPageDeleted}
            onQuestions={onQuestions}
            onMove={step => movePage(pages.indexOf(activePage), step)}
          />
        )}
      </ListPanels>

      {showAddPage && (
        <AddPagePanel lessonId={lessonId} currentPageCount={pages.length} onAdded={onPageAdded} onCancel={() => setShowAdd(false)} />
      )}
    </div>
  );
}
