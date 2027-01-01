import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

const HOUR = 3_600_000;

// Shown to super admins until FreeRADIUS no longer uses the secret it had
// before 0.61.0, and that one is turned off.
export default function OldRadiusSecretNotice() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const { data } = useQuery({
    queryKey: ['radius-old-secret'],
    queryFn:  () => api.get('/radius/old-secret'),
    enabled:  user?.role === 'superadmin',
    refetchInterval: 60_000,
    retry:    false,
  });
  const stop = useMutation({
    mutationFn: () => api.post('/radius/old-secret/stop'),
    onSuccess:  (now) => qc.setQueryData(['radius-old-secret'], now),
  });
  if (!data?.accepted) return null;

  const used   = data.last_used && new Date(data.last_used);
  const recent = used && Date.now() - used < HOUR;
  return (
    <div className="text-sm px-4 py-3 rounded-lg border bg-amber-50 border-amber-200 text-amber-900 space-y-2">
      <p>
        <strong>ClassGuard still accepts the old FreeRADIUS secret.</strong>{' '}
        {used ? `It was last used on ${used.toLocaleString([], { dateStyle: 'long', timeStyle: 'short' })}.` : 'It has not been used since the update.'}
      </p>
      <ol className="list-decimal pl-5 space-y-1">
        <li>With <b>Fail over if FreeRADIUS stops responding</b> turned on under High Availability, every server sets up the new secret by itself within a few minutes of the update.</li>
        <li>If you installed FreeRADIUS by hand, turn that setting on. ClassGuard then replaces the setup on each server.</li>
        <li>Sign in to Wi-Fi once. If the time above stays the same for an hour, stop accepting the old secret.</li>
      </ol>
      {stop.isError && <p className="text-red-700">{stop.error.message}</p>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{recent ? 'It was used in the last hour, so Wi-Fi sign-in may stop working.' : 'A FreeRADIUS that still uses it can no longer sign anyone in.'} This can't be undone.</span>
          <button type="button" className="btn-danger btn-sm" disabled={stop.isPending} onClick={() => stop.mutate()}>Stop Accepting It</button>
          <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirming(false)}>Cancel</button>
        </div>
      ) : (
        <button type="button" className="btn-secondary btn-sm" onClick={() => setConfirming(true)}>Stop Accepting the Old Secret</button>
      )}
    </div>
  );
}
