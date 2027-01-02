import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

const CHOICES = [[90, '90 days'], [180, '180 days'], [365, '1 year'], [730, '2 years'], [1095, '3 years'], [0, 'Forever']];
const length  = (days) => (days === 0 ? Infinity : days);

// How long something is kept. `path` is the setting, such as usage-retention.
// `children` can be a function of the setting and the days chosen in the list.
export default function KeepTime({ path, label, hint, what, children }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [chosen, setChosen] = useState(null);
  const { data, isError } = useQuery({ queryKey: [path], queryFn: () => api.get(`/settings/${path}`) });
  const save = useMutation({
    mutationFn: () => api.put(`/settings/${path}`, { keep_days: chosen }),
    onSuccess:  (saved) => { qc.setQueryData([path], saved); setChosen(null); },
  });
  if (!data) return <p className="text-sm text-slate-500">{isError ? 'This setting couldn\'t be loaded.' : 'Loading…'}</p>;

  const waiting = data.cleanup_from && new Date(data.cleanup_from) > new Date()
    && new Date(data.cleanup_from).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
  const shorter = chosen !== null && length(chosen) < length(data.keep_days);
  return (
    <>
      <div className="flex flex-col sm:flex-row items-start gap-x-6 gap-y-2 py-3">
        <div className="flex-1">
          <div className="text-sm font-medium text-slate-800">{label}</div>
          <div className="text-xs text-slate-500 mt-0.5">{hint}</div>
        </div>
        <select className="input flex-shrink-0 sm:w-72!" aria-label={label} disabled={!can('settings.edit')}
          value={chosen ?? data.keep_days} onChange={e => { save.reset(); setChosen(Number(e.target.value)); }}>
          {CHOICES.map(([days, name]) => <option key={days} value={days}>{name}</option>)}
        </select>
      </div>
      <p className="text-sm text-slate-600 mt-3">
        Anything older is deleted each night and can&apos;t be brought back.
        {waiting && <strong> Nothing is deleted before {waiting}, so you have time to choose.</strong>}
      </p>
      {typeof children === 'function' ? children(data, chosen ?? data.keep_days) : children}
      {shorter && (
        <p role="alert" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
          This is shorter than now. Once you save, older {what} deleted {waiting ? `from ${waiting}` : 'tonight'}.
        </p>
      )}
      <div className="flex items-center gap-3 pt-4">
        <button className="btn-primary" onClick={() => save.mutate()}
          disabled={!can('settings.edit') || chosen === null || chosen === data.keep_days || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save'}
        </button>
        {save.isSuccess && chosen === null && <span className="text-green-600 text-sm font-medium" role="status">Saved!</span>}
        {save.isError && <span className="text-red-600 text-sm" role="alert">{save.error.message}</span>}
      </div>
    </>
  );
}
