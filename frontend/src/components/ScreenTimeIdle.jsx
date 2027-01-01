import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { can } from '../lib/access';
import { useAuth } from '../contexts/AuthContext';

// How long without a touch still counts as screen time, on every type of device.
export default function ScreenTimeIdle() {
  const qc = useQueryClient();
  const { user } = useAuth();
  const { data, error } = useQuery({ queryKey: ['screen-time-idle'], queryFn: () => api.get('/settings/screen-time-idle') });
  const save = useMutation({
    mutationFn: minutes => api.put('/settings/screen-time-idle', { minutes }),
    onSuccess:  saved => qc.setQueryData(['screen-time-idle'], saved),
  });
  if (error) return <p className="text-sm text-red-600" role="alert">{error.message}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  return (
    <div>
      <div className="flex items-center gap-3">
        <select className="input text-sm w-auto" aria-label="Stop counting after" value={save.isPending ? save.variables : data.minutes}
          disabled={!can(user, 'settings.edit') || save.isPending} onChange={e => save.mutate(Number(e.target.value))}>
          {data.choices.map(m => <option key={m} value={m}>{m} minutes</option>)}
        </select>
        {save.isSuccess && <span className="text-green-600 text-sm font-medium" role="status">Saved!</span>}
        {save.isError && <span className="text-red-600 text-sm" role="alert">{save.error.message}</span>}
      </div>
      <p className="text-xs text-slate-500 mt-2">
        Counting stops right away when the device sleeps, the lid is closed or the screen locks. While a video, a call or a
        presentation plays, it goes on for up to 2 hours. A change doesn&apos;t alter time that was already counted.
      </p>
    </div>
  );
}
