import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

const DURATIONS = [[30, '30 minutes'], [60, '1 hour'], [120, '2 hours'], [240, '4 hours']];

// Blocks apps on Macs, Windows and Linux computers with the ClassGuard app, for the whole class or for the selected students.
export default function BlockAppsPanel({ classId, members, selected, onClose }) {
  const qc = useQueryClient();
  const [minutes, setMinutes] = useState(60);
  const [filter, setFilter]   = useState('');
  const key = ['mac-apps', classId];
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: key, queryFn: () => api.get(`/mac-control/${classId}/apps`), refetchOnWindowFocus: false,
  });
  const studentIds = selected.size ? { student_ids: members.map(m => m.id).filter(id => selected.has(id)) } : {};
  const who = selected.size ? `${selected.size} selected student${selected.size > 1 ? 's' : ''}` : 'the whole class';

  const change = useMutation({
    mutationFn: ({ app, block }) => block
      ? api.post(`/mac-control/${classId}/blocks`, { app_id: app.id, app_name: app.name, minutes, ...studentIds })
      : api.delete(`/mac-control/${classId}/blocks`, { app_id: app.id }),
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  const nameOf = (id) => {
    const m = members.find(x => x.id === id);
    return m?.full_name || m?.email;
  };
  const blocked = new Set((data?.blocks || []).map(b => b.id));
  const matches = (a) => `${a.name} ${a.id}`.toLowerCase().includes(filter.trim().toLowerCase());
  const list = (title, apps, note) => apps.length > 0 && (
    <section>
      <h3 className="text-xs font-semibold text-slate-500 mb-1">{title}</h3>
      <ul className="divide-y divide-slate-100">
        {apps.map(app => (
          <li key={app.id} className="flex items-center justify-between gap-3 py-1.5">
            <span className="min-w-0 text-sm text-slate-800 truncate" title={app.id}>
              {app.name}{note && <span className="text-xs text-slate-500 ml-2">{note(app)}</span>}
            </span>
            <button className="btn-secondary btn-sm flex-shrink-0" disabled={change.isPending}
              aria-label={`Block ${app.name}`} onClick={() => change.mutate({ app, block: true })}>Block</button>
          </li>
        ))}
      </ul>
    </section>
  );

  // Someone in the class may still have it open, so it stays in the list when
  // only some students are blocked.
  const available = (apps) => (apps || []).filter(a => matches(a)
    && !(blocked.has(a.id) && data.blocks.find(b => b.id === a.id).student_ids.length >= members.length));

  return (
    <div className="fixed inset-0 bg-black/60 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Block apps" onClick={e => e.stopPropagation()}
        className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b border-slate-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="font-semibold text-slate-900">Block Apps</h2>
            <p className="text-sm text-slate-500">
              On Macs, Windows and Linux computers with the ClassGuard app, for {who}. A blocked app asks to save, then
              closes, and can't be opened again until the time is up or you end the class.
            </p>
          </div>
          <button onClick={onClose} className="text-sm font-medium text-slate-500 hover:text-slate-800">Close</button>
        </div>

        <div className="px-5 py-4 overflow-y-auto space-y-5">
          {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
          {change.isError && <p className="text-sm text-red-600" role="alert">{change.error.message}</p>}
          {isLoading && <p className="text-sm text-slate-500">Asking the computers which apps are open…</p>}

          {data && <>
            {data.blocks.length > 0 && (
              <section>
                <h3 className="text-xs font-semibold text-slate-500 mb-1">Blocked Now</h3>
                <ul className="divide-y divide-slate-100">
                  {data.blocks.map(b => (
                    <li key={b.id} className="flex items-center justify-between gap-3 py-1.5">
                      <span className="min-w-0">
                        <span className="block text-sm text-slate-800 truncate">{b.name}</span>
                        <span className="block text-xs text-slate-500 truncate">
                          Until {new Date(b.expires_at).toLocaleTimeString([], { timeStyle: 'short' })}, for {b.student_ids.length >= members.length
                            ? 'the whole class' : b.student_ids.map(nameOf).filter(Boolean).join(', ')}
                        </span>
                      </span>
                      <button className="btn-secondary btn-sm flex-shrink-0" disabled={change.isPending}
                        aria-label={`Allow ${b.name}`} onClick={() => change.mutate({ app: b, block: false })}>Allow</button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <div className="flex flex-wrap items-end gap-3">
              <label className="text-xs text-slate-500">Block For
                <select className="input block text-sm" value={minutes} onChange={e => setMinutes(Number(e.target.value))}>
                  {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="text-xs text-slate-500 flex-1">Find an App
                <input className="input block w-full text-sm" value={filter} onChange={e => setFilter(e.target.value)} />
              </label>
              <button className="btn-secondary btn-sm" disabled={isFetching} onClick={() => refetch()}>{isFetching ? 'Checking…' : 'Refresh'}</button>
            </div>

            {list('Open now', available(data.open), a => `${a.students} student${a.students === 1 ? '' : 's'}`)}
            {list('Used in the last 30 days', available(data.recent))}
            {!data.open.length && !data.recent.length && (
              <p className="text-sm text-slate-500">
                {data.macs ? 'No apps are open on your students\' computers right now.'
                  : 'None of your students\' computers is connected. They need the ClassGuard app (on Macs, version 0.5.0) and have to be on.'}
              </p>
            )}
          </>}
        </div>
      </div>
    </div>
  );
}
