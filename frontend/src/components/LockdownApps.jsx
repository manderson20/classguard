import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useLockdownApps } from '../lib/lockdownApps';

// The apps that may stay open on students' computers during a lockdown test.
export default function LockdownApps() {
  const qc = useQueryClient();
  const { data } = useLockdownApps();
  const [chosen, setChosen] = useState('');
  const save = useMutation({
    mutationFn: (apps) => api.put('/lockdown/apps', { apps }),
    onSuccess: () => { setChosen(''); qc.invalidateQueries({ queryKey: ['lockdown-apps'] }); },
  });
  if (!data) return null;
  const { apps, can_edit: canEdit, choices = [] } = data;
  const left = choices.filter(c => !apps.some(a => a.id === c.id));

  return (
    <section className="card p-4 mt-6" aria-labelledby="test-apps">
      <h2 id="test-apps" className="font-semibold text-slate-900">Apps That May Stay Open</h2>
      <p className="text-sm text-slate-600 mt-1">
        On Macs, Windows and Linux computers with the ClassGuard app, every app except Chrome closes during a test.
        {canEdit && ' Add the ones students may use, such as a calculator or a reading tool. Accessibility tools of the computer itself always stay open.'}
      </p>
      {apps.length > 0 ? (
        <ul className="flex flex-wrap gap-2 mt-3">
          {apps.map(app => (
            <li key={app.id} className="inline-flex items-center gap-2 rounded-full bg-slate-100 pl-3 pr-3 py-1 text-sm text-slate-800" title={app.id}>
              {app.name}
              {canEdit && (
                <button type="button" className="text-slate-500 hover:text-rose-700 font-medium" disabled={save.isPending}
                  aria-label={`Remove ${app.name}`} onClick={() => save.mutate(apps.filter(a => a.id !== app.id))}>×</button>
              )}
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500 mt-3">None. Only Chrome stays open.</p>}
      {canEdit && (
        <div className="flex flex-wrap items-end gap-2 mt-4">
          <label className="text-sm text-slate-700">
            <span className="label">Add an App</span>
            <select className="input block min-w-56" value={chosen} onChange={e => setChosen(e.target.value)}>
              <option value="">Choose an App…</option>
              {left.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
          <button type="button" className="btn-secondary" disabled={!chosen || save.isPending}
            onClick={() => save.mutate([...apps, left.find(a => a.id === chosen)])}>Add</button>
        </div>
      )}
      {save.isError && <p role="alert" className="text-sm text-rose-700 mt-3">{save.error.message}</p>}
    </section>
  );
}
