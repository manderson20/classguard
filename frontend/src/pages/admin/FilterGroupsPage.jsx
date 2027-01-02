import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import ListPanels from '../../components/page/ListPanels';
import MemberRows from '../../components/page/MemberRows';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';

const usePolicies = () => useQuery({
  queryKey: ['policies-list'],
  queryFn:  () => api.get('/policies'),
  select:   data => (data.policies || data).filter(p => !p.for_staff), // filter groups are for students
}).data || [];

function PolicyOptions({ policies }) {
  return policies.map(p => <option key={p.id} value={p.id}>{p.name}</option>);
}

function NewFilterGroup({ onClose, onCreated }) {
  const policies = usePolicies();
  const [form, setForm] = useState({ name: '', description: '', policy_id: '' });
  const create = useMutation({
    mutationFn: () => api.post('/filter-groups', { name: form.name.trim(), description: form.description || null, policy_id: form.policy_id || null }),
    onSuccess: onCreated,
  });
  const field = name => ({ className: 'input', value: form[name], onChange: e => setForm(f => ({ ...f, [name]: e.target.value })) });
  return (
    <Modal title="New Filter Group" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="new-filter-group" className="btn-primary" disabled={!form.name.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create Group'}</button>
      </>
    )}>
      <form id="new-filter-group" className="space-y-3" onSubmit={e => { e.preventDefault(); if (form.name.trim()) create.mutate(); }}>
        <p className="text-sm text-slate-600">A named group for students needing extra internet restrictions. Assign a filter policy below.</p>
        <label className="block"><span className="label">Name</span><input {...field('name')} autoFocus placeholder="e.g. Restricted Access, Tier 1" /></label>
        <label className="block"><span className="label">Description (Optional)</span><input {...field('description')} placeholder="e.g. Students with ongoing policy violations" /></label>
        <label className="block"><span className="label">Filter Policy (Optional, Can Assign Later)</span>
          <select {...field('policy_id')}><option value="">Select Policy</option><PolicyOptions policies={policies} /></select>
        </label>
        {create.isError && <p role="alert" className="text-sm text-red-600">{create.error.message}</p>}
      </form>
    </Modal>
  );
}

