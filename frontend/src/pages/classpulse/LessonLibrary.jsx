import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCardsOutline, mdiFolderOutline } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import { canInAnyClass } from '../../lib/access';
import api from '../../lib/api';
import { ask, tell } from '../../lib/ask';
import LessonStatus from '../../components/classpulse/LessonStatus';
import Modal from '../../components/Modal';
import EmptyRow from '../../components/page/EmptyRow';
import MemberRows from '../../components/page/MemberRows';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import StartSessionModal from '../../components/StartPulseSessionModal';

// ---------------------------------------------------------------------------
// Share dialog — school-wide or specific staff; lists + revokes existing
// shares. Backend enforces the district sharing policy and ownership.
// ---------------------------------------------------------------------------
function ShareLessonModal({ lesson, onClose }) {
  const qc = useQueryClient();
  const [staffSearch, setStaffSearch] = useState('');
  const [error, setError] = useState(null);

  const { data: shares = [] } = useQuery({
    queryKey: ['lesson-shares', lesson.id],
    queryFn:  () => api.get(`/classpulse/lessons/${lesson.id}/shares`),
  });

  const { data: staff = [] } = useQuery({
    queryKey: ['staff-directory', staffSearch],
    queryFn:  () => api.get(`/classpulse/staff-directory?search=${encodeURIComponent(staffSearch)}`),
    enabled:  staffSearch.trim().length >= 2,
  });

  // Optimistic school-wide toggle: flip the cached shares list immediately so
  // the checkbox responds on click, then reconcile with the server refetch.
  const addShare = useMutation({
    mutationFn: (userId) => api.post(`/classpulse/lessons/${lesson.id}/share`, { user_id: userId }),
    onMutate:   (userId) => {
      if (userId === null) {
        qc.setQueryData(['lesson-shares', lesson.id], (prev = []) =>
          prev.some(sh => sh.shared_with === null) ? prev : [...prev, { id: '_optimistic', shared_with: null }]);
      }
    },
    onSuccess:  (_, userId) => { qc.invalidateQueries({ queryKey: ['lesson-shares', lesson.id] }); setError(null); if (userId) setStaffSearch(''); },
    onError:    (e) => { setError(e.message || 'Share failed'); qc.invalidateQueries({ queryKey: ['lesson-shares', lesson.id] }); },
  });

  const removeShare = useMutation({
    mutationFn: (userId) => api.delete(`/classpulse/lessons/${lesson.id}/share`, { user_id: userId }),
    onMutate:   (userId) => {
      qc.setQueryData(['lesson-shares', lesson.id], (prev = []) =>
        prev.filter(sh => sh.shared_with !== userId));
    },
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['lesson-shares', lesson.id] }),
    onError:    () => qc.invalidateQueries({ queryKey: ['lesson-shares', lesson.id] }),
  });

  const schoolWide = shares.some(sh => sh.shared_with === null);
  const people = shares.filter(sh => sh.shared_with !== null);
  const alreadySharedIds = new Set(shares.map(sh => sh.shared_with));

  return (
    <Modal title="Share Lesson" onClose={onClose} footer={<button type="button" onClick={onClose} className="btn-primary">Done</button>}>
      <p className="font-medium text-slate-900 mb-3">{lesson.title}</p>

      <label className="flex items-start gap-3 cursor-pointer text-sm py-1">
        <input type="checkbox" checked={schoolWide} className="mt-0.5 w-4 h-4 flex-shrink-0 accent-primary-600"
          onChange={e => e.target.checked ? addShare.mutate(null) : removeShare.mutate(null)} />
        <span>
          <span className="block font-medium text-slate-800">Share with All Staff</span>
          <span className="block text-slate-500">Every teacher sees this lesson in their library (read/duplicate)</span>
        </span>
      </label>

      <label className="block mt-4">
        <span className="label">Share with a Specific Person</span>
        <input className="input" placeholder="Type a name or email (at least 2 letters)…"
          value={staffSearch} onChange={e => setStaffSearch(e.target.value)} />
      </label>
      {staffSearch.trim().length >= 2 && (
        <ul className="mt-2 border border-slate-200 rounded-xl divide-y divide-slate-100 max-h-52 overflow-y-auto text-sm">
          {staff.length === 0 && <li className="text-slate-500 px-3 py-2">No staff match</li>}
          {staff.map(u => (
            <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0">
                <span className="block text-slate-900 truncate">{u.full_name}</span>
                <span className="block text-slate-500 truncate">{u.email}</span>
              </span>
              {alreadySharedIds.has(u.id) ? <span className="text-slate-500">Shared</span> : (
                <button type="button" onClick={() => addShare.mutate(u.id)} disabled={addShare.isPending} aria-label={`Share with ${u.full_name || u.email}`}
                  className="font-medium text-primary-700 hover:underline pointer-coarse:min-h-11 px-2">Share</button>
              )}
            </li>
          ))}
        </ul>
      )}

      {people.length > 0 && (
        <div className="mt-4">
          <p className="label">Currently Shared With</p>
          <MemberRows members={people.map(sh => ({ ...sh, id: sh.shared_with }))} mayEdit busy={removeShare.isPending} onRemove={id => removeShare.mutate(id)} />
        </div>
      )}

      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Move-to-folder — pick an existing folder or type a new one; empty removes
// the lesson from its folder.
// ---------------------------------------------------------------------------
function MoveToFolderModal({ lesson, folders, onMove, moving, onClose }) {
  const [name, setName] = useState(lesson.folder || '');
  return (
    <Modal title="Move to Folder" onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary" disabled={moving}>Cancel</button>
        <button form="move-lesson" className="btn-primary" disabled={moving}>{moving ? 'Moving…' : 'Move'}</button>
      </>
    )}>
      <form id="move-lesson" onSubmit={e => { e.preventDefault(); onMove(name.trim()); }}>
        <p className="font-medium text-slate-900 mb-3">{lesson.title}</p>
        <input className="input" list="cp-folder-options" aria-label="Folder name" placeholder="Folder name (empty for no folder)"
          value={name} onChange={e => setName(e.target.value)} autoFocus />
        <datalist id="cp-folder-options">
          {folders.map(fo => <option key={fo} value={fo} />)}
        </datalist>
      </form>
    </Modal>
  );
}

