import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { BASE_TYPES, roleLabel, useAccountTypes } from '../../lib/accountTypes';

const EMPTY = { name: '', description: '', base_role: 'staff' };

function TypeForm({ initial, onSave, onCancel, saving, error }) {
  const [form, setForm] = useState(initial);
  const f = (field) => (e) => setForm(v => ({ ...v, [field]: e.target.value }));
  const isNew = !initial.id;
  return (
    <form className="space-y-3" onSubmit={e => { e.preventDefault(); onSave(form); }}>
      <div>
        <label className="label" htmlFor="type-name">Name</label>
        <input id="type-name" className="input" maxLength={60} placeholder="Paraprofessional" value={form.name} onChange={f('name')} autoFocus />
      </div>
      <div>
        <label className="label" htmlFor="type-description">Description</label>
        <input id="type-description" className="input" maxLength={300} placeholder="Optional" value={form.description || ''} onChange={f('description')} />
      </div>
      {isNew && (
        <fieldset>
          <legend className="label">Treat these people as</legend>
          <div className="space-y-2">
            {BASE_TYPES.map(b => (
              <label key={b.value} className="flex items-start gap-2.5 text-sm cursor-pointer">
                <input type="radio" name="base" className="mt-1" checked={form.base_role === b.value} onChange={() => setForm(v => ({ ...v, base_role: b.value }))} />
                <span>
                  <span className="text-slate-800">{b.label}</span>
                  <span className="block text-xs text-slate-500">{b.hint}</span>
                </span>
              </label>
            ))}
          </div>
          <p className="text-xs text-slate-500 mt-2">This can&apos;t be changed later, so an edit can never turn students into staff by accident.</p>
        </fieldset>
      )}
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
      <div className="flex justify-end gap-3">
        <button type="button" className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn-primary" disabled={!form.name.trim() || saving}>
          {saving ? 'Saving…' : isNew ? 'Add type' : 'Save'}
        </button>
      </div>
    </form>
  );
}

// Add, rename and remove the school's own account types.
export default function AccountTypesModal({ onClose }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const types = useAccountTypes();
  const [editing, setEditing] = useState(null); // a type, EMPTY for a new one, or null

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['account-types'] });
    qc.invalidateQueries({ queryKey: ['users'] });
  };
  const save = useMutation({
    mutationFn: ({ id, name, description, base_role }) => (id
      ? api.patch(`/account-types/${id}`, { name, description })
      : api.post('/account-types', { name, description, base_role })),
    onSuccess: () => { refresh(); setEditing(null); },
  });
  const remove = useMutation({
    mutationFn: (id) => api.delete(`/account-types/${id}`),
    onSuccess: refresh,
  });
  const edit = (type) => { save.reset(); remove.reset(); setEditing(type); };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Account types" className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-full overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-900 text-lg">Account types</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 text-xl leading-none">✕</button>
        </div>

        <div className="px-6 py-5">
          {editing ? (
            <TypeForm key={editing.id || 'new'} initial={editing} onSave={save.mutate} saving={save.isPending}
              error={save.error?.message} onCancel={() => setEditing(null)} />
          ) : (
            <>
              <p className="text-sm text-slate-500 mb-4">
                Student, Staff, Teacher, Admin and Super Admin are built in. Add your own for groups you want to name separately.
              </p>
              {types.length === 0 ? (
                <p className="text-sm text-slate-500 text-center py-6 border border-dashed border-slate-200 rounded-lg">No types of your own yet</p>
              ) : (
                <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">
                  {types.map(t => (
                    <li key={t.id} className="flex items-start gap-3 px-3 py-2.5 text-sm">
                      <div className="min-w-0 flex-1">
                        <div className="text-slate-800 font-medium">{t.name}</div>
                        {t.description && <div className="text-xs text-slate-500">{t.description}</div>}
                        <div className="text-xs text-slate-500">
                          Treated as {roleLabel(t.base_role).toLowerCase()} · {t.user_count} {t.user_count === 1 ? 'person' : 'people'}
                        </div>
                      </div>
                      {can('account_types.edit') && (
                        <button className="text-xs text-primary-600 hover:underline" aria-label={`Edit ${t.name}`} onClick={() => edit(t)}>Edit</button>
                      )}
                      {can('account_types.delete') && (
                        <button className="text-xs text-red-600 hover:underline" aria-label={`Delete ${t.name}`} disabled={remove.isPending}
                          onClick={() => {
                            if (confirm(`Delete "${t.name}"? Its people become plain ${roleLabel(t.base_role)} accounts.`)) remove.mutate(t.id);
                          }}>
                          Delete
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {remove.isError && <p className="text-sm text-red-600 mt-3" role="alert">{remove.error.message}</p>}
              {can('account_types.edit') && (
                <button className="btn-primary mt-4" onClick={() => edit(EMPTY)}>+ Add type</button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
