import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../../components/Modal';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';

const FORMATS = [
  { value: 'domain_list', name: 'Plain domain list', hint: 'one domain per line' },
  { value: 'hosts',       name: 'Hosts File',        hint: '0.0.0.0 example.com' },
  { value: 'dnsmasq',     name: 'Dnsmasq',           hint: 'address=/example.com/' },
  { value: 'url_list',    name: 'URL Patterns',      hint: '*.example.com/ (entries for single pages are skipped)' },
];
const FORMAT_NAMES = Object.fromEntries(FORMATS.map(f => [f.value, f.name]));

function AddBlocklist({ onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ name: '', url: '', format: 'domain_list' });
  const create = useMutation({
    mutationFn: () => api.post('/blocklists', { ...form, category: 'custom' }),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['blocklists'] }); onClose(); },
  });
  const ready = form.name.trim() && form.url.trim();
  const field = name => ({ className: 'input', value: form[name], onChange: e => setForm(f => ({ ...f, [name]: e.target.value })) });
  return (
    <Modal title="Add Blocklist" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button form="add-blocklist" className="btn-primary" disabled={!ready || create.isPending}>{create.isPending ? 'Adding…' : 'Add Blocklist'}</button>
      </>
    )}>
      <form id="add-blocklist" className="space-y-3" onSubmit={e => { e.preventDefault(); if (ready) create.mutate(); }}>
        <label className="block"><span className="label">Name</span><input {...field('name')} autoFocus /></label>
        <label className="block"><span className="label">Source URL</span><input {...field('url')} type="url" placeholder="https://…" /></label>
        <label className="block"><span className="label">List Format</span>
          <select {...field('format')}>{FORMATS.map(f => <option key={f.value} value={f.value}>{f.name} ({f.hint})</option>)}</select>
        </label>
        <p className="text-sm text-slate-500">Blocklist will be inactive until manually synced and enabled.</p>
        {create.isError && <p role="alert" className="text-sm text-red-600">{create.error.message}</p>}
      </form>
    </Modal>
  );
}

function AssignBlocklist({ list, onClose }) {
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const { data: policies = [], isLoading } = useQuery({ queryKey: ['policies'], queryFn: () => api.get('/policies') });
  const attach = useMutation({
    mutationFn: policyId => api.post(`/policies/${policyId}/blocklists`, { source_id: list.id }),
    onSuccess:  () => { qc.invalidateQueries({ queryKey: ['policies'] }); onClose(); },
  });
  const found = policies.filter(p => p.name.toLowerCase().includes(search.trim().toLowerCase()));
  return (
    <Modal title={`Assign “${list.name}”`} onClose={onClose} footer={<button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>}>
      <p className="text-sm text-slate-600 mb-3">Choose a policy to attach this blocklist to.</p>
      <input type="search" className="input mb-3" placeholder="Search Policies…" aria-label="Search policies" value={search} onChange={e => setSearch(e.target.value)} />
      <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-h-60 overflow-y-auto text-sm">
        {!found.length && <li className="px-4 py-3 text-slate-500">{isLoading ? 'Loading…' : 'No policies found.'}</li>}
        {found.map(p => (
          <li key={p.id}>
            <button type="button" className="block w-full text-left px-4 py-3 hover:bg-slate-50" disabled={attach.isPending} onClick={() => attach.mutate(p.id)}>
              <span className="block font-medium text-slate-900">{p.name}</span>
              {p.description && <span className="block text-slate-500">{p.description}</span>}
            </button>
          </li>
        ))}
      </ul>
      {attach.isError && <p role="alert" className="text-sm text-red-600 mt-3">{attach.error.message}</p>}
    </Modal>
  );
}

export default function BlocklistsPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('blocklists.edit');
  const [adding, setAdding] = useState(false);
  const [target, setTarget] = useState(null);
  const refresh = { onSettled: () => qc.invalidateQueries({ queryKey: ['blocklists'] }) };

  const { data, isLoading, error } = useQuery({ queryKey: ['blocklists'], queryFn: () => api.get('/blocklists') });
  const lists  = data?.sources || [];
  const toggle = useMutation({ mutationFn: bl => api.put(`/blocklists/${bl.id}`, { is_active: !bl.is_active }), ...refresh });
  const remove = useMutation({ mutationFn: id => api.delete(`/blocklists/${id}`), ...refresh });
  const sync   = useMutation({ mutationFn: id => api.post(`/blocklists/${id}/sync`), ...refresh });
  const problem = error || toggle.error || remove.error || sync.error;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Blocklists" actions={mayEdit && <button type="button" className="btn-primary" onClick={() => setAdding(true)}>Add Blocklist</button>}>
        URL-based domain blocklists (e.g. Steven Black hosts, OISD).
      </PageHeader>

      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Name</th><th>Status</th><th>Domains</th><th>Format</th><th>Last Synced</th><th /></tr></thead>
          <tbody>
            {!lists.length && !error && <EmptyRow loading={isLoading} columns={6}>No blocklists yet. Add your first one to get started.</EmptyRow>}
            {lists.map(bl => {
              const syncing = sync.isPending && sync.variables === bl.id;
              return (
                <tr key={bl.id} className="relative">
                  <td className="md:max-w-md max-md:pr-12!">
                    <span className="font-semibold text-slate-900">{bl.name}</span>
                    {bl.description && <span className="block text-slate-500">{bl.description}</span>}
                    {bl.url && <span className="block truncate text-xs text-slate-500" title={bl.url}>{bl.url}</span>}
                    {bl.last_error && <span className="block text-sm text-red-700 break-words">Last try failed: {bl.last_error}</span>}
                  </td>
                  <td>{syncing ? <Status kind="wait">Syncing…</Status> : bl.is_active ? <Status kind="good">Active</Status> : <Status kind="off">Disabled</Status>}</td>
                  <td data-label="Domains">{bl.domain_count?.toLocaleString() ?? '—'}</td>
                  <td data-label="Format">{FORMAT_NAMES[bl.format] || bl.format}</td>
                  <td className="whitespace-nowrap" data-label="Last Synced">{bl.last_synced_at ? new Date(bl.last_synced_at).toLocaleString() : 'Never'}</td>
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    <RowMenu label={bl.name} items={[
                      mayEdit && bl.url && { label: 'Sync', disabled: sync.isPending, onClick: () => sync.mutate(bl.id) },
                      can('policies.edit') && { label: 'Assign', onClick: () => setTarget(bl) },
                      mayEdit && { label: bl.is_active ? 'Disable' : 'Enable', onClick: () => toggle.mutate(bl) },
                      can('blocklists.delete') && { label: 'Delete', danger: true, onClick: async () => {
                        if (await ask({ title: `Delete “${bl.name}”?`, text: 'Policies that use it no longer block its websites.' })) remove.mutate(bl.id);
                      } },
                    ]} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {adding && <AddBlocklist onClose={() => setAdding(false)} />}
      {target && <AssignBlocklist list={target} onClose={() => setTarget(null)} />}
    </div>
  );
}
