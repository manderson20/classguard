import { useQuery } from '@tanstack/react-query';
import api from './api';

// The built-in account types. A school can add its own on top of the first
// three (see AccountTypesModal); those only add a name, ClassGuard treats
// their people like the built-in type they are based on.
export const ACCOUNT_TYPES = [
  { value: 'student',    label: 'Student',     hint: 'No access to ClassGuard itself.' },
  { value: 'staff',      label: 'Staff',       hint: 'Only what the extra roles give.' },
  { value: 'teacher',    label: 'Teacher',     hint: 'The Teacher role, plus any extra roles.' },
  { value: 'admin',      label: 'Admin',       hint: 'The Admin role, plus any extra roles.' },
  { value: 'superadmin', label: 'Super Admin', hint: 'Everything, always.' },
];

export const BASE_TYPES = [
  { value: 'staff',   label: 'Staff',   hint: 'Gets only what their extra roles give.' },
  { value: 'teacher', label: 'Teacher', hint: 'Gets the Teacher role.' },
  { value: 'student', label: 'Student', hint: 'Handled like every other student. No access to ClassGuard itself.' },
];

export const roleLabel = (role) => ACCOUNT_TYPES.find(t => t.value === role)?.label || role;

// What to call someone's account type: the school's own name, if they have one.
export const accountTypeLabel = (user) => user.account_type?.name || roleLabel(user.role);

export function useAccountTypes() {
  const { data = [] } = useQuery({
    queryKey: ['account-types'],
    queryFn:  () => api.get('/account-types'),
  });
  return data;
}

// A dropdown value stands for a built-in type ("staff") or one of the school's
// own ("type:<id>").
export const toValue = (role, typeId) => (typeId ? `type:${typeId}` : role);
export function fromValue(value, types) {
  if (!value.startsWith('type:')) return { role: value, typeId: null };
  const type = types.find(t => `type:${t.id}` === value);
  return { role: type.base_role, typeId: type.id };
}
