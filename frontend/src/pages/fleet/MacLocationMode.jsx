import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

// When Macs report where they are. "All the time" is the school's decision to
// answer for, so it takes a confirmation, which the server records.
export default function MacLocationMode({ info }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const allowed = can('mac_location_mode.edit');
  const [mode, setMode] = useState(info.location_mode);
  const [confirmed, setConfirmed] = useState(false);
  const save = useMutation({
    mutationFn: () => api.put('/mac-app/location-mode', { mode, confirmed }),
    onSuccess: () => { setConfirmed(false); qc.invalidateQueries({ queryKey: ['mac-app'] }); },
  });
  const changed = mode !== info.location_mode;
  const choose = (value) => { save.reset(); setConfirmed(false); setMode(value); };

  const option = (value, title, text) => (
    <label className="flex items-start gap-3">
      <input type="radio" name="location-mode" className="mt-1" checked={mode === value} disabled={!allowed} onChange={() => choose(value)} />
      <span>
        <span className="block text-sm font-medium text-slate-800">{title}</span>
        <span className="block text-sm text-slate-500">{text}</span>
      </span>
    </label>
  );

  return (
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Finding lost Macs</h2>
        <p className="text-sm text-slate-500">When Macs report where they are. Mark a Mac lost and see its location under System &gt; Lost Mode.</p>
      </div>
      <fieldset className="space-y-3">
        <legend className="sr-only">When Macs report their location</legend>
        {option('lost', 'Only when marked lost (recommended)', 'A Mac reports about every 5 minutes from when you mark it lost until you mark it found.')}
        {option('always', 'All the time', 'Every Mac also reports about every 15 minutes, on and off campus, including at students\' homes. Only the latest place is kept unless the Mac is lost.')}
      </fieldset>

      {info.location_mode === 'always' && !changed && (
        <p className="text-sm text-slate-600">
          Confirmed by {info.location_confirmed_by} on {new Date(info.location_confirmed_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}.
        </p>
      )}
      {mode === 'always' && changed && (
        <div className="bg-amber-50 border border-amber-200 rounded p-4 space-y-3 text-sm text-amber-900">
          <p>
            <strong>Check the law first.</strong> Some states limit tracking where students are. Missouri, for example,
            doesn't let schools require a student to carry an ID device that uses RFID &quot;or similar technology&quot; to
            track their location (RSMo 167.168). Ask your school's attorney whether this is allowed. ClassGuard can't
            decide that for you, and your school is responsible for this choice.
          </p>
          <label className="flex items-start gap-3">
            <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />
            <span>I confirm that this follows our school's policy and the law, and that families were told. ClassGuard records my name and the time.</span>
          </label>
        </div>
      )}
      {mode === 'lost' && changed && (
        <p className="text-sm text-slate-600">Saved places of Macs that aren't lost are erased when you save.</p>
      )}

      {!allowed && <p className="text-xs text-slate-500">Changing this needs the &quot;Choose when Macs report location&quot; permission.</p>}
      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      {allowed && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={!changed || (mode === 'always' && !confirmed) || save.isPending}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
          {save.isSuccess && !changed && <span className="text-sm text-green-700" role="status">Saved</span>}
        </div>
      )}
    </form>
  );
}
