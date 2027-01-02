import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

// Makes a class by hand, for schools without a roster source or for testing.
// The teacher starts as the person making it.
export default function NewClassModal({ onClose }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [name, setName]       = useState('');
  const [teacher, setTeacher] = useState({ id: user.id, label: `${user.full_name || user.email} (You)` });
  const [search, setSearch]   = useState('');

  const term = search.trim();
  const { data } = useQuery({
    queryKey: ['staff-search', term],
    queryFn:  () => api.get(`/users?staff=1&limit=8&search=${encodeURIComponent(term)}`),
    enabled:  !teacher && term.length >= 2,
  });

  const create = useMutation({
    mutationFn: () => api.post('/classes', { name: name.trim(), teacher_id: teacher.id }),
    onSuccess:  (cls) => {
      qc.invalidateQueries({ queryKey: ['classes'] });
      navigate(`/classes/${cls.id}`);
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="New Class" className="bg-white rounded-2xl shadow-2xl max-h-full overflow-y-auto w-full max-w-md">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-900 text-lg">New Class</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 text-xl leading-none">✕</button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <div>
            <label className="label" htmlFor="class-name">Class Name</label>
            <input id="class-name" className="input" autoFocus maxLength={255} value={name} onChange={e => setName(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="class-teacher">Teacher</label>
            {teacher ? (
              <div className="flex items-center justify-between text-sm text-slate-700">
                <span>{teacher.label}</span>
                <button className="tap text-primary-600 hover:underline" onClick={() => setTeacher(null)}>Change</button>
              </div>
            ) : (
              <>
                <input id="class-teacher" className="input" placeholder="Search by name or email" value={search} onChange={e => setSearch(e.target.value)} />
                <div className="mt-1 max-h-48 overflow-y-auto">
                  {(data?.users || []).map(u => (
                    <button key={u.id} onClick={() => setTeacher({ id: u.id, label: u.full_name || u.email })}
                      className="block w-full text-left px-2 py-1.5 text-sm rounded hover:bg-slate-50">
                      {u.full_name || u.email} <span className="text-xs text-slate-400">{u.email}</span>
                    </button>
                  ))}
                  {data && !data.users.length && <p className="text-sm text-slate-500 px-2 py-1.5">No staff found</p>}
                </div>
              </>
            )}
          </div>
          {create.error && <p className="text-sm text-red-600 font-medium">{create.error.message}</p>}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!name.trim() || !teacher || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Creating…' : 'Create Class'}
          </button>
        </div>
      </div>
    </div>
  );
}
