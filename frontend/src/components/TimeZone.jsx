import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { can } from '../lib/access';
import { useAuth } from '../contexts/AuthContext';

const mine  = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones = [...new Set([mine, ...(Intl.supportedValuesOf?.('timeZone') ?? []), 'UTC'])].filter(Boolean).sort();
const pretty = zone => zone.replaceAll('_', ' ');

export function TimeZoneSelect({ value, onChange, ...rest }) {
  return (
    <select className="input text-sm" value={value} onChange={e => onChange(e.target.value)} {...rest}>
      {!zones.includes(value) && <option value={value}>{pretty(value)}</option>}
      {zones.map(z => <option key={z} value={z}>{pretty(z)}</option>)}
    </select>
  );
}

// Which clock the times on this page follow, with a way to set it. Shown
// wherever someone enters a time of day, and on the Settings page.
export default function TimeZone({ className = 'mb-4' }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [zone, setZone] = useState(null); // the one being picked, or null
  const { data } = useQuery({ queryKey: ['time-zone'], queryFn: () => api.get('/settings/time-zone') });
  const save = useMutation({
    mutationFn: () => api.put('/settings/time-zone', { time_zone: zone }),
    onSuccess:  d => { qc.setQueryData(['time-zone'], d); setZone(null); },
  });
  if (!data) return null;

  const now = new Date().toLocaleTimeString([], { timeZone: data.time_zone, hour: 'numeric', minute: '2-digit' });
  const mayEdit = can(user, 'settings.edit');
  const missing = !data.chosen;

  return (
    <div className={`text-sm rounded-lg border px-3 py-2 ${className}
      ${missing ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-white border-slate-200 text-slate-600'}`}>
      {missing
        ? <>No school time zone is set, so times follow the server&apos;s clock ({pretty(data.time_zone)}, now {now}). {!mayEdit && 'Ask someone who can change Settings to choose one.'}</>
        : <>Times are in the school&apos;s time zone, <strong>{pretty(data.time_zone)}</strong> (now {now}).</>}
      {mayEdit && zone === null && (
        <button className="tap ml-2 font-medium text-primary-600 hover:underline" onClick={() => { save.reset(); setZone(missing ? mine || data.time_zone : data.time_zone); }}>
          {missing ? 'Set Time Zone' : 'Change'}
        </button>
      )}
      {zone !== null && (
        <div className="flex flex-wrap items-center gap-2 mt-2">
          <div className="w-64"><TimeZoneSelect value={zone} onChange={setZone} aria-label="School time zone" /></div>
          <button className="btn-primary text-sm" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>
          <button className="btn-secondary text-sm" onClick={() => setZone(null)}>Cancel</button>
          {save.error && <span className="text-red-600">{save.error.message}</span>}
        </div>
      )}
    </div>
  );
}
