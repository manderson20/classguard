// What the DHCP and DHCPv6 pages share.
import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../../lib/api';
import { ask } from '../../../lib/ask';
import Modal from '../../../components/Modal';
import { SectionHeader } from '../../../components/page/PageHeader';
import RowMenu from '../../../components/page/RowMenu';
import Status from '../../../components/page/Status';

export function TimeLeft({ until }) {
  if (!until) return '—';
  const ms = new Date(until * 1000) - Date.now();
  if (ms <= 0) return 'expired';
  const m = Math.floor(ms / 60_000);
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
}

// 86400 as "24 hours"
export function Duration({ seconds }) {
  const [size, unit] = [[3600, 'hour'], [60, 'minute']].find(([n]) => seconds >= n && seconds % n === 0) || [1, 'second'];
  const n = seconds / size;
  return `${n} ${unit}${n === 1 ? '' : 's'}`;
}

const share = stats => (stats?.total ? Math.min(1, (stats.used ?? 0) / stats.total) : 0);

export function InUse({ stats }) {
  if (stats?.total == null) return '—';
  return (
    <span className="flex items-center gap-2.5 whitespace-nowrap">
      <span className="w-20 h-1.5 rounded-full bg-slate-200 overflow-hidden">
        <span className={`block h-full ${share(stats) >= 0.9 ? 'bg-amber-500' : 'bg-primary-600'}`} style={{ width: `${share(stats) * 100}%` }} />
      </span>
      {stats.used ?? 0} of {stats.total}
    </span>
  );
}

export function SubnetStatus({ off, stats }) {
  if (off) return <Status kind="off">Off</Status>;
  return share(stats) >= 0.9 ? <Status kind="warn">Almost full</Status> : <Status kind="good">On</Status>;
}

// Asks before a subnet is deleted.
export const askDelete = s => ask({
  title: 'Delete subnet?',
  text: `This will remove ${s.subnet} from ClassGuard and Kea.${s.reservation_count > 0 ? `\n${s.reservation_count} reservation(s) will also be deleted.` : ''}`,
});

// ---------------------------------------------------------------------------
// Options tab
// ---------------------------------------------------------------------------
const EMPTY_OPT = { option_name: '', option_label: '', option_data: '', option_code: '' };

