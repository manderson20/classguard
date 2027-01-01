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
import { ACCOUNT_TYPES, accountTypeLabel, useAccountTypes } from '../../lib/accountTypes';

const ROLE_BADGE = {
  student:    'badge-slate',
  staff:      'badge-green',
  teacher:    'badge-blue',
  admin:      'badge-purple',
  superadmin: 'bg-yellow-100 text-yellow-800 text-xs font-semibold px-2 py-0.5 rounded-full',
};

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
    queryKey: ['schools'],
    queryFn:  () => api.get('/schools'),
    staleTime: 60_000,
  });

  const { data, isLoading } = useQuery({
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
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Users</h1>
        <div className="flex items-center gap-4">
          <span className="text-slate-400 text-sm">{total.toLocaleString()} users</span>
          {can('account_types.view') && (
            <button className="btn-secondary text-sm" onClick={() => setTypesOpen(true)}>Account Types</button>
          )}
          {isSuperAdmin && (
            <button className="btn-primary text-sm" onClick={() => setAddOpen(true)}>
              + Add Local User
            </button>
          )}
        </div>
      </div>

      {typesOpen && <AccountTypesModal onClose={() => setTypesOpen(false)} />}
      {addOpen && <AddUserModal onClose={() => setAddOpen(false)} />}
      {editing && <EditRolesModal user={editing} onClose={() => setEditing(null)} />}

      {/* Filters */}
      <div className="flex gap-3 mb-5">
        <input
          className="input flex-1 max-w-xs"
          placeholder="Search name or email…"
          value={search}
          onChange={e => handleSearch(e.target.value)}
        />
        <select className="input w-44" value={roleFilter} onChange={e => handleRoleFilter(e.target.value)}>
          <option value="">All Account Types</option>
          <AccountTypeOptions builtin={ACCOUNT_TYPES} types={accountTypes} />
        </select>
        {schools.length > 0 && (
          <select className="input w-44" value={schoolFilter} onChange={e => handleSchoolFilter(e.target.value)}>
            <option value="">All Schools</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <select className="input w-44" aria-label="On and off" value={offFilter} onChange={e => handleOffFilter(e.target.value)}>
          <option value="">On and Off</option>
          <option value="0">On</option>
          <option value="1">Off</option>
        </select>
      </div>

      {/* Table */}
      <div className="card overflow-hidden">
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="bg-slate-50 border-b border-slate-200">
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">User</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">OU</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">School</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Roles</th>
              <th className="px-4 py-3 text-xs font-semibold text-slate-500 uppercase tracking-wide">Policy</th>
              <th className="px-4 py-3" />
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {isLoading && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400 text-sm">Loading…</td></tr>
            )}
            {!isLoading && users.length === 0 && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-400 text-sm">No users found</td></tr>
            )}
            {users.map(u => (
              <tr key={u.id} className="hover:bg-slate-50">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <Avatar photoUrl={u.photo_url} name={u.full_name} email={u.email} />
                    <div>
                      <div className="font-medium text-slate-800">{u.full_name || '—'}</div>
                      <div className="text-xs text-slate-400">{u.email}</div>
                      <AccountOff user={u} compact />
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-slate-500 font-mono max-w-[180px] truncate">{u.google_ou || '—'}</td>
                <td className="px-4 py-3 text-xs text-slate-600 max-w-[160px] truncate" title={(u.schools || []).map(s => s.name).join(', ')}>
                  {(u.schools || []).map(s => s.name).join(', ') || '—'}
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className={ROLE_BADGE[u.role] || 'badge-slate'}>{accountTypeLabel(u)}</span>
                    {u.role !== 'student' && u.role !== 'superadmin' && (u.extra_roles || []).map(r => (
                      <span key={r.id} className="badge-slate">{r.name}</span>
                    ))}
                    {isSuperAdmin && u.id !== me?.id && (
                      <button className="text-xs text-primary-600 hover:underline" onClick={() => setEditing(u)}
                        aria-label={`Edit roles for ${u.full_name || u.email}`}>
                        Edit
                      </button>
                    )}
                  </div>
                </td>
                <td className="px-4 py-3 text-xs text-slate-500">{u.policy ? can('policies.view') ? <Link to={`/admin/policies/${u.policy.id}`} className="text-primary-600 hover:underline">{u.policy.name}</Link> : u.policy.name : '—'}</td>
                <td className="px-4 py-3 text-right">
                  <Link to={`/admin/users/${u.id}`} className="text-xs text-primary-600 hover:underline">
                    View →
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {pageCount > 1 && (
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-slate-400">
            Page {page + 1} of {pageCount.toLocaleString()}
          </span>
          <div className="flex gap-2">
            <button
              className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
              onClick={() => setPage(p => Math.max(0, p - 1))}
              disabled={page === 0}
            >
              ← Previous
            </button>
            <button
              className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40"
              onClick={() => setPage(p => Math.min(pageCount - 1, p + 1))}
              disabled={page >= pageCount - 1}
            >
              Next →
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
