import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { ask } from '../../lib/ask';

const REASONS = {
  google: {
    short: 'Not in Google',
    long:  'This person wasn\'t in Google Admin at the last sync, so they can\'t sign in to ClassGuard. If they\'re still not in Google at the next sync, which runs every night, that turns the account off again. To keep it on, restore the person in Google Admin.',
  },
  old_sync: {
    short: 'Turned off by an older Google sync',
    long:  'This account was made in ClassGuard. Before version 0.56.6, the Google sync turned off accounts like this by mistake. It doesn\'t any more, so the account stays on once you turn it on.',
  },
  unknown: {
    short: 'Reason Not Recorded',
    long:  'ClassGuard didn\'t record why this account is off. It stays on once you turn it on.',
  },
};

// Says that an account is off and why, with the button to turn it on. The
// server decides whether this person may, see POST /users/:id/turn-on.
export default function AccountOff({ user, compact = false }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [error, setError] = useState(null);
  const turnOn = useMutation({
    mutationFn: () => api.post(`/users/${user.id}/turn-on`),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['user', user.id] });
    },
    onError:    (err) => setError(err.message),
  });
  if (!user.off_reason) return null;

  const reason = REASONS[user.off_reason] || REASONS.unknown;
  const start = async () => {
    setError(null);
    const yes = await ask({
      title: `Turn on the account of ${user.full_name || user.email}?`,
      text: `They can sign in to ClassGuard again. ${reason.long}`, action: 'Turn On', danger: false,
    });
    if (yes) turnOn.mutate();
  };
  const button = can('turn_on_accounts.edit') && (
    <button onClick={start} disabled={turnOn.isPending}
      aria-label={`Turn on the account of ${user.full_name || user.email}`}
      className={compact ? 'text-xs text-primary-600 hover:underline disabled:opacity-60' : 'btn-secondary text-sm w-full disabled:opacity-60'}>
      {turnOn.isPending ? 'Turning On…' : 'Turn On'}
    </button>
  );

  if (compact) {
    return (
      <div className="mt-1">
        <div className="flex items-center gap-1.5 flex-wrap text-xs text-slate-500">
          <span className="badge-red">Off</span>{reason.short}{button}
        </div>
        {error && <p role="alert" className="text-xs text-red-600 mt-1">{error}</p>}
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-2">
      <p className="text-sm font-semibold text-red-800">This account is off</p>
      <p className="text-xs text-slate-700">{reason.long}</p>
      {button}
      {error && <p role="alert" className="text-xs text-red-600">{error}</p>}
    </div>
  );
}
