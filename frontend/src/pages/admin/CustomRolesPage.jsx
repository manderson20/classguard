import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';

const ACTIONS = [
  { key: 'view',   label: 'View' },
  { key: 'edit',   label: 'Edit' },
  { key: 'delete', label: 'Delete' },
];

const BASE_ORDER = { superadmin: 0, admin: 1, teacher: 2 };

function RoleButton({ role, active, onClick }) {
  return (
    <button
      onClick={onClick}
      className={`w-full text-left p-4 rounded-xl border text-sm transition-colors
        ${active ? 'bg-primary-600 text-white border-primary-600' : 'card border-transparent hover:border-slate-200'}`}
    >
      <div className="font-medium">{role.name}</div>
      {role.description && (
        <div className={`text-xs mt-0.5 truncate ${active ? 'text-primary-200' : 'text-slate-400'}`}>{role.description}</div>
      )}
      <div className={`text-xs mt-1 ${active ? 'text-primary-200' : 'text-slate-400'}`}>
        {role.user_count ?? 0} {role.user_count === 1 ? 'person' : 'people'}
      </div>
    </button>
  );
}

// One row per area, one checkbox per action the area has.
function PermissionTable({ section, areas, checked, onChange }) {
  const keys = areas.flatMap(a => a.actions.map(action => `${a.key}.${action}`));
  const allOn = keys.every(k => checked.has(k));

  // Edit and Delete are no use without View, so ticking either ticks View
  // and unticking View clears the row. The server does the same on save.
  const toggle = (area, action) => {
    const next = new Set(checked);
    const key = `${area.key}.${action}`;
    if (!next.has(key)) {
      next.add(key);
      if (area.actions.includes('view')) next.add(`${area.key}.view`);
    } else if (action === 'view') {
      area.actions.forEach(a => next.delete(`${area.key}.${a}`));
    } else {
      next.delete(key);
    }
    onChange(next);
  };

  const toggleAll = () => {
    const next = new Set(checked);
    keys.forEach(k => (allOn ? next.delete(k) : next.add(k)));
    onChange(next);
  };

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="border-b border-slate-200">
          <th className="text-left py-2 font-semibold text-slate-900">
            {section}
            <button type="button" className="ml-2 text-xs font-normal text-primary-600 hover:underline" onClick={toggleAll}
              aria-label={`${allOn ? 'Clear' : 'Select'} all in ${section}`}>
              {allOn ? 'Clear all' : 'Select all'}
            </button>
          </th>
          {ACTIONS.map(a => <th key={a.key} className="w-16 py-2 text-xs font-medium text-slate-500">{a.label}</th>)}
        </tr>
      </thead>
      <tbody>
        {areas.map(area => (
          <tr key={area.key} className="border-b border-slate-100 last:border-0">
            <td className="py-2 pr-3">
              <span className="text-slate-800">{area.label}</span>
              {area.sensitive && <span className="ml-2 badge-yellow">Sensitive</span>}
              {area.hint && <span className="block text-xs text-slate-500">{area.hint}</span>}
            </td>
            {ACTIONS.map(a => (
              <td key={a.key} className="text-center">
                {area.actions.includes(a.key) && (
                  <input
                    type="checkbox"
                    aria-label={`${area.label}: ${a.label}`}
                    checked={checked.has(`${area.key}.${a.key}`)}
                    onChange={() => toggle(area, a.key)}
                  />
                )}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function RoleDetail({ role, catalog, onDeleted }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(null); // null until something is changed

  const { data: detail, isLoading } = useQuery({
    queryKey: ['custom-role', role.id],
    queryFn:  () => api.get(`/custom-roles/${role.id}`),
  });

  const save = useMutation({
    mutationFn: () => api.put(`/custom-roles/${role.id}/permissions`, { permissions: [...draft] }),
    onSuccess:  async () => {
      await qc.invalidateQueries({ queryKey: ['custom-role', role.id] });
      setDraft(null);
    },
  });

  const remove = useMutation({
    mutationFn: () => api.delete(`/custom-roles/${role.id}`),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['custom-roles'] }); onDeleted(); },
  });

  const checked = draft || new Set(detail?.permissions || []);
  const sections = catalog.reduce((acc, area) => {
    (acc[area.section] ||= []).push(area);
    return acc;
  }, {});
  const users = detail?.users || [];
  const error = save.error || remove.error;

  return (
    <div className="card p-5">
      <div className="flex items-center justify-between mb-1">
        <h2 className="font-semibold text-slate-900">{role.name}</h2>
        {!role.is_builtin && (
          <button
            className="text-xs text-red-600 hover:underline"
            disabled={remove.isPending}
            onClick={() => {
              if (confirm(`Delete "${role.name}"? The people who have it lose what it gives them and keep what their other roles give.`)) remove.mutate();
            }}
          >
            Delete role
          </button>
        )}
      </div>
      {role.description && <p className="text-xs text-slate-500 mb-3">{role.description}</p>}

      {users.length > 0 && (
        <p className="text-xs text-slate-500 mb-4">
          Given to: {users.map(u => u.full_name || u.email).join(', ')}
          {detail.user_count > users.length ? ` and ${detail.user_count - users.length} more` : ''}
        </p>
      )}

      {role.is_locked ? (
        <div className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-800">
          Super Admin always has every permission and can't be changed, so there is always an account with full access.
        </div>
      ) : isLoading ? (
        <div className="text-slate-400 text-sm">Loading…</div>
      ) : (
        <>
          <div className="space-y-6">
            {Object.entries(sections).map(([section, areas]) => (
              <PermissionTable key={section} section={section} areas={areas} checked={checked} onChange={setDraft} />
            ))}
          </div>
          {/* -bottom-20 cancels the page's own bottom padding (Layout.jsx) */}
          <div className="sticky -bottom-20 bg-white border-t border-slate-100 -mx-5 -mb-5 mt-4 pl-5 pr-56 py-3 rounded-b-xl flex items-center justify-end gap-3">
            {error && <p className="text-sm text-red-600 mr-auto">{error.message}</p>}
            {!error && draft && <p className="text-sm text-slate-500 mr-auto">Unsaved changes</p>}
            <button className="btn-secondary" disabled={!draft || save.isPending} onClick={() => setDraft(null)}>Undo</button>
            <button className="btn-primary" disabled={!draft || save.isPending} onClick={() => save.mutate()}>
              {save.isPending ? 'Saving…' : 'Save Permissions'}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function CreateRoleModal({ roles, onClose, onCreated }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', description: '', copy_from: '' });
  const f = (field) => (e) => setForm(v => ({ ...v, [field]: e.target.value }));

  const create = useMutation({
    mutationFn: () => api.post('/custom-roles', { ...form, copy_from: form.copy_from || null }),
    onSuccess:  async (role) => {
      await qc.invalidateQueries({ queryKey: ['custom-roles'] });
      onCreated(role.id);
    },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
      <form
        role="dialog" aria-modal="true" aria-label="Create role"
        className="bg-white rounded-xl shadow-xl p-6 max-w-sm w-full mx-4"
        onSubmit={e => { e.preventDefault(); create.mutate(); }}
      >
        <h2 className="font-semibold text-slate-900 mb-4">Create Role</h2>
        <div className="space-y-3 mb-5">
          <div>
            <label className="label" htmlFor="role-name">Name</label>
            <input id="role-name" className="input" value={form.name} onChange={f('name')} autoFocus />
          </div>
          <div>
            <label className="label" htmlFor="role-description">Description</label>
            <input id="role-description" className="input" placeholder="Optional" value={form.description} onChange={f('description')} />
          </div>
          <div>
            <label className="label" htmlFor="role-copy">Start from</label>
            <select id="role-copy" className="input" value={form.copy_from} onChange={f('copy_from')}>
              <option value="">No permissions</option>
              {roles.filter(r => !r.is_locked).map(r => <option key={r.id} value={r.id}>Same as {r.name}</option>)}
            </select>
          </div>
          {create.isError && <p className="text-sm text-red-600">{create.error.message}</p>}
        </div>
        <div className="flex gap-3 justify-end">
          <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn-primary" disabled={!form.name.trim() || create.isPending}>
            {create.isPending ? 'Creating…' : 'Create'}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function CustomRolesPage() {
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);

  const { data: catalog = [] } = useQuery({
    queryKey: ['custom-roles-catalog'],
    queryFn:  () => api.get('/custom-roles/catalog'),
  });
  const { data: roles = [], isLoading } = useQuery({
    queryKey: ['custom-roles'],
    queryFn:  () => api.get('/custom-roles'),
  });

  const role = roles.find(r => r.id === selected);
  const builtin = roles.filter(r => r.is_builtin).sort((a, b) => BASE_ORDER[a.base_role] - BASE_ORDER[b.base_role]);
  const extra = roles.filter(r => !r.is_builtin);

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-2">
        <h1 className="text-2xl font-bold text-slate-900">Roles &amp; Permissions</h1>
        <button className="btn-primary" onClick={() => setCreating(true)}>+ New Role</button>
      </div>
      <p className="text-sm text-slate-500 mb-6 max-w-3xl">
        A role is a group of permissions. People can have several roles, and what those roles give adds together:
        one role never takes away what another gives. Teachers and admins get the matching built-in role
        automatically. Give someone extra roles from Users.
      </p>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
        <div className="space-y-4">
          <div className="space-y-2">
            <h2 className="text-xs font-semibold text-slate-500 px-1">Built-in roles</h2>
            {builtin.map(r => <RoleButton key={r.id} role={r} active={selected === r.id} onClick={() => setSelected(r.id)} />)}
          </div>
          <div className="space-y-2">
            <h2 className="text-xs font-semibold text-slate-500 px-1">Extra roles</h2>
            {isLoading && <div className="text-slate-400 text-sm">Loading…</div>}
            {extra.map(r => <RoleButton key={r.id} role={r} active={selected === r.id} onClick={() => setSelected(r.id)} />)}
            {!isLoading && extra.length === 0 && (
              <div className="text-slate-500 text-sm text-center py-6">No extra roles yet</div>
            )}
          </div>
        </div>

        <div className="lg:col-span-2">
          {role
            ? <RoleDetail key={role.id} role={role} catalog={catalog} onDeleted={() => setSelected(null)} />
            : <div className="card p-10 text-center text-slate-500 text-sm">Select a role to see or change its permissions</div>}
        </div>
      </div>

      {creating && (
        <CreateRoleModal roles={roles} onClose={() => setCreating(false)}
          onCreated={id => { setCreating(false); setSelected(id); }} />
      )}
    </div>
  );
}
