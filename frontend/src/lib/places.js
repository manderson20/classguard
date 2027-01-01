// What a role covers: null for the whole district, or a list of
// { school_id, ou, name, gone }. See backend/src/services/places.js.
export const placeKey = (p) => p.ou || p.school_id || p.name;
export const placeName = (p) => (p.ou ? p.ou.split('/').at(-1) : p.name);
export const namesOf = (places) => (!places ? 'Whole District' : places.filter(p => !p.gone).map(placeName).join(', ') || 'Nobody');

// As the API takes it. Places that no longer exist are left out.
export const toLimit = (places) => places && ({
  schools: places.filter(p => p.school_id).map(p => p.school_id),
  ous: places.filter(p => p.ou && !p.gone).map(p => p.ou),
});
export const toLimits = (limits) => Object.fromEntries(Object.entries(limits).map(([role, places]) => [role, toLimit(places)]));

// Only the places of roles the person (still) gets. value: see RolePicker.
export const keptLimits = (value, roles) => Object.fromEntries(Object.entries(value.limits).filter(([id]) =>
  value.role_ids.includes(id) || (value.role === 'admin' && roles.find(r => r.id === id)?.base_role === 'admin')));

// What each role of someone covers, for the Users list: ['High School'], or one line
// per role when they differ.
export function coversOf(user) {
  const limits = Object.entries(user.role_limits || {});
  if (user.role === 'superadmin') return ['Whole District'];
  if (user.role === 'student') return [];
  const extra = (user.extra_roles || []).map(r => [r.name, limits.find(([id]) => id === r.id)?.[1]]);
  const own = limits.find(([id]) => !(user.extra_roles || []).some(r => r.id === id))?.[1];
  const all = [...(user.role === 'admin' ? [['Admin', own]] : []), ...extra].map(([name, places]) => [name, namesOf(places)]);
  if (!all.length) return user.role === 'teacher' ? ['Own Classes'] : [];
  return new Set(all.map(([, names]) => names)).size === 1 ? [all[0][1]] : all.map(([name, names]) => `${name}: ${names}`);
}