function AddStudent({ members, busy, onAdd }) {
  const [search, setSearch] = useState('');
  const { data: found, error } = useQuery({
    queryKey: ['student-search', search],
    queryFn:  () => api.get(`/users?${new URLSearchParams({ search, role: 'student', limit: 10 })}`).then(d => d.users || d),
    enabled:  search.trim().length >= 2,
  });
  return (
    <div className="mb-4">
      <input type="search" className="input" placeholder="Search by Name or Email…" aria-label="Search students by name or email" value={search} onChange={e => setSearch(e.target.value)} autoFocus />
      {error && <p role="alert" className="text-sm text-red-600 mt-2">{error.message}</p>}
      {found && search.trim().length >= 2 && (
        <ul className="mt-1 border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-60 overflow-y-auto text-sm">
          {!found.length && <li className="px-4 py-3 text-slate-500">No students found.</li>}
          {found.map(s => {
            const member = members.some(m => m.id === s.id);
            return (
              <li key={s.id}>
                <button type="button" disabled={member || busy} onClick={() => onAdd(s.id)} className="block w-full text-left px-4 py-2.5 hover:bg-slate-50 disabled:opacity-50">
                  <span className="block font-medium text-slate-900">{s.full_name || s.email}</span>
                  <span className="block text-slate-500 break-all">{s.email}{member && ' (already in the group)'}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function FilterGroup({ group, onDeleted }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('filter_groups.edit');
  const [adding, setAdding] = useState(false);
  const policies = usePolicies();
  const path = `/filter-groups/${group.id}`;
  const { data, error } = useQuery({ queryKey: ['filter-group', group.id], queryFn: () => api.get(path) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['filter-group', group.id] });
    qc.invalidateQueries({ queryKey: ['filter-groups'] });
  };
  const setPolicy = useMutation({
    mutationFn: id => (id ? api.put(`${path}/policy`, { policy_id: id }) : api.delete(`${path}/policy`)),
    onSuccess: refresh,
  });
  const add    = useMutation({ mutationFn: id => api.post(`${path}/members`, { user_id: id }), onSuccess: () => { setAdding(false); refresh(); } });
  const take   = useMutation({ mutationFn: id => api.delete(`${path}/members/${id}`), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.delete(path), onSuccess: () => { onDeleted(); qc.invalidateQueries({ queryKey: ['filter-groups'] }); } });
  const problem = error || setPolicy.error || add.error || take.error || remove.error;
  const members = data?.members || [];

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 break-words">{group.name}</h2>
          {group.description && <p className="text-sm text-slate-500">{group.description}</p>}
        </div>
        {can('filter_groups.delete') && <RowMenu label={group.name} items={[
          { label: 'Delete Group', danger: true, onClick: async () => {
            if (await ask({ title: `Delete “${group.name}”?`, text: 'Students will no longer be filtered by this group’s policy.' })) remove.mutate();
          } },
        ]} />}
      </div>
      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      {!data ? !error && <p className="text-sm text-slate-500">Loading…</p> : (
        <>
          <label className="block max-w-md">
            <span className="block font-semibold text-slate-900 text-sm mb-1.5">Filter Policy</span>
            <select className="input" value={data.policy_id || ''} disabled={!mayEdit || setPolicy.isPending} onChange={e => setPolicy.mutate(e.target.value)}>
              <option value="">No Policy</option>
              <PolicyOptions policies={policies} />
            </select>
          </label>
          <p className="text-sm text-slate-600 mt-2">
            {!data.policy_id ? <Status kind="warn"><span className="whitespace-normal">No policy assigned. Students in this group use their normal policy.</span></Status>
              : data.policy_default_action === 'block' ? 'Allowlist-Only: everything that isn’t allowed is blocked.' : 'Standard Filter'}
          </p>

          <div className="flex items-center justify-between gap-3 border-t border-slate-100 mt-5 pt-4 mb-3">
            <h3 className="font-semibold text-slate-900">Students ({members.length})</h3>
            {mayEdit && <button type="button" className="btn-secondary" aria-expanded={adding} onClick={() => setAdding(a => !a)}>{adding ? 'Cancel' : 'Add Student'}</button>}
          </div>
          {adding && <AddStudent members={members} busy={add.isPending} onAdd={id => add.mutate(id)} />}
          <MemberRows members={members} empty="No students in this group." mayEdit={mayEdit} busy={take.isPending} onRemove={id => take.mutate(id)} />
        </>
      )}
    </div>
  );
}

export default function FilterGroupsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const { data: groups = [], isLoading, error } = useQuery({ queryKey: ['filter-groups'], queryFn: () => api.get('/filter-groups') });
  const group = groups.find(g => g.id === selected);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Filter Groups" actions={can('filter_groups.edit') && <button type="button" className="btn-primary" onClick={() => setCreating(true)}>New Filter Group</button>}>
        Groups of students who need a stricter policy. It applies whatever class or OU they are in.
      </PageHeader>
      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}

      <ListPanels label="Filter groups" loading={isLoading} empty="No filter groups yet. Create one to start assigning restrictive policies."
        hint="Select a filter group to manage students and policy" back="All Filter Groups" selected={group?.id} onSelect={setSelected}
        items={groups.map(g => ({
          id: g.id, title: g.name,
          note: `${g.member_count ?? 0} student${Number(g.member_count) === 1 ? '' : 's'}`,
          more: g.policy_name
            ? <span className="block text-slate-600">{g.policy_name}{g.policy_default_action === 'block' && ', allowlist-only'}</span>
            : <Status kind="warn">No Policy Assigned</Status>,
        }))}>
        {group && <FilterGroup key={group.id} group={group} onDeleted={() => setSelected(null)} />}
      </ListPanels>

      {creating && <NewFilterGroup onClose={() => setCreating(false)} onCreated={data => { setCreating(false); setSelected(data.id); qc.invalidateQueries({ queryKey: ['filter-groups'] }); }} />}
    </div>
  );
}
