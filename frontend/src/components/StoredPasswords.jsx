import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';

// Whether the passwords and keys ClassGuard keeps are scrambled in its database.
export default function StoredPasswords() {
  const { data, error } = useQuery({ queryKey: ['stored-secrets'], queryFn: () => api.get('/system/stored-secrets'), refetchInterval: 60_000 });
  if (!data && !error) return null;
  return (
    <section className="mt-8">
      <h2 className="text-sm font-semibold text-slate-700 mb-3">Stored Passwords</h2>
      <div className="card p-4 text-sm text-slate-600 flex flex-col gap-2">
        {error && <p className="text-red-600" role="alert">{error.message}</p>}
        {data?.unreadable.length > 0 && (
          <div role="alert" className="text-red-700">
            <p className="font-medium">ClassGuard can&apos;t read {data.unreadable.length === 1 ? 'one of them' : `${data.unreadable.length} of them`}. Enter them again:</p>
            <p>{data.unreadable.join(', ')}</p>
            <p className="text-slate-600 mt-1">
              This happens when <code>JWT_SECRET</code> in this server&apos;s <code>.env</code> file changed, or a copy of the
              database came from another server. Putting the old <code>JWT_SECRET</code> back fixes it too.
            </p>
          </div>
        )}
        {data && (data.readable === 0
          ? <p>The passwords, tokens and keys you gave ClassGuard are scrambled in its database.</p>
          : data.needs_env
            ? <p className="text-amber-800">Not scrambled yet. This server is about to restart with the key from the restored backup. This takes a few minutes.</p>
            : data.waiting.length > 0
              ? <p className="text-amber-800">Not scrambled yet. Waiting for {data.waiting.join(', ')} to be on and updated. If it is, its <code>JWT_SECRET</code> differs from the primary&apos;s: add it to the cluster again.</p>
              : <p>{data.readable} of {data.readable + data.scrambled} are about to be scrambled. This takes a minute or two.</p>)}
      </div>
    </section>
  );
}
