import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { ask, tell } from '../../lib/ask';
import Modal from '../../components/Modal';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';

const INPUT = 'input';

const RECORD_TYPES = ['A','AAAA','CNAME','MX','TXT','PTR','NS','SRV'];

function Field({ label, children, hint }) {
  return (
    <div>
      <label className="block text-xs font-semibold text-slate-600 mb-1">{label}</label>
      {children}
      {hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Zone form modal
// ---------------------------------------------------------------------------
function ZoneModal({ zone, onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name:        zone?.name        || '',
    type:        zone?.type        || 'forward',
    description: zone?.description || '',
    is_active:   zone?.is_active   ?? true,
  });

  const save = useMutation({
    mutationFn: () => zone
      ? api.put(`/dns/zones/${zone.id}`, form)
      : api.post('/dns/zones', form),
    onSuccess: () => { qc.invalidateQueries(['dns-zones']); onClose(); },
  });

  return (
    <Modal title={zone ? 'Edit Zone' : 'Add Zone'} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Zone Name" hint="e.g. school.local or 1.168.192.in-addr.arpa">
          <input className={INPUT} value={form.name} disabled={!!zone}
            onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
            placeholder="school.local" />
        </Field>
        <Field label="Type">
          <select className={INPUT} value={form.type}
            onChange={e => setForm(f => ({ ...f, type: e.target.value }))}>
            <option value="forward">Forward (Hostname → IP)</option>
            <option value="reverse">Reverse (IP → Hostname / PTR)</option>
          </select>
        </Field>
        <Field label="Description">
          <input className={INPUT} value={form.description}
            onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
            placeholder="Optional description" />
        </Field>
        {zone && (
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={form.is_active}
              onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} />
            Active
          </label>
        )}
        {save.error && <p className="text-red-600 text-sm">{save.error.message}</p>}
        <div className="flex justify-end gap-2 pt-2">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary" onClick={() => save.mutate()} disabled={!form.name || save.isPending}>
            {save.isPending ? 'Saving…' : zone ? 'Save Changes' : 'Create Zone'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Record form modal — adapts fields per record type
// ---------------------------------------------------------------------------
const RECORD_DEFAULTS = {
  name: '', type: 'A', value: '', ttl: 300,
  priority: '', weight: '', port: '', is_active: true,
};

function RecordModal({ record, zone, onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(record
    ? { name: record.name, type: record.type, value: record.value, ttl: record.ttl,
        priority: record.priority ?? '', weight: record.weight ?? '', port: record.port ?? '',
        is_active: record.is_active }
    : { ...RECORD_DEFAULTS }
  );
  const f = v => setForm(p => ({ ...p, ...v }));

  const fqdn = useMemo(() => {
    if (!form.name || form.name === '@') return zone.name;
    if (form.name.endsWith('.')) return form.name.slice(0, -1);
    return `${form.name}.${zone.name}`;
  }, [form.name, zone.name]);

  const save = useMutation({
    mutationFn: () => record
      ? api.put(`/dns/records/${record.id}`, form)
      : api.post(`/dns/zones/${zone.id}/records`, form),
    onSuccess: () => { qc.invalidateQueries(['dns-records', zone.id]); onClose(); },
  });

  const needsPriority = ['MX','SRV'].includes(form.type);
  const needsSrv      = form.type === 'SRV';

  const valuePlaceholder = {
    A:     '192.168.1.10',
    AAAA:  '2001:db8::1',
    CNAME: 'other.school.local',
    MX:    'mail.school.local',
    TXT:   'v=spf1 ip4:192.168.1.0/24 ~all',
    PTR:   'server.school.local',
    NS:    'ns1.school.local',
    SRV:   'server.school.local',
  }[form.type] || '';

  const valueLabel = {
    CNAME: 'Target Hostname', MX: 'Mail Server', PTR: 'Target FQDN',
    NS: 'Nameserver', SRV: 'Target Host',
  }[form.type] || 'Value';

  return (
    <Modal title={record ? 'Edit Record' : 'Add Record'} onClose={onClose}>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name" hint={`@ = zone apex`}>
            <input className={INPUT} value={form.name}
              onChange={e => f({ name: e.target.value })}
              placeholder="@ or hostname" />
          </Field>
          <Field label="Type">
            <select className={INPUT} value={form.type}
              onChange={e => f({ type: e.target.value })}>
              {RECORD_TYPES.map(t => <option key={t}>{t}</option>)}
            </select>
          </Field>
        </div>

        <Field label={valueLabel} hint={`FQDN: ${fqdn}`}>
          {form.type === 'TXT' ? (
            <textarea className={INPUT + ' font-mono text-xs'} rows={3} value={form.value}
              onChange={e => f({ value: e.target.value })} placeholder={valuePlaceholder} />
          ) : (
            <input className={INPUT + ' font-mono'} value={form.value}
              onChange={e => f({ value: e.target.value })} placeholder={valuePlaceholder} />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="TTL (Seconds)">
            <input className={INPUT} type="number" min={0} value={form.ttl}
              onChange={e => f({ ttl: parseInt(e.target.value) || 300 })} />
          </Field>
          {needsPriority && (
            <Field label="Priority">
              <input className={INPUT} type="number" min={0} value={form.priority}
                onChange={e => f({ priority: e.target.value ? parseInt(e.target.value) : '' })}
                placeholder={form.type === 'MX' ? '10' : '0'} />
            </Field>
          )}
        </div>

        {needsSrv && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Weight">
              <input className={INPUT} type="number" min={0} value={form.weight}
                onChange={e => f({ weight: e.target.value ? parseInt(e.target.value) : '' })}
                placeholder="0" />
            </Field>
            <Field label="Port">
              <input className={INPUT} type="number" min={0} max={65535} value={form.port}
                onChange={e => f({ port: e.target.value ? parseInt(e.target.value) : '' })}
                placeholder="443" />
            </Field>
          </div>
        )}

        {record && (
          <label className="flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
            <input type="checkbox" checked={form.is_active}
              onChange={e => f({ is_active: e.target.checked })} />
            Active
          </label>
        )}

        {save.error && <p className="text-red-600 text-sm">{save.error.message}</p>}
        <div className="flex justify-end gap-2 pt-1">
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
          <button className="btn-primary"
            onClick={() => save.mutate()}
            disabled={!form.name || !form.value || save.isPending}>
            {save.isPending ? 'Saving…' : record ? 'Save Changes' : 'Add Record'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// The records of one zone
// ---------------------------------------------------------------------------
function RecordsPanel({ zone, onEdit, onDelete }) {
  const qc = useQueryClient();
  const [editRecord, setEditRecord] = useState(null);
  const [showAdd,    setShowAdd]    = useState(false);
  const [typeFilter, setTypeFilter] = useState('');
  const [search,     setSearch]     = useState('');
  const [selected,   setSelected]   = useState(() => new Set());
  const [showBulkDelete, setShowBulkDelete] = useState(false);

  const { data: records = [], isLoading } = useQuery({
    queryKey: ['dns-records', zone.id],
    queryFn:  () => api.get(`/dns/zones/${zone.id}/records`),
  });

  const deleteRec = useMutation({
    mutationFn: id => api.delete(`/dns/records/${id}`),
    onSuccess:  () => qc.invalidateQueries(['dns-records', zone.id]),
  });

  const bulkDelete = useMutation({
    mutationFn: ids => api.post('/dns/records/bulk-delete', { ids }),
    onSuccess:  () => {
      setSelected(new Set());
      setShowBulkDelete(false);
      qc.invalidateQueries(['dns-records', zone.id]);
    },
  });

  const filtered = records.filter(r => {
    if (typeFilter && r.type !== typeFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      if (!r.name.toLowerCase().includes(q) && !r.value.toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const allFilteredSelected = filtered.length > 0 && filtered.every(r => selected.has(r.id));
  const toggleAll = () => {
    setSelected(prev => {
      if (allFilteredSelected) return new Set();
      return new Set(filtered.map(r => r.id));
    });
  };
  const toggleOne = id => {
    setSelected(prev => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  };

  const handleExport = async () => {
    const token = localStorage.getItem('cg_token');
    const resp  = await fetch(`/api/v1/dns/zones/${zone.id}/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await resp.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a'); a.href = url;
    a.download = `${zone.name}.zone`; a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <SectionHeader
        title={<span className="font-mono break-all">{zone.name}</span>}
        actions={
          <>
            <RowMenu text="Zone" label={zone.name} items={[
              { label: 'Edit Zone Settings', onClick: onEdit },
              { label: 'Export .zone', onClick: handleExport },
              { label: 'Delete Zone', danger: true, onClick: onDelete },
            ]} />
            <button onClick={() => setShowAdd(true)} className="btn-primary">Add Record</button>
          </>
        }
      >
        {zone.type === 'reverse' ? 'Reverse' : 'Forward'} zone, {records.length} record{records.length !== 1 ? 's' : ''}
        {!zone.is_active && ', turned off'}{zone.description && `. ${zone.description}`}
      </SectionHeader>

      <div className="flex flex-wrap items-center gap-3 mb-3">
        <input type="search" className="input bg-white flex-1 min-w-48" placeholder="Search name or value…" aria-label="Search name or value"
          value={search} onChange={e => setSearch(e.target.value)} />
        <select className="input bg-white w-auto" aria-label="Type" value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="">All Types</option>
          {RECORD_TYPES.map(t => <option key={t}>{t}</option>)}
        </select>
        {selected.size > 0 && (
          <button onClick={() => setShowBulkDelete(true)} className="btn-danger">Delete {selected.size} Selected</button>
        )}
      </div>

      {filtered.length > 0 && (
        <label className="md:hidden flex items-center gap-2 mb-2 pointer-coarse:min-h-11 text-sm text-slate-700">
          <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll} />Select All ({filtered.length})
        </label>
      )}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th className="w-8">
                <input type="checkbox" checked={allFilteredSelected} onChange={toggleAll} aria-label="Select all"
                  className="w-4 h-4 rounded cursor-pointer align-middle" />
              </th>
              {['Name','Type','Value','TTL','Priority','Status',''].map(h => <th key={h}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {filtered.map(r => (
              <tr key={r.id} className={selected.has(r.id) ? 'bg-primary-50' : ''}>
                <td>
                  <input type="checkbox" checked={selected.has(r.id)} onChange={() => toggleOne(r.id)} aria-label={`Select ${r.name}`}
                    className="w-4 h-4 rounded cursor-pointer align-middle" />
                </td>
                <td className="font-mono text-slate-800 max-w-[180px] truncate" title={r.name}>{r.name}</td>
                <td data-label="Type" className="font-mono">{r.type}</td>
                <td data-label="Value" className="font-mono text-xs max-w-[220px] truncate" title={r.value}>{r.value}</td>
                <td data-label="TTL" className="tabular-nums">{r.ttl}</td>
                <td data-label="Priority" className="tabular-nums">{r.priority ?? '—'}</td>
                <td data-label="Status">{r.is_active ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}</td>
                <td className="text-right">
                  <RowMenu label={`${r.type} record ${r.name}`} items={[
                    { label: 'Edit', onClick: () => setEditRecord(r) },
                    { label: 'Delete', danger: true, onClick: async () => {
                      if (await ask({ title: `Delete ${r.type} record "${r.name}"?` })) deleteRec.mutate(r.id);
                    } },
                  ]} />
                </td>
              </tr>
            ))}
            {filtered.length === 0 && (
              <tr><td colSpan={8} className="text-center text-slate-500">
                {isLoading ? 'Loading…' : records.length === 0 ? 'No records yet. Add one to get started.' : 'No records match your filter.'}
              </td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showAdd    && <RecordModal zone={zone} onClose={() => setShowAdd(false)} />}
      {editRecord && <RecordModal record={editRecord} zone={zone} onClose={() => setEditRecord(null)} />}
      {showBulkDelete && (
        <BulkDeleteModal
          count={selected.size}
          busy={bulkDelete.isPending}
          error={bulkDelete.error?.message}
          onCancel={() => setShowBulkDelete(false)}
          onConfirm={() => bulkDelete.mutate([...selected])}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Bulk delete confirmation — typing "DELETE" is required before the button
// activates, so a mass-delete can't happen from a single accidental click.
// ---------------------------------------------------------------------------
function BulkDeleteModal({ count, busy, error, onCancel, onConfirm }) {
  const [confirmText, setConfirmText] = useState('');
  const ready = confirmText === 'DELETE';

  return (
    <Modal
      title={`Delete ${count} record${count !== 1 ? 's' : ''}?`}
      onClose={onCancel}
      footer={
        <>
          <button onClick={onCancel} className="btn-secondary">Cancel</button>
          <button onClick={onConfirm} disabled={!ready || busy} className="btn-danger">
            {busy ? 'Deleting…' : `Delete ${count} Record${count !== 1 ? 's' : ''}`}
          </button>
        </>
      }
    >
      <p className="text-sm text-slate-600 mb-4">
        This permanently deletes the selected record{count !== 1 ? 's' : ''} and cannot be undone.
        Type <strong className="font-mono text-slate-700">DELETE</strong> below to confirm.
      </p>
      <input autoFocus className="input font-mono" placeholder="DELETE" value={confirmText} onChange={e => setConfirmText(e.target.value)} />
      {error && <p className="text-red-700 text-sm mt-3">{error}</p>}
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function DnsRecordsPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [selectedId,  setSelectedId]  = useState(null);
  const [showAddZone, setShowAddZone] = useState(false);
  const [editZone,    setEditZone]    = useState(null);

  const { data: zones = [], isLoading } = useQuery({
    queryKey: ['dns-zones'],
    queryFn:  () => api.get('/dns/zones'),
  });
  const zone = zones.find(z => z.id === selectedId) || zones[0];

  const deleteZone = useMutation({
    mutationFn: id => api.delete(`/dns/zones/${id}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['dns-zones'] }),
  });

  const rebuildCache = useMutation({
    mutationFn: () => api.post('/dns/rebuild-local-cache'),
    onSuccess:  r => tell('DNS cache rebuilt', `${r.keys} entries cached`),
  });

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader
        title="DNS Records"
        actions={
          <>
            <button onClick={() => rebuildCache.mutate()} disabled={rebuildCache.isPending} className="btn-secondary">
              {rebuildCache.isPending ? 'Rebuilding…' : 'Rebuild DNS Cache'}
            </button>
            {can('dns_records.edit') && (
              <button onClick={() => navigate('/admin/windows-import')} className="btn-secondary">Import from Windows</button>
            )}
            <button onClick={() => setShowAddZone(true)} className={isLoading || zones.length ? 'btn-secondary' : 'btn-primary'}>Add Zone</button>
          </>
        }
      >
        Names on your own network that ClassGuard answers itself.
      </PageHeader>

      {!zone ? (
        <div className="card p-10 text-center text-sm text-slate-500">
          {isLoading ? 'Loading…' : 'No zones yet. Add one to start managing DNS records.'}
        </div>
      ) : (
        <div className="flex flex-col md:flex-row gap-5 md:gap-8">
          <select aria-label="Zone" className="input bg-white md:hidden" value={zone.id} onChange={e => setSelectedId(e.target.value)}>
            {zones.map(z => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
          <nav aria-label="Zones" className="hidden md:block w-56 flex-shrink-0">
            <div className="text-xs font-semibold text-slate-500 px-3 mb-1">Zones</div>
            {zones.map(z => (
              <button key={z.id} type="button" aria-current={z.id === zone.id || undefined} onClick={() => setSelectedId(z.id)}
                className={`w-full text-left px-3 py-2 rounded-lg transition-colors ${z.id === zone.id ? 'bg-primary-100 text-primary-800' : 'text-slate-700 hover:bg-slate-200/60'}`}>
                <span className="block font-mono text-sm font-medium truncate" title={z.name}>{z.name}</span>
                <span className="block text-xs text-slate-500">
                  {z.type === 'reverse' ? 'Reverse' : 'Forward'}, {z.record_count ?? 0} records{!z.is_active && ', off'}
                </span>
              </button>
            ))}
          </nav>
          <div className="flex-1 min-w-0">
            <RecordsPanel
              key={zone.id}
              zone={zone}
              onEdit={() => setEditZone(zone)}
              onDelete={async () => { if (await ask({ title: `Delete zone "${zone.name}" and all its records?` })) deleteZone.mutate(zone.id); }}
            />
          </div>
        </div>
      )}

      {showAddZone && <ZoneModal onClose={() => setShowAddZone(false)} />}
      {editZone    && <ZoneModal zone={editZone} onClose={() => setEditZone(null)} />}
    </div>
  );
}
