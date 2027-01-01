import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';

// Finds one student by name or email.
export default function StudentPicker({ label, student, onChoose, className = 'max-w-sm' }) {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  useEffect(() => { const t = setTimeout(() => setSearch(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const { data } = useQuery({
    queryKey: ['student-picker', search], enabled: search.length > 1,
    queryFn: () => api.get(`/users?role=student&limit=8&search=${encodeURIComponent(search)}`),
  });
  const found = search.length > 1 ? data?.users || [] : [];
  return (
    <div className={`relative ${className}`}>
      <label htmlFor="student-picker" className="label">{label}</label>
      {student ? (
        <div className="input w-full flex items-center justify-between gap-2">
          <span className="truncate">{student.full_name || student.name || student.email}</span>
          <button type="button" className="text-primary-700 hover:underline pointer-coarse:min-h-11 pointer-coarse:-my-2 pointer-coarse:px-2" onClick={() => onChoose(null)}>Change</button>
        </div>
      ) : (
        <input id="student-picker" className="input w-full" placeholder="Name or email" autoComplete="off" value={text} onChange={e => setText(e.target.value)} />
      )}
      {!student && found.length > 0 && (
        <ul className="card absolute z-10 w-full mt-1 divide-y divide-slate-100 max-h-72 overflow-y-auto">
          {found.map(u => (
            <li key={u.id}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => { onChoose(u); setText(''); setSearch(''); }}>
                {u.full_name || u.email}{u.google_ou && <span className="block text-xs text-slate-600">{u.google_ou}</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
