import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiPlus } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { classTitle } from '../../lib/classes';
import { many } from '../../lib/filters';
import ClassPicturesModal from '../ClassPicturesModal';
import Modal from '../Modal';
import CheckWebsiteModal from './CheckWebsiteModal';

// Runs a change and refreshes the class afterwards.
function useChange(classId, mutationFn, onSuccess) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (data) => {
      qc.invalidateQueries({ queryKey: ['class', classId] });
      qc.invalidateQueries({ queryKey: ['classes'] });
      onSuccess?.(data);
    },
  });
}
const Problem = ({ error }) => (error ? <p role="alert" className="text-sm text-rose-700 mt-3">{error.message}</p> : null);

// --- Student groups ---------------------------------------------------------------
function GroupEditor({ cls, classId, group, onClose }) {
  const [name, setName] = useState(group.name || '');
  const [ids, setIds] = useState(group.student_ids || []);
  const path = `/classes/${classId}/groups`;
  const save = useChange(classId, () => (group.id ? api.put(`${path}/${group.id}`, { name, student_ids: ids }) : api.post(path, { name, student_ids: ids })), onClose);
  return (
    <Modal title={group.id ? 'Edit Group' : 'New Group'} onClose={onClose} footer={(
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={!name.trim() || save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save Group'}</button>
      </>)}>
      <label className="label" htmlFor="group-name">Name</label>
      <input id="group-name" className="input" autoFocus maxLength={100} placeholder="Lab table 1" value={name} onChange={e => setName(e.target.value)} />
      <fieldset className="mt-4">
        <legend className="label">Students ({ids.length})</legend>
        <div className="grid sm:grid-cols-2 gap-x-4 max-h-80 overflow-y-auto">
          {cls.members.map(m => (
            <label key={m.id} className="flex items-center gap-2 py-1.5 text-sm text-slate-700">
              <input type="checkbox" checked={ids.includes(m.id)} onChange={e => setIds(x => (e.target.checked ? [...x, m.id] : x.filter(i => i !== m.id)))} />
              {m.full_name || m.email}
            </label>
          ))}
        </div>
      </fieldset>
      <Problem error={save.error} />
    </Modal>
  );
}

export function GroupsTab({ cls, classId }) {
  const { can } = useAuth();
  const [editing, setEditing] = useState(null);
  const remove = useChange(classId, id => api.delete(`/classes/${classId}/groups/${id}`));
  const may = can('my_classes.edit') && cls.may_teach;
  const nameOf = id => { const m = cls.members.find(x => x.id === id); return m?.full_name || m?.email; };
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-slate-600">Groups are only for you and your co-teachers. Students don’t see them.</p>
        {may && <button className="btn-primary" onClick={() => setEditing({})}><Icon path={mdiPlus} size={0.75} />New Group</button>}
      </div>
      {cls.groups.length === 0 ? <p className="card p-10 text-center text-slate-500">No groups yet.</p> : (
        <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-5">
          {cls.groups.map(g => (
            <div key={g.id} className="card p-5 flex flex-col">
              <h2 className="font-bold text-slate-900">{g.name}</h2>
              <p className="text-xs text-slate-500">{many(g.student_ids.length, 'student')}</p>
              <p className="text-sm text-slate-700 mt-2 flex-1">{g.student_ids.map(nameOf).filter(Boolean).sort().join(', ')}</p>
              {may && (
                <div className="flex gap-5 mt-4 pt-3 border-t border-slate-100 text-sm font-semibold">
                  <button className="text-primary-700 hover:underline" onClick={() => setEditing(g)} aria-label={`Edit ${g.name}`}>Edit</button>
                  <button className="text-slate-500 hover:text-rose-700 hover:underline" disabled={remove.isPending} onClick={() => remove.mutate(g.id)} aria-label={`Delete ${g.name}`}>Delete</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <Problem error={remove.error} />
      {editing && <GroupEditor cls={cls} classId={classId} group={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

// --- Teachers ---------------------------------------------------------------------
export function TeachersTab({ cls, classId }) {
  const { can, canHere, user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const term = search.trim();
  const may = can('co_teachers.edit');
  const { data: found = [], isFetching } = useQuery({
    queryKey: ['teacher-search', classId, term], queryFn: () => api.get(`/classes/${classId}/teacher-search?search=${encodeURIComponent(term)}`), enabled: may && cls.is_main && term.length >= 2,
  });
  const add = useChange(classId, id => api.post(`/classes/${classId}/teachers`, { user_id: id }), () => setSearch(''));
  const remove = useChange(classId, id => api.delete(`/classes/${classId}/teachers/${id}`));
  const take = id => remove.mutate(id, { onSuccess: () => id === user.id && !canHere('classes.view') && navigate('/classes') });
  return (
    <div className="max-w-2xl">
      <ul className="card divide-y divide-slate-100">
        {cls.teachers.map(t => (
          <li key={t.id} className="flex items-center gap-4 px-5 py-3.5 text-sm">
            <span className="min-w-0"><b className="text-slate-900">{t.full_name || t.email}</b><span className="block text-slate-500 truncate">{t.email}</span></span>
            <span className="ml-auto text-slate-500 whitespace-nowrap">{t.main ? 'Main teacher' : 'Co-teacher'}</span>
            {!t.main && may && (cls.is_main || t.id === user.id) && (
              <button className="btn-secondary btn-sm" disabled={remove.isPending} onClick={() => take(t.id)} aria-label={`Remove ${t.full_name || t.email}`}>{t.id === user.id ? 'Leave' : 'Remove'}</button>
            )}
          </li>
        ))}
      </ul>
      {may && cls.is_main && (
        <div className="card p-5 mt-5">
          <label className="label" htmlFor="co-teacher">Add a Co-Teacher</label>
          <input id="co-teacher" type="search" className="input" placeholder="Search by name or email" value={search} onChange={e => setSearch(e.target.value)} />
          {term.length >= 2 && (
            <div className="mt-1 max-h-60 overflow-y-auto">
              {found.map(u => (
                <button key={u.id} disabled={add.isPending} onClick={() => add.mutate(u.id)} className="block w-full text-left px-2 py-1.5 text-sm rounded hover:bg-slate-50">
                  {u.full_name || u.email} <span className="text-slate-500">{u.email}</span>
                </button>
              ))}
              {!found.length && <p className="px-2 py-1.5 text-sm text-slate-500">{isFetching ? 'Searching…' : 'No other staff member has that name.'}</p>}
            </div>
          )}
          <p className="text-sm text-slate-500 mt-3">A co-teacher can start and watch this class and help its students, as you can. Only you can add teachers, or archive or combine the class.</p>
        </div>
      )}
      <Problem error={add.error || remove.error} />
    </div>
  );
}

// --- Settings ---------------------------------------------------------------------
function Setting({ title, text, children }) {
  return (
    <div className="p-5 flex flex-wrap items-center gap-4">
      <div className="flex-1 min-w-60"><h2 className="font-semibold text-slate-900">{title}</h2><p className="text-sm text-slate-500 mt-0.5">{text}</p></div>
      {children}
    </div>
  );
}

function CombineModal({ cls, classId, onClose }) {
  const { user } = useAuth();
  const [id, setId] = useState('');
  const { data: classes = [] } = useQuery({ queryKey: ['classes', 'own'], queryFn: () => api.get('/classes?own=1') });
  // Only classes they are the main teacher of.
  const choices = classes.filter(c => c.id !== classId && c.teacher_id === user.id);
  const combine = useChange(classId, () => api.post(`/classes/${classId}/combine`, { class_id: id }), onClose);
  return (
    <Modal title="Combine with Another Class" onClose={onClose} footer={(
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={!id || combine.isPending} onClick={() => combine.mutate()}>{combine.isPending ? 'Combining…' : 'Combine'}</button>
      </>)}>
      <label className="label" htmlFor="combine-with">Class</label>
      <select id="combine-with" className="input" value={id} onChange={e => setId(e.target.value)}>
        <option value="" disabled>{choices.length ? 'Choose a Class' : 'You have no other class'}</option>
        {choices.map(c => <option key={c.id} value={c.id}>{classTitle(c)}, {many(c.student_count, 'student')}</option>)}
      </select>
      <p className="text-sm text-slate-600 mt-3">Its students join {classTitle(cls)}, and it moves to Archived. Students who change classes in the school’s roster change here too. You can separate the two at any time.</p>
      <Problem error={combine.error} />
    </Modal>
  );
}

export function SettingsTab({ cls, classId }) {
  const { can } = useAuth();
  const [open, setOpen] = useState(null); // 'pictures', 'check' or 'combine'
  const may = can('my_classes.edit') && cls.is_main;
  const archive  = useChange(classId, archived => api.patch(`/classes/${classId}/archive`, { archived }));
  const separate = useChange(classId, id => api.delete(`/classes/${classId}/combine/${id}`));
  return (
    <div className="max-w-3xl">
      <div className="card divide-y divide-slate-100">
        <Setting title="Check a Website" text="See whether a website opens for the students in this class, and what blocks it.">
          <button className="btn-secondary" onClick={() => setOpen('check')}>Check</button>
        </Setting>
        {can('my_classes.edit') && cls.may_teach && (
          <Setting title="Blurred Pictures" text="Ask for a website’s pictures to be shown to this class when ClassGuard blurs them.">
            <button className="btn-secondary" onClick={() => setOpen('pictures')}>Open</button>
          </Setting>
        )}
        {cls.combined.map(c => (
          <Setting key={c.id} title={`Combined with ${classTitle(c)}`} text="Its students are in this class until you separate the two.">
            {may && <button className="btn-secondary" disabled={separate.isPending} onClick={() => separate.mutate(c.id)}>Separate</button>}
          </Setting>
        ))}
        {may && !cls.archived_at && (
          <Setting title="Combine with Another Class" text="Teach two classes as one, such as two sections in the same room.">
            <button className="btn-secondary" onClick={() => setOpen('combine')}>Combine</button>
          </Setting>
        )}
        {may && !cls.merged_into && (cls.archived_at ? (
          <Setting title="Archived" text="Bring this class back to start it again.">
            <button className="btn-primary" disabled={archive.isPending} onClick={() => archive.mutate(false)}>Bring Back</button>
          </Setting>
        ) : (
          <Setting title="Archive This Class" text="It leaves your list and can’t be started. Its past sessions stay, and you can bring it back.">
            <button className="btn-secondary" disabled={archive.isPending} onClick={() => archive.mutate(true)}>Archive</button>
          </Setting>
        ))}
      </div>
      <Problem error={archive.error || separate.error} />
      {open === 'check' && <CheckWebsiteModal classes={[cls]} classId={classId} onClose={() => setOpen(null)} />}
      {open === 'pictures' && <ClassPicturesModal classId={classId} className={classTitle(cls)} onClose={() => setOpen(null)} />}
      {open === 'combine' && <CombineModal cls={cls} classId={classId} onClose={() => setOpen(null)} />}
    </div>
  );
}
