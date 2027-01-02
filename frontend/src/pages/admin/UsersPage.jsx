import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import Avatar from '../../components/Avatar';
import AddUserModal from '../../components/admin/AddUserModal';
import EditRolesModal from '../../components/admin/EditRolesModal';
import AccountOff from '../../components/admin/AccountOff';
import AccountTypesModal from '../../components/admin/AccountTypesModal';
import AccountTypeOptions from '../../components/admin/AccountTypeOptions';
import Pager from '../../components/page/Pager';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import { coversOf } from '../../lib/places';
import { ACCOUNT_TYPES, accountTypeLabel, useAccountTypes } from '../../lib/accountTypes';

const PAGE_SIZE = 50;

export default function UsersPage() {
  const { user: me, can } = useAuth();
  const accountTypes = useAccountTypes();
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [schoolFilter, setSchoolFilter] = useState('');
  const [offFilter, setOffFilter] = useState('');
  const [addOpen, setAddOpen] = useState(false);
  const [typesOpen, setTypesOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [page, setPage] = useState(0);

  // Reset to page 1 whenever a filter changes -- otherwise e.g. typing a
  // search while sitting on page 5 of the unfiltered list shows "no
  // results" instead of the actual (much shorter) filtered first page.
  const handleSearch = (v) => { setSearch(v); setPage(0); };
  const handleRoleFilter = (v) => { setRoleFilter(v); setPage(0); };
  const handleSchoolFilter = (v) => { setSchoolFilter(v); setPage(0); };

  const handleOffFilter = (v) => { setOffFilter(v); setPage(0); };

  const { data: schools = [] } = useQuery({
    queryKey: ['schools', 'users'],
    queryFn:  () => api.get('/schools?for=users.view'),
    staleTime: 60_000,
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ['users', search, roleFilter, schoolFilter, offFilter, page],
    queryFn:  () => {
      const p = new URLSearchParams();
      if (search)     p.set('search', search);
      if (roleFilter.startsWith('type:')) p.set('account_type_id', roleFilter.slice(5));
      else if (roleFilter) p.set('role', roleFilter);
      if (schoolFilter) p.set('school_id', schoolFilter);
      if (offFilter) p.set('off', offFilter);
      p.set('limit', PAGE_SIZE);
      p.set('offset', page * PAGE_SIZE);
      return api.get(`/users?${p}`);
    },
    keepPreviousData: true,
  });
  const users = data?.users || [];
  const total = data?.total || 0;
  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const isSuperAdmin = me?.role === 'superadmin';

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Users" actions={<>
        {can('account_types.view') && <button className="btn-secondary" onClick={() => setTypesOpen(true)}>Account Types</button>}
        {isSuperAdmin && <button className="btn-primary" onClick={() => setAddOpen(true)}>Add Local User</button>}
      </>}>
        {total.toLocaleString()} {total === 1 ? 'user' : 'users'}
      </PageHeader>

      {typesOpen && <AccountTypesModal onClose={() => setTypesOpen(false)} />}
      {addOpen && <AddUserModal onClose={() => setAddOpen(false)} />}
      {editing && <EditRolesModal user={editing} onClose={() => setEditing(null)} />}

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3 mb-4">
        <input type="search" className="input col-span-2 sm:w-72" placeholder="Search Name or Email" aria-label="Search name or email"
          value={search} onChange={e => handleSearch(e.target.value)} />
        <select className="input sm:w-44" aria-label="Account type" value={roleFilter} onChange={e => handleRoleFilter(e.target.value)}>
          <option value="">All Account Types</option>
          <AccountTypeOptions builtin={ACCOUNT_TYPES} types={accountTypes} />
        </select>
        {schools.length > 0 && (
          <select className="input sm:w-44" aria-label="School" value={schoolFilter} onChange={e => handleSchoolFilter(e.target.value)}>
            <option value="">All Schools</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <select className="input sm:w-44" aria-label="On and off" value={offFilter} onChange={e => handleOffFilter(e.target.value)}>
          <option value="">On and Off</option>
          <option value="0">On</option>
          <option value="1">Off</option>
        </select>
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>User</th><th>Account Type</th>{isSuperAdmin && <th>Covers</th>}<th>School</th><th>Google OU</th><th>Policy</th><th /></tr>
          </thead>
          <tbody>
            {(isLoading || users.length === 0) && !error && (
              <tr><td colSpan={isSuperAdmin ? 7 : 6} className="py-8! text-center! text-slate-500">{isLoading ? 'Loading…' : 'No users found.'}</td></tr>
            )}
            {users.map(u => (
              <tr key={u.id} className="relative">
                <td>
                  <Link to={`/admin/users/${u.id}`} className="group inline-flex items-center gap-3 max-md:pr-10">
                    <Avatar photoUrl={u.photo_url} name={u.full_name} email={u.email} />
                    <span className="min-w-0">
                      <span className="block font-semibold text-slate-900 group-hover:text-primary-700 group-hover:underline">{u.full_name || u.email}</span>
                      <span className="block text-xs text-slate-500 break-all">{u.email}</span>
                    </span>
                  </Link>
                  <AccountOff user={u} compact />
                </td>
                <td className="max-md:pt-2!">
                  {accountTypeLabel(u)}
                  {u.role !== 'student' && u.role !== 'superadmin' && u.extra_roles?.length > 0 && (
                    <span className="block text-xs text-slate-500">{u.extra_roles.map(r => r.name).join(', ')}</span>
                  )}
                </td>
                {isSuperAdmin && <td data-label="Covers" className={coversOf(u).length ? '' : 'max-md:hidden!'}>{coversOf(u).map(c => <span key={c} className="block">{c}</span>)}{!coversOf(u).length && '—'}</td>}
                <td>{(u.schools || []).map(s => s.name).join(', ') || <span className="max-md:hidden">—</span>}</td>
                <td className="max-md:hidden! break-words">{u.google_ou || '—'}</td>
                <td className="max-md:hidden!">{u.effective_policy_name || '—'}</td>
                <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                  {isSuperAdmin && u.id !== me?.id && <RowMenu label={u.full_name || u.email} items={[{ label: 'Edit Roles', onClick: () => setEditing(u) }]} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <Pager page={page + 1} pages={pageCount} onChange={n => setPage(n - 1)} />
    </div>
  );
}
