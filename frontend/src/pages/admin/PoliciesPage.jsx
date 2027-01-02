import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';

function NewPolicy({ onClose }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [staff, setStaff] = useState(false);
  const create = useMutation({
    mutationFn: () => api.post('/policies', { name: name.trim(), is_default: false, for_staff: staff }),
    onSuccess: data => {
      qc.invalidateQueries({ queryKey: ['policies'] });
      navigate(`/admin/policies/${data.id}`);
    },
  });
  return (
    <Modal title="New Policy" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="new-policy" className="btn-primary" disabled={!name.trim() || create.isPending}>{create.isPending ? 'Creating…' : 'Create'}</button>
      </>
    )}>
      <form id="new-policy" onSubmit={e => { e.preventDefault(); if (name.trim()) create.mutate(); }}>
        <label className="block"><span className="label">Name This Policy</span>
          <input autoFocus className="input" placeholder="e.g. Elementary Standard" value={name} onChange={e => setName(e.target.value)} />
        </label>
        <p className="label mt-4">Applies To</p>
        <Choice label="Applies To" value={staff} onChange={setStaff} options={[[false, 'Students'], [true, 'Staff']]} />
        {create.isError && <p role="alert" className="text-red-600 text-sm mt-2">{create.error.message}</p>}
      </form>
    </Modal>
  );
}

const capital = text => text?.replace(/^./, c => c.toUpperCase());

export default function PoliciesPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [creating, setCreating] = useState(false);
  const refresh = { onSuccess: () => qc.invalidateQueries({ queryKey: ['policies'] }) };

  const { data: policies = [], isLoading, error } = useQuery({ queryKey: ['policies'], queryFn: () => api.get('/policies') });
  const clone  = useMutation({ mutationFn: id => api.post(`/policies/${id}/clone`), ...refresh });
  const remove = useMutation({ mutationFn: id => api.delete(`/policies/${id}`), ...refresh });
  const problem = error || clone.error || remove.error;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Policies" actions={(
        <>
          <Link to="/admin/policy-map" className="btn-secondary">Policy Map</Link>
          <Link to="/admin/policy-map?tab=check" className="btn-secondary">Check a Website</Link>
          {can('policies.edit') && <button type="button" className="btn-primary" onClick={() => setCreating(true)}>New Policy</button>}
        </>
      )}>
        What people can open, and who each set of rules is for.
      </PageHeader>

      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Policy</th><th>Applies To</th><th>Mode</th><th>Assignments</th><th>Rules</th><th /></tr></thead>
          <tbody>
            {!policies.length && !error && <EmptyRow loading={isLoading} columns={6}>No policies yet. Click New Policy to get started.</EmptyRow>}
            {policies.map(p => (
              <tr key={p.id} className="relative">
                <td className="md:max-w-xl max-md:pr-12!">
                  <Link to={`/admin/policies/${p.id}`} className="font-semibold text-primary-700 hover:underline">{p.name}</Link>
                  {p.is_default && <span className="badge-blue ml-2">District</span>}
                  {p.description && <span className="block text-slate-500">{p.description}</span>}
                  {p.student_count !== undefined && (
                    <span className="block text-slate-600 mt-1">
                      <Status kind="warn">Blocks by Default</Status>
                      <span className="block">
                        Every site that isn’t allowed in this policy is blocked in Chrome for{' '}
                        {p.for_staff ? `${p.student_count} staff` : p.student_count === 1 ? '1 student' : `${p.student_count} students`}, unless Passive Mode is on.
                        {p.is_network_policy && ' It is also applied to All School Networks, so this counts for every device there.'}
                      </span>
                    </span>
                  )}
                </td>
                <td data-label="Applies To">{p.is_default ? 'Everyone' : p.for_staff ? 'Staff' : 'Students'}</td>
                <td data-label="Mode">{capital(p.mode)}</td>
                <td data-label="Assignments">{p.assignment_count ?? 0}</td>
                <td data-label="Rules">{p.rule_count ?? 0}</td>
                <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                  <RowMenu label={p.name} items={[
                    can('policies.edit') && { label: 'Clone', disabled: clone.isPending, onClick: () => clone.mutate(p.id) },
                    can('policies.delete') && !p.is_default && { label: 'Delete', danger: true, onClick: async () => {
                      if (await ask({ title: `Delete “${p.name}”?`, text: p.for_staff ? 'Staff assigned to it aren’t filtered any more, unless another staff policy reaches them.' : 'Any students assigned to it fall back to the default policy.' })) remove.mutate(p.id);
                    } },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {creating && <NewPolicy onClose={() => setCreating(false)} />}
    </div>
  );
}
