import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { many } from '../../lib/filters';
import Modal from '../Modal';

export default function ImportClassesModal({ onClose }) {
  const qc = useQueryClient();
  const [picked, setPicked] = useState([]);
  const { data: courses = [], isLoading, error } = useQuery({
    queryKey: ['google-courses'], queryFn: () => api.get('/classes/google-courses'), retry: false, staleTime: 0,
  });
  const bring = useMutation({
    mutationFn: () => api.post('/classes/google-courses', { course_ids: picked }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['classes'] }),
  });
  const done = bring.data;
  return (
    <Modal title="Import from Google Classroom" onClose={onClose} footer={done ? <button className="btn-primary" onClick={onClose}>Done</button> : (
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-primary" disabled={!picked.length || bring.isPending} onClick={() => bring.mutate()}>{bring.isPending ? 'Importing…' : `Import ${picked.length || ''}`.trim()}</button>
      </>)}>
      {done ? (
        <ul className="text-sm text-slate-700 space-y-1.5">{done.map(c => <li key={c.id}><b>{c.name}</b>: {many(c.students, 'student')}</li>)}</ul>
      ) : (
        <>
          <p className="text-sm text-slate-600 mb-4">These are the classes you teach in Google Classroom. Their students come along, and changes there are brought over every night.</p>
          {isLoading && <p className="text-sm text-slate-500">Asking Google Classroom…</p>}
          {(error || bring.error) && <p role="alert" className="text-sm text-rose-700">{(error || bring.error).message}</p>}
          {!isLoading && !error && courses.length === 0 && <p className="text-sm text-slate-600">You don’t teach any active classes in Google Classroom.</p>}
          <ul className="divide-y divide-slate-100">
            {courses.map(c => (
              <li key={c.id}>
                <label className="flex items-center gap-3 py-2.5 text-sm">
                  <input type="checkbox" checked={picked.includes(c.id)} disabled={!!c.class_id}
                    onChange={e => setPicked(p => (e.target.checked ? [...p, c.id] : p.filter(x => x !== c.id)))} />
                  <span><b className="text-slate-900">{c.name}</b>{c.section && <span className="text-slate-500"> {c.section}</span>}</span>
                  {c.class_id && <span className="ml-auto text-xs text-slate-500">Already in ClassGuard</span>}
                </label>
              </li>
            ))}
          </ul>
        </>
      )}
    </Modal>
  );
}
