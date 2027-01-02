import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import RolePicker from './RolePicker';
import { keptLimits, toLimits } from '../../lib/places';
import InstructionsLink from '../InstructionsLink';

// Creates a local-password account — the only way to add ANY user when
// Google Workspace sync isn't the source (a test account, a break-glass
// admin, or simply because Google SSO is the thing that's currently
// broken). Superadmin-only, mirrors POST /api/v1/users.
export default function AddUserModal({ onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ fullName: '', email: '', password: '', access: { role: 'teacher', account_type_id: null, role_ids: [], limits: {} } });
  const [error, setError] = useState(null);

  const { data: roles = [] } = useQuery({ queryKey: ['custom-roles'], queryFn: () => api.get('/custom-roles') });
  const limits = keptLimits(form.access, roles);

  const create = useMutation({
    mutationFn: () => api.post('/users', {
      fullName: form.fullName, email: form.email, password: form.password,
      ...form.access, limits: toLimits(limits),
    }),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['users'] }); qc.invalidateQueries({ queryKey: ['account-types'] }); onClose(); },
    onError:    (err) => setError(err.message),
  });

  const f = (key, val) => { setError(null); setForm(prev => ({ ...prev, [key]: val })); };
  const canSave = form.fullName.trim() && form.email.trim() && form.password.length >= 10;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Add Local User" className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-full overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-900 text-lg">Add Local User</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 text-xl leading-none">✕</button>
        </div>

        <div className="px-6 py-5 space-y-4">
          <p className="text-xs text-slate-500">
            Creates an account with its own password, separate from the Google sync. <InstructionsLink to="users" />
          </p>
          <div>
            <label className="label">Full Name</label>
            <input className="input" value={form.fullName} onChange={e => f('fullName', e.target.value)} />
          </div>
          <div>
            <label className="label">Email</label>
            <input className="input" type="email" value={form.email} onChange={e => f('email', e.target.value)} />
          </div>
          <div>
            <label className="label">Password</label>
            <input className="input" type="password" placeholder="10+ characters" value={form.password} onChange={e => f('password', e.target.value)} />
          </div>
          <RolePicker value={form.access} onChange={v => f('access', v)} />
          {error && <p className="text-sm text-red-600 font-medium">{error}</p>}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!canSave || create.isPending} onClick={() => create.mutate()}>
            {create.isPending ? 'Creating…' : 'Create User'}
          </button>
        </div>
      </div>
    </div>
  );
}
