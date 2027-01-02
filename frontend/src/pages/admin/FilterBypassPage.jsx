import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import InstructionsLink from '../../components/InstructionsLink';
import Modal from '../../components/Modal';
import TimeZone from '../../components/TimeZone';
import Choice from '../../components/page/Choice';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';

const STATUS = { pending: ['wait', 'Pending'], open: ['bad', 'Open'], resolved: ['good', 'Resolved'] };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayList = days => days.split(',').filter(Boolean).map(Number);

function HoursWindow({ saved, onClose }) {
  const qc = useQueryClient();
  const [start, setStart] = useState(saved.start);
  const [end, setEnd]     = useState(saved.end);
  const [days, setDays]   = useState(dayList(saved.days));
  const save = useMutation({
    mutationFn: () => api.put('/settings/filter-bypass-hours', { start, end, days: days.join(',') }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['filter-bypass-hours'] }); onClose(); },
  });
  const toggle = d => setDays(ds => (ds.includes(d) ? ds.filter(x => x !== d) : [...ds, d].sort()));

  return (
    <Modal title="Active Hours" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>Save</button>
      </>
    )}>
      <div className="space-y-4">
        <p className="text-sm text-slate-600">ClassGuard only checks during these hours.</p>
        <div className="flex items-center gap-2 text-sm text-slate-600">
          <input type="time" className="input min-w-0 sm:w-36!" aria-label="From" value={start} onChange={e => setStart(e.target.value)} />
          to
          <input type="time" className="input min-w-0 sm:w-36!" aria-label="To" value={end} onChange={e => setEnd(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2">
          {DAYS.map((name, d) => (
            <label key={d} className="flex items-center gap-1.5 text-sm text-slate-700 pointer-coarse:py-1.5">
              <input type="checkbox" checked={days.includes(d)} onChange={() => toggle(d)} />{name}
            </label>
          ))}
        </div>
        <TimeZone className="" />
        {save.isError && <p role="alert" className="text-sm text-red-600">{save.error.message}</p>}
      </div>
    </Modal>
  );
}

export default function FilterBypassPage() {
  const qc = useQueryClient();
  const { can, canHere } = useAuth();
  const mayEdit = can('safety_alerts.edit'); // the hours, and checking everyone
  const [status, setStatus] = useState('');
  const [editing, setEditing] = useState(false);
  const refresh = { onSuccess: () => qc.invalidateQueries({ queryKey: ['filter-bypass'] }) };

  const { data: hours } = useQuery({ queryKey: ['filter-bypass-hours'], queryFn: () => api.get('/settings/filter-bypass-hours'), enabled: can('safety_alerts.view') });
  const { data: alerts = [], isLoading, error } = useQuery({
    queryKey: ['filter-bypass', status],
    queryFn: () => api.get(`/filter-bypass${status ? `?status=${status}` : ''}`),
  });
  const resolve = useMutation({ mutationFn: id => api.post(`/filter-bypass/${id}/resolve`, {}), ...refresh });
  const runNow  = useMutation({ mutationFn: () => api.post('/filter-bypass/run', {}), ...refresh });
  const problem = error || resolve.error || runNow.error;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Filter Bypass Alerts" actions={mayEdit && (
        <button type="button" className="btn-primary" disabled={runNow.isPending} onClick={() => runNow.mutate()}>{runNow.isPending ? 'Checking…' : 'Check Now'}</button>
      )}>
        Chromebooks that are on the school Wi-Fi but send no web traffic through the filter. <strong>Pending</strong> means
        that a second check, about 15 minutes later, hasn&apos;t run yet. <InstructionsLink to="filter-bypass" />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mb-4">
        <Choice label="Status" options={[['', 'All'], ['pending', 'Pending'], ['open', 'Open'], ['resolved', 'Resolved']]} value={status} onChange={setStatus} />
        {hours && (
          <p className="text-sm text-slate-600">
            Active Hours: {hours.start}–{hours.end}, {dayList(hours.days).map(d => DAYS[d]).join(', ')}{' '}
            {mayEdit && <button type="button" className="font-medium text-primary-700 hover:underline pointer-coarse:min-h-11 px-1" onClick={() => setEditing(true)}>Edit</button>}
          </p>
        )}
      </div>

      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Student</th><th>Status</th><th>Last IP / AP</th><th>First Detected</th><th>Last Checked</th><th /></tr></thead>
          <tbody>
            {!alerts.length && !error && <EmptyRow loading={isLoading} columns={6}>No alerts.</EmptyRow>}
            {alerts.map(a => {
              const [kind, text] = STATUS[a.status] || ['off', a.status];
              const student = a.student_name || a.student_email || '—';
              return (
                <tr key={a.id} className="relative">
                  <td className="font-semibold text-slate-900 max-md:pr-12!">{student}</td>
                  <td><Status kind={kind}>{text}</Status></td>
                  <td>
                    <span className="font-mono">{a.last_ip}</span>
                    {a.detail?.apName && <span className="block text-xs text-slate-500">{a.detail.apName}{a.detail.ssid && ` (${a.detail.ssid})`}</span>}
                  </td>
                  <td className="whitespace-nowrap" data-label="First Detected">{new Date(a.first_detected_at).toLocaleString()}</td>
                  <td className="whitespace-nowrap" data-label="Last Checked">{new Date(a.last_checked_at).toLocaleString()}</td>
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    {canHere('safety_alerts.edit') && a.status !== 'resolved' && <RowMenu label={student} items={[{ label: 'Resolve', onClick: () => resolve.mutate(a.id) }]} />}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {editing && <HoursWindow saved={hours} onClose={() => setEditing(false)} />}
    </div>
  );
}
