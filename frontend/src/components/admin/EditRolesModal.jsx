import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import RolePicker from './RolePicker';
import { keptLimits, toLimits } from '../../lib/places';

// Superadmin-only, mirrors PUT /api/v1/users/:id/roles.
export default function EditRolesModal({ user, onClose }) {
  const qc = useQueryClient();
  const [value, setValue] = useState({ role: user.role, account_type_id: user.account_type?.id || null, role_ids: (user.extra_roles || []).map(r => r.id), limits: user.role_limits || {} });

  const { data: roles = [] } = useQuery({ queryKey: ['custom-roles'], queryFn: () => api.get('/custom-roles') });

  const save = useMutation({
    mutationFn: () => {
      // Only what was changed. A role that isn't sent keeps its places.
      const changed = Object.fromEntries(Object.entries(value.limits).filter(([id, places]) => places !== user.role_limits?.[id]));
      return api.put(`/users/${user.id}/roles`, { ...value, limits: toLimits(keptLimits({ ...value, limits: changed }, roles)) });
    },
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['users'] });
      qc.invalidateQueries({ queryKey: ['user', user.id] });
      qc.invalidateQueries({ queryKey: ['custom-roles'] });
      qc.invalidateQueries({ queryKey: ['account-types'] });
      qc.invalidateQueries({ queryKey: ['lost-places'] });
      onClose();
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Edit roles" className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-full overflow-y-auto">
        <div className="px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-900 text-lg">Edit Roles</h2>
          <p className="text-sm text-slate-500 truncate">{user.full_name || user.email}</p>
        </div>
        <div className="px-6 py-5">
          <RolePicker value={value} onChange={setValue} />
          {save.isError && <p className="text-sm text-red-600 font-medium mt-4">{save.error.message}</p>}
        </div>
        <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Saving…' : 'Save Roles'}
          </button>
        </div>
      </div>
    </div>
  );
}
