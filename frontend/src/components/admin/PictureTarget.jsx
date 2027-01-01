import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';

const KINDS = [['class', 'Class'], ['group', 'Group'], ['student', 'Student']];

// Picks one class, group or student by name. value: { target, id, label } or null.
// source: the endpoint with the names, which decides the permission needed.
export default function PictureTarget({ value, onChange, source = '/picture-exceptions/targets', groups = true }) {
  const [target, setTarget] = useState('class');
  const [search, setSearch] = useState('');
  const ready = target !== 'student' || search.trim().length > 1; // there can be thousands
  const { data = [], isFetching, error } = useQuery({
    queryKey: ['picture-targets', source, target, search.trim()],
    queryFn:  () => api.get(`${source}?${new URLSearchParams({ target, search: search.trim() })}`),
    enabled:  ready && !value,
  });

  if (value) {
    return (
      <div className="flex items-center gap-3 text-sm">
        <span className="font-medium text-slate-900">{value.label}</span>
        <button type="button" className="text-primary-700 hover:underline pointer-coarse:min-h-11 px-1" onClick={() => onChange(null)}>Change</button>
      </div>
    );
  }
  return (
    <div>
      <div className="flex gap-2">
        <select aria-label={groups ? 'Class, group or student' : 'Class or student'} className="input w-auto!" value={target} onChange={e => { setTarget(e.target.value); setSearch(''); }}>
          {KINDS.filter(([key]) => groups || key !== 'group').map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <input aria-label="Search by name" className="input flex-1 min-w-0" placeholder={target === 'class' ? 'Class or teacher name' : target === 'student' ? 'Name or email' : 'Group name'}
          value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      {error ? <p role="alert" className="text-sm text-red-600 mt-2">{error.message}</p> : ready && (
        <ul className="mt-2 max-h-44 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
          {data.map(t => (
            <li key={t.id}>
              <button type="button" className="w-full text-left px-3 py-2 text-sm hover:bg-slate-50" onClick={() => onChange({ target, id: t.id, label: t.name })}>
                <span className="text-slate-900">{t.name}</span>{t.detail && <span className="text-slate-500">, {t.detail}</span>}
              </button>
            </li>
          ))}
          {!data.length && <li className="px-3 py-2 text-sm text-slate-500">{isFetching ? 'Searching…' : 'No match'}</li>}
        </ul>
      )}
    </div>
  );
}