export default function LessonLibrary() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [search, setSearch]       = useState('');
  const [filterStatus, setStatus] = useState('');
  const [filterTag, setTag]       = useState('');
  const [filterFolder, setFolder] = useState('');
  const navigate = useNavigate();
  const [startLesson, setStart]   = useState(null);
  const [shareLesson, setShareLesson]     = useState(null);
  const [moveLesson, setMoveLesson]       = useState(null);

  const params = new URLSearchParams();
  if (search)       params.set('search', search);
  if (filterStatus) params.set('status', filterStatus);
  if (filterTag)    params.set('tag', filterTag);
  if (filterFolder) params.set('folder', filterFolder);

  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['classpulse-lessons', search, filterStatus, filterTag, filterFolder],
    queryFn:  () => api.get(`/classpulse/lessons?${params}`),
  });

  // Unfiltered fetch drives the folder dropdown so folders stay visible
  // while one is selected.
  const { data: allLessons = [] } = useQuery({
    queryKey: ['classpulse-lessons-all-folders'],
    queryFn:  () => api.get('/classpulse/lessons'),
  });
  const allFolders = [...new Set(allLessons.map(l => l.folder).filter(Boolean))].sort();

  const allTags = [...new Set(lessons.flatMap(l => l.tags || []))].sort();

  const unarchive = useMutation({
    mutationFn: (lesson) => api.put(`/classpulse/lessons/${lesson.id}`, { title: lesson.title, status: 'draft' }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['classpulse-lessons'] }),
  });

  const moveToFolder = useMutation({
    mutationFn: ({ lesson, folder }) => api.put(`/classpulse/lessons/${lesson.id}`, { title: lesson.title, folder }),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['classpulse-lessons'] });
      qc.invalidateQueries({ queryKey: ['classpulse-lessons-all-folders'] });
      setMoveLesson(null);
    },
  });

  const duplicate = useMutation({
    mutationFn: id => api.post(`/classpulse/lessons/${id}/duplicate`, {}),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['classpulse-lessons'] }),
  });

  const archive = useMutation({
    mutationFn: id => api.put(`/classpulse/lessons/${id}/archive`, {}),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['classpulse-lessons'] }),
  });

  const remove = useMutation({
    mutationFn: id => api.delete(`/classpulse/lessons/${id}`),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['classpulse-lessons'] });
      qc.invalidateQueries({ queryKey: ['classpulse-lessons-all-folders'] });
    },
    onError: e => tell('The lesson wasn\'t deleted', e.message),
  });

  const confirmRemove = async lesson => {
    if (await ask({ title: 'Delete lesson?', text: `"${lesson.title}" will be permanently deleted.` })) remove.mutate(lesson.id);
  };

  const filtered = search || filterStatus || filterTag || filterFolder;
  const mayChange = lesson => lesson.teacher_id === user.id || canInAnyClass(user, 'lessons.edit');

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Lesson Library" actions={<><Link to="/classpulse/lessons/new?kind=cards" className="btn-secondary">New Flashcards</Link><Link to="/classpulse/lessons/new" className="btn-primary">New Lesson</Link></>} />

      <div className="flex flex-wrap gap-3 mb-4">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search lessons…" aria-label="Search lessons"
          className="input sm:w-72!" />
        <select value={filterStatus} onChange={e => setStatus(e.target.value)} aria-label="Status" className="input max-sm:w-auto! max-sm:flex-1 sm:w-40!">
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="published">Published</option>
          <option value="archived">Archived</option>
        </select>
        {allFolders.length > 0 && (
          <select value={filterFolder} onChange={e => setFolder(e.target.value)} aria-label="Folder" className="input max-sm:w-auto! max-sm:flex-1 sm:w-48!">
            <option value="">All Folders</option>
            {allFolders.map(fo => <option key={fo} value={fo}>{fo}</option>)}
          </select>
        )}
        {allTags.length > 0 && (
          <select value={filterTag} onChange={e => setTag(e.target.value)} aria-label="Tag" className="input max-sm:w-auto! max-sm:flex-1 sm:w-40!">
            <option value="">All Tags</option>
            {allTags.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
        )}
      </div>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Title</th><th>Subject</th><th>Status</th><th>Tags</th><th colSpan={2}><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody>
            {!lessons.length && (
              <EmptyRow loading={isLoading} columns={6}>
                {filtered ? 'No lessons match your filters' : 'No lessons yet. Click New Lesson to make your first one.'}
              </EmptyRow>
            )}
            {lessons.map(lesson => (
              <tr key={lesson.id} className="relative">
                <td className="max-md:pr-12!">
                  <Link to={`/classpulse/lessons/${lesson.id}/edit`} className="font-medium text-primary-700 hover:underline">{lesson.title}</Link>
                  {lesson.description && <p className="text-slate-500 line-clamp-1">{lesson.description}</p>}
                  {(lesson.folder || lesson.is_shared_with_me || lesson.kind === 'cards') && (
                    <p className="flex flex-wrap items-center gap-x-3 text-xs text-slate-500 mt-0.5">
                      {lesson.kind === 'cards' && <span className="inline-flex items-center gap-1"><Icon path={mdiCardsOutline} size={0.6} />Flashcards</span>}
                      {lesson.folder && <span className="inline-flex items-center gap-1"><Icon path={mdiFolderOutline} size={0.6} />{lesson.folder}</span>}
                      {lesson.is_shared_with_me && <span>Shared by {lesson.teacher_name}</span>}
                    </p>
                  )}
                </td>
                <td data-label="Subject">{[lesson.subject, lesson.grade_level].filter(Boolean).join(' · ') || '—'}</td>
                <td><LessonStatus status={lesson.status} /></td>
                <td className="max-md:empty:hidden">
                  {lesson.tags?.length > 0 && (
                    <span className="flex flex-wrap gap-1">{lesson.tags.slice(0, 3).map(t => <span key={t} className="badge-slate">{t}</span>)}</span>
                  )}
                </td>
                <td className="md:text-right">
                  <button type="button" onClick={() => setStart(lesson)} aria-label={`Start ${lesson.title}`} className="font-medium text-primary-700 hover:underline">Start</button>
                </td>
                <td className="text-right md:w-px max-md:absolute! max-md:right-2 max-md:top-2">
                  <RowMenu label={lesson.title} items={[
                    { label: 'Practice', onClick: () => navigate(`/classpulse/lessons/${lesson.id}/practice`) },
                    { label: 'Duplicate', onClick: () => duplicate.mutate(lesson.id), disabled: duplicate.isPending },
                    mayChange(lesson) && { label: 'Share with Staff', onClick: () => setShareLesson(lesson) },
                    mayChange(lesson) && { label: 'Move to Folder', onClick: () => setMoveLesson(lesson) },
                    mayChange(lesson) && (lesson.status === 'archived'
                      ? { label: 'Unarchive', onClick: () => unarchive.mutate(lesson) }
                      : { label: 'Archive', onClick: () => archive.mutate(lesson.id) }),
                    mayChange(lesson) && { label: 'Delete', danger: true, onClick: () => confirmRemove(lesson) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {startLesson && (
        <StartSessionModal lesson={startLesson} onClose={() => setStart(null)} />
      )}

      {shareLesson && (
        <ShareLessonModal lesson={shareLesson} onClose={() => setShareLesson(null)} />
      )}

      {moveLesson && (
        <MoveToFolderModal
          lesson={moveLesson}
          folders={allFolders}
          onMove={(folder) => moveToFolder.mutate({ lesson: moveLesson, folder })}
          moving={moveToFolder.isPending}
          onClose={() => setMoveLesson(null)}
        />
      )}
    </div>
  );
}
