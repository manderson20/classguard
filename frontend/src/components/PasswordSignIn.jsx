import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

// Who may sign in with a password: everyone who has one, or only the emergency
// account. For super admins.
export default function PasswordSignIn() {
  const qc = useQueryClient();
  const [account, setAccount]   = useState('');
  const [password, setPassword] = useState('');
  const { data, error } = useQuery({ queryKey: ['password-sign-in'], queryFn: () => api.get('/settings/password-sign-in') });
  const save = useMutation({
    mutationFn: (body) => api.put('/settings/password-sign-in', body),
    onSuccess:  (saved) => { qc.setQueryData(['password-sign-in'], saved); setPassword(''); },
  });
  if (error) return <p className="text-sm text-red-600" role="alert">{error.message}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;

  const problem = save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>;
  if (data.only) {
    return (
      <div className="flex flex-col gap-3 text-sm text-slate-600">
        <p role="status">
          Only <strong className="text-slate-800">{data.only.full_name} ({data.only.email})</strong> can sign in with a password.
          Everyone else uses Google.
        </p>
        <p>Keep that password somewhere safe, such as a sealed envelope. It is the way in when Google doesn&apos;t work.</p>
        {problem}
        <div>
          <button className="btn-secondary" disabled={save.isPending} onClick={() => save.mutate({ account_id: null })}>
            Allow passwords for everyone who has one
          </button>
        </div>
      </div>
    );
  }
  return (
    <form className="flex flex-col gap-3 text-sm text-slate-600 max-w-lg" onSubmit={e => { e.preventDefault(); save.mutate({ account_id: account, password }); }}>
      <p>
        {data.with_password === 1 ? '1 account' : `${data.with_password} accounts`} can sign in with a password today. A password
        alone skips Google&apos;s 2-Step Verification. Choose one super admin account for emergencies, and everyone else signs in with Google.
      </p>
      {!data.google && <p className="text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">Set up Google sign-in first.</p>}
      <label className="flex flex-col gap-1 font-medium text-slate-800">
        Emergency account
        <select className="input text-sm" value={account} onChange={e => setAccount(e.target.value)} disabled={!data.google}>
          <option value="">Choose an account</option>
          {data.choices.map(c => <option key={c.id} value={c.id}>{c.full_name} ({c.email})</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 font-medium text-slate-800">
        Its password, to make sure that it works
        <input type="password" autoComplete="off" className="input text-sm" value={password} onChange={e => setPassword(e.target.value)} disabled={!data.google} />
      </label>
      {problem}
      <div>
        <button className="btn-primary" disabled={!account || !password || save.isPending}>
          {save.isPending ? 'Saving…' : 'Allow a password only for this account'}
        </button>
      </div>
    </form>
  );
}
