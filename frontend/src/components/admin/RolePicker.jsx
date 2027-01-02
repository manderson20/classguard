import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { ACCOUNT_TYPES, fromValue, roleLabel, toValue, useAccountTypes } from '../../lib/accountTypes';
import AccountTypeOptions from './AccountTypeOptions';
import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiMapMarkerOutline } from '@mdi/js';
import PlacesModal from './PlacesModal';
import { placeKey, placeName } from '../../lib/places';

// The schools and OUs of one role, with a button to choose others.
function Covers({ role, places, onChange }) {
  const [choosing, setChoosing] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-sm">
      <span className="text-slate-500">Covers</span>
      {!places && <span className="text-slate-900">Whole District</span>}
      {places?.length === 0 && <span className="text-amber-800">Nobody</span>}
      {places?.map(p => (
        <span key={placeKey(p)} title={p.gone ? 'No longer exists, so it covers nobody' : p.ou || p.name}
          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ${p.gone ? 'bg-amber-100 text-amber-900' : 'bg-primary-100 text-primary-800'}`}>
          <Icon path={p.gone ? mdiAlertOutline : mdiMapMarkerOutline} size={0.6} />{placeName(p)}{p.gone && ' (Gone)'}
        </span>
      ))}
      <button type="button" className="font-medium text-primary-700 hover:underline pointer-coarse:min-h-11 px-1" aria-label={`Change what ${role} covers`} onClick={() => setChoosing(true)}>Change</button>
      {choosing && <PlacesModal role={role} value={places} onClose={() => setChoosing(false)} onSave={next => { setChoosing(false); onChange(next); }} />}
    </div>
  );
}

// One account type plus any number of extra roles.
// value: { role, account_type_id, role_ids: [], limits: { <role id>: places } },
// where a role without places covers the whole district (lib/places.js).
export default function RolePicker({ value, onChange }) {
  const { data: roles = [], isPending, error } = useQuery({
    queryKey: ['custom-roles'],
    queryFn:  () => api.get('/custom-roles'),
  });
  const extra = roles.filter(r => !r.is_builtin);
  const admin = value.role === 'admin' && roles.find(r => r.base_role === 'admin');
  const covers = (role) => (
    <Covers role={role.name} places={value.limits?.[role.id] ?? null}
      onChange={places => onChange({ ...value, limits: { ...value.limits, [role.id]: places } })} />
  );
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
        {admin && <div className="mt-2">{covers(admin)}</div>}
      </div>

      {takesExtra && (
        <fieldset>
          <legend className="label">Extra Roles</legend>
          {isPending ? <p className="text-sm text-slate-500">Loading…</p>
          : error ? <p role="alert" className="text-sm text-red-600">The roles couldn’t be loaded: {error.message}</p>
          : extra.length === 0 ? (
            <p className="text-sm text-slate-500">No extra roles yet. Create one under Roles &amp; Permissions.</p>
          ) : (
            <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-56 overflow-y-auto">
              {extra.map(r => (
                <div key={r.id} className="hover:bg-slate-50">
                <label className="flex items-start gap-2.5 px-3 py-2 text-sm cursor-pointer">
                  <input type="checkbox" className="mt-0.5" checked={value.role_ids.includes(r.id)} onChange={() => toggle(r.id)} />
                  <span>
                    <span className="text-slate-800">{r.name}</span>
                    {r.description && <span className="block text-xs text-slate-500">{r.description}</span>}
                  </span>
                </label>
                {value.role_ids.includes(r.id) && <div className="pl-9 pr-3 pb-2 -mt-1">{covers(r)}</div>}
                </div>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-500 mt-1">Roles add together, each with its own places.</p>
        </fieldset>
      )}
    </div>
  );
}
