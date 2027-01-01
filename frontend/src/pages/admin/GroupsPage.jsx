import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import ListPanels from '../../components/page/ListPanels';
import MemberRows from '../../components/page/MemberRows';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';

function NewGroup({ onClose, onCreated }) {
  const [form, setForm] = useState({ name: '', description: '' });
  const create = useMutation({ mutationFn: () => api.post('/groups', form), onSuccess: onCreated });
  const field = name => ({ className: 'input', value: form[name], onChange: e => setForm(f => ({ ...f, [name]: e.target.value })) });
  return (
    <Modal title="Create Group" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="new-group" className="btn-primary" disabled={!form.name.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</button>
      </>
    )}>
      <form id="new-group" className="space-y-3" onSubmit={e => { e.preventDefault(); if (form.name.trim()) create.mutate(); }}>
        <label className="block"><span className="label">Name</span><input {...field('name')} autoFocus /></label>
        <label className="block"><span className="label">Description</span><input {...field('description')} placeholder="Optional" /></label>
        {create.isError && <p role="alert" className="text-sm text-red-600">{create.error.message}</p>}
      </form>
    </Modal>
  );
}

function GroupDetail({ group, onDeleted }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('groups.edit');
  const [email, setEmail] = useState('');
  const { data, error } = useQuery({ queryKey: ['group', group.id], queryFn: () => api.get(`/groups/${group.id}`) });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['group', group.id] });
    qc.invalidateQueries({ queryKey: ['groups'] });
  };
  const add    = useMutation({ mutationFn: () => api.post(`/groups/${group.id}/members`, { email }), onSuccess: () => { setEmail(''); refresh(); } });
  const take   = useMutation({ mutationFn: id => api.delete(`/groups/${group.id}/members/${id}`), onSuccess: refresh });
  const remove = useMutation({ mutationFn: () => api.delete(`/groups/${group.id}`), onSuccess: () => { onDeleted(); qc.invalidateQueries({ queryKey: ['groups'] }); } });
  const problem = error || add.error || take.error || remove.error;

  return (
    <div className="card p-4 sm:p-5">
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900 break-words">{group.name}</h2>
          {group.description && <p className="text-sm text-slate-500">{group.description}</p>}
        </div>
        {can('groups.delete') && <RowMenu label={group.name} items={[
          { label: 'Delete Group', danger: true, onClick: async () => { if (await ask({ title: `Delete “${group.name}”?` })) remove.mutate(); } },
        ]} />}
      </div>
      {mayEdit && (
        <form className="flex gap-2 mb-4" onSubmit={e => { e.preventDefault(); if (email.trim()) add.mutate(); }}>
          <input className="input" placeholder="student@example.org" aria-label="Email address of the new member" value={email} onChange={e => setEmail(e.target.value)} />
          <button className="btn-primary flex-shrink-0" disabled={!email.trim() || add.isPending}>Add Member</button>
        </form>
      )}
      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      {data ? <MemberRows members={data.members || []} empty="No members in this group." mayEdit={mayEdit} busy={take.isPending} onRemove={id => take.mutate(id)} />
        : !error && <p className="text-sm text-slate-500">Loading…</p>}
    </div>
  );
}

export default function GroupsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [selected, setSelected] = useState(null);
  const [creating, setCreating] = useState(false);
  const { data: groups = [], isLoading, error } = useQuery({ queryKey: ['groups'], queryFn: () => api.get('/groups') });
  const group = groups.find(g => g.id === selected);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Groups" actions={can('groups.edit') && <button type="button" className="btn-primary" onClick={() => setCreating(true)}>New Group</button>}>
        Google Workspace groups and your own groups, for assigning policies. To restrict students further, use{' '}
        <Link to="/admin/filter-groups" className="text-primary-700 hover:underline">Filter Groups</Link>.
      </PageHeader>
      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}

      <ListPanels label="Groups" loading={isLoading} empty="No groups yet." hint="Select a group to manage its members" back="All Groups"
        selected={group?.id} onSelect={setSelected}
        items={groups.map(g => ({
          id: g.id, title: g.name,
          note: `${g.member_count ?? 0} member${Number(g.member_count) === 1 ? '' : 's'}, ${g.group_type === 'google' ? 'Google Workspace' : 'ClassGuard'}`,
          more: g.description && <span className="block text-slate-500 truncate">{g.description}</span>,
        }))}>
        {group && <GroupDetail key={group.id} group={group} onDeleted={() => setSelected(null)} />}
      </ListPanels>

      {creating && <NewGroup onClose={() => setCreating(false)} onCreated={data => { setCreating(false); setSelected(data.id); qc.invalidateQueries({ queryKey: ['groups'] }); }} />}
    </div>
  );
}
