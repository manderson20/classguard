import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';

// When Macs record which apps are used. Each school decides.
export default function MacAppUseMode({ info }) {
  const qc = useQueryClient();
  const [mode, setMode] = useState(info.app_use_mode);
  const save = useMutation({
    mutationFn: () => api.put('/mac-app/app-use-mode', { mode }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mac-app'] }),
  });
  const changed = mode !== info.app_use_mode;

  const option = (value, title, text) => (
    <label className="flex items-start gap-3">
      <input type="radio" name="app-use-mode" className="mt-1" checked={mode === value} onChange={() => { save.reset(); setMode(value); }} />
      <span>
        <span className="block text-sm font-medium text-slate-800">{title}</span>
        <span className="block text-sm text-slate-500">{text}</span>
      </span>
    </label>
  );

  return (
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">App use</h2>
        <p className="text-sm text-slate-500">
          When Macs, and Windows and Linux computers with the app, record which apps are used or open in the background, at what times and for how long. Never what is in
          their windows. This is also their screen time. Needs version 0.5.0 of the Mac app. Staff aren't recorded.
        </p>
      </div>
      <fieldset className="space-y-3">
        <legend className="sr-only">When Macs record app use</legend>
        {option('always', 'All the time', 'On and off campus, including evenings and weekends.')}
        {option('school_hours', 'School hours only', 'From the first to the last period of the student\'s bell schedule, by the computer\'s own clock.')}
        {option('off', 'Off', 'Nothing is recorded. What was already saved stays as long as Settings > Screen Time & Retention says.')}
      </fieldset>
      {mode === 'school_hours' && !info.has_school_hours && (
        <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
          The default bell schedule has no periods, so nothing would be recorded for students who follow it. Add them
          under System &gt; Bell Schedule.
        </p>
      )}
      {!(info.version?.localeCompare('0.5.0', 'en', { numeric: true }) >= 0) && (
        <p className="text-sm text-slate-600">
          This server {info.version ? `ships version ${info.version} of the app` : "doesn't include the app yet"}, so nothing is recorded yet. Recording starts by itself once
          your Macs have version 0.5.0, unless you choose Off.
        </p>
      )}
      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      <button className="btn-primary" disabled={!changed || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
    </form>
  );
}