function OptionsSection({ common, title, note, fetchFn, queryKey, createFn, updateFn, deleteFn }) {
  const qc = useQueryClient();
  const [modal, setModal] = useState(null); // null | 'add' | { ...row }
  const [form, setForm]   = useState(EMPTY_OPT);
  const [quick, setQuick] = useState(null); // filled when quick-add chip clicked

  const { data: options = [] } = useQuery({ queryKey, queryFn: fetchFn });
  const inv = () => qc.invalidateQueries({ queryKey });

  const save = useMutation({
    mutationFn: () => {
      const payload = { ...form, option_code: form.option_code ? parseInt(form.option_code, 10) : null };
      return modal === 'add' ? createFn(payload) : updateFn(modal.id, payload);
    },
    onSuccess: () => { inv(); setModal(null); setQuick(null); },
  });

  const del = useMutation({
    mutationFn: id => deleteFn(id),
    onSuccess: inv,
  });

  const toggle = useMutation({
    mutationFn: opt => updateFn(opt.id, { ...opt, is_active: !opt.is_active }),
    onSuccess: inv,
  });

  function openQuick(preset) {
    setForm({ option_name: preset.option_name, option_label: preset.label, option_data: '', option_code: String(preset.option_code) });
    setQuick(preset);
    setModal('add');
  }

  function openEdit(opt) {
    setForm({ option_name: opt.option_name, option_label: opt.option_label || '', option_data: opt.option_data, option_code: opt.option_code ? String(opt.option_code) : '' });
    setModal(opt);
  }

  return (
    <div>
      <SectionHeader title={title} actions={
        <button className="btn-primary" onClick={() => { setForm(EMPTY_OPT); setQuick(null); setModal('add'); }}>Add Option</button>
      }>{note}</SectionHeader>

      {/* Quick-add chips */}
      <div className="flex flex-wrap gap-1.5 mb-3">
        {common.map(p => (
          <button key={p.option_name} onClick={() => openQuick(p)}
            className="text-xs px-2.5 py-1 pointer-coarse:px-4 pointer-coarse:py-3 rounded-full border border-slate-300 bg-white text-slate-700 hover:border-primary-400 hover:text-primary-700">
            + {p.label}
          </button>
        ))}
      </div>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {['Code','Option Name','Label','Value','Active',''].map(h => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {options.map(o => (
              <tr key={o.id}>
                <td className="font-mono text-xs text-slate-500">{o.option_code ?? '—'}</td>
                <td data-label="Option Name" className="font-mono text-xs text-slate-700">{o.option_name}</td>
                <td data-label="Label">{o.option_label || '—'}</td>
                <td data-label="Value" className="font-mono text-xs text-slate-800 max-w-xs truncate" title={o.option_data}>{o.option_data}</td>
                <td data-label="Active">
                  {o.is_active ? <Status kind="good">Active</Status> : <Status kind="off">Disabled</Status>}
                </td>
                <td className="text-right">
                  <RowMenu label={o.option_name} items={[
                    { label: 'Edit', onClick: () => openEdit(o) },
                    { label: o.is_active ? 'Disable' : 'Enable', onClick: () => toggle.mutate(o) },
                    { label: 'Delete', danger: true, onClick: async () => { if (await ask({ title: `Delete option "${o.option_name}"?` })) del.mutate(o.id); } },
                  ]}/>
                </td>
              </tr>
            ))}
            {!options.length && (
              <tr><td colSpan={6} className="text-center text-slate-500">
                No options yet. Pick a common one above, or click Add Option.
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <Modal title={modal === 'add' ? (quick ? `Add: ${quick.label}` : 'Add Option') : `Edit: ${modal.option_name}`} onClose={() => { setModal(null); setQuick(null); }}>
          <div className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Option Name (Kea Canonical)
              <input className="input" value={form.option_name} placeholder={common[0].option_name}
                onChange={e => setForm(f => ({ ...f, option_name: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Label (human-readable, optional)
              <input className="input" value={form.option_label} placeholder="DNS Servers"
                onChange={e => setForm(f => ({ ...f, option_label: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Value {quick && <span className="font-normal text-slate-400">e.g. {quick.placeholder}</span>}
              <input className="input" value={form.option_data} placeholder={quick?.placeholder ?? ''}
                onChange={e => setForm(f => ({ ...f, option_data: e.target.value }))} />
            </label>
            <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
              Option Code (Optional)
              <input className="input" type="number" value={form.option_code}
                onChange={e => setForm(f => ({ ...f, option_code: e.target.value }))} />
            </label>
          </div>
          {save.isError && <p className="text-red-500 text-xs mt-2">{save.error?.message}</p>}
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={() => { setModal(null); setQuick(null); }} className="btn-secondary text-sm">Cancel</button>
            <button onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary text-sm">
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

// The Options tab. path is the API it talks to, /dhcp or /dhcpv6.
export function OptionsTab({ subnets, path, common }) {
  const [scopeId, setScopeId] = useState('');

  return (
    <div className="space-y-8">
      {/* Global options */}
      <OptionsSection common={common}
        title="Global Options"
        note="Applied to all scopes. Per-scope options below override these for the same option name."
        queryKey={[path, 'options']}
        fetchFn={() => api.get(`${path}/options`)}
        createFn={payload => api.post(`${path}/options`, { ...payload, scope: 'global' })}
        updateFn={(id, payload) => api.put(`${path}/options/${id}`, payload)}
        deleteFn={id => api.delete(`${path}/options/${id}`)}
      />

      {/* Per-scope options */}
      <div className="border-t border-slate-200 pt-6">
        <div className="mb-4">
          <select aria-label="Scope"
            value={scopeId}
            onChange={e => setScopeId(e.target.value)}
            className="input !w-auto max-w-full bg-white">
            <option value="">Select a Scope…</option>
            {subnets.map(s => (
              <option key={s.id} value={s.id}>{s.label ? `${s.label} (${s.subnet})` : s.subnet}</option>
            ))}
          </select>
        </div>

        {scopeId ? (
          <OptionsSection common={common}
            key={scopeId}
            title="Options for This Scope"
            note="These override global options with the same name for this scope only."
            queryKey={[path, 'options', scopeId]}
            fetchFn={() => api.get(`${path}/subnets/${scopeId}/options`)}
            createFn={payload => api.post(`${path}/subnets/${scopeId}/options`, { ...payload, scope: 'subnet' })}
            updateFn={(id, payload) => api.put(`${path}/subnets/${scopeId}/options/${id}`, payload)}
            deleteFn={id => api.delete(`${path}/subnets/${scopeId}/options/${id}`)}
          />
        ) : <p className="text-sm text-slate-500">Select a scope to give it options of its own.</p>}
      </div>
    </div>
  );
}
