import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { ACCOUNT_TYPES, fromValue, roleLabel, toValue, useAccountTypes } from '../../lib/accountTypes';
import AccountTypeOptions from './AccountTypeOptions';

// One account type plus any number of extra roles.
// value: { role, account_type_id, role_ids: [] }
export default function RolePicker({ value, onChange }) {
  const { data: roles = [] } = useQuery({
    queryKey: ['custom-roles'],
    queryFn:  () => api.get('/custom-roles'),
  });
  const extra = roles.filter(r => !r.is_builtin);
  const types = useAccountTypes();
  const custom = types.find(t => t.id === value.account_type_id);
  const type = ACCOUNT_TYPES.find(t => t.value === value.role);
  const takesExtra = value.role !== 'student' && value.role !== 'superadmin';

  const pick = (picked) => {
    const { role, typeId } = fromValue(picked, types);
    onChange({ ...value, role, account_type_id: typeId });
  };

  const toggle = (id) => onChange({
    ...value,
    role_ids: value.role_ids.includes(id) ? value.role_ids.filter(r => r !== id) : [...value.role_ids, id],
  });

  return (
    <div className="space-y-4">
      <div>
        <label className="label" htmlFor="account-type">Account Type</label>
        <select id="account-type" className="input" value={toValue(value.role, custom?.id)} onChange={e => pick(e.target.value)}>
          <AccountTypeOptions builtin={ACCOUNT_TYPES} types={types} />
        </select>
        <p className="text-xs text-slate-500 mt-1">{custom && `Treated as ${roleLabel(value.role).toLowerCase()}. `}{type?.hint}</p>
      </div>

      {takesExtra && (
        <fieldset>
          <legend className="label">Extra Roles</legend>
          {extra.length === 0 ? (
            <p className="text-sm text-slate-500">No extra roles yet. Create one under Roles &amp; Permissions.</p>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {extra.map(r => (
                <label key={r.id} className="flex items-start gap-2.5 px-3 py-2 text-sm cursor-pointer hover:bg-slate-50">
                  <input type="checkbox" className="mt-0.5" checked={value.role_ids.includes(r.id)} onChange={() => toggle(r.id)} />
                  <span>
                    <span className="text-slate-800">{r.name}</span>
                    {r.description && <span className="block text-xs text-slate-500">{r.description}</span>}
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-500 mt-1">Roles add together. A role never takes away what another one gives.</p>
        </fieldset>
      )}
    </div>
  );
}
