import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import Modal from '../Modal';
import Choice from '../page/Choice';
import EmptyRow from '../page/EmptyRow';
import Status from '../page/Status';
import EmailAlerts, { EmailProblem } from './EmailAlerts';

// Unblock Requests > Staff. Apart from the students' requests, for people with the
// permission to see which staff member asked for which site.
const when = time => new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const NOTICES = '/staff-requests/notices';
const DURATIONS = [['1h', '1 Hour'], ['4h', '4 Hours'], ['today', 'The Rest of Today'], ['7d', '7 Days']];

function AnswerModal({ request, status, onClose, onDone }) {
  const open = status === 'approved';
  const [duration, setDuration] = useState('4h');
  const [message, setMessage]   = useState('');
  const save = useMutation({
    mutationFn: () => api.patch(`/staff-requests/${request.id}`, { status, message, ...(open && { duration }) }),
    onSuccess:  () => { onDone(); onClose(); },
  });
  return (
    <Modal title={open ? 'Open This Site' : 'Deny This Request'} onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="button" className={open ? 'btn-primary' : 'btn-danger'} disabled={save.isPending} onClick={() => save.mutate()}>{open ? 'Open Site' : 'Deny Request'}</button>
    </>}>
      <p className="text-sm text-slate-600">
        <span className="font-semibold text-slate-900 break-all">{request.host}</span> {open ? `opens only for ${request.name}, whatever its category.` : `stays blocked for ${request.name}.`}
      </p>
      {open && <>
        <label className="label mt-4" htmlFor="staff-duration">For How Long</label>
        <select id="staff-duration" className="input" value={duration} onChange={e => setDuration(e.target.value)}>
          {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </>}
      <label className="label mt-4" htmlFor="staff-message">Message (Optional)</label>
      <textarea id="staff-message" className="input resize-none" rows={2} maxLength={500} placeholder="They see this with your answer" value={message} onChange={e => setMessage(e.target.value)} />
      {save.error && <p role="alert" className="text-sm text-red-700 mt-3">{save.error.message}</p>}
    </Modal>
  );
}

const EMPTY = { pending: 'No requests are waiting.', open: 'No sites are open for a staff member.', answered: 'No requests were answered yet.' };
function State({ r }) {
  if (r.status === 'pending') return <Status kind="wait">Waiting</Status>;
  if (r.status === 'denied') return <Status kind="bad">Denied</Status>;
  return r.is_open ? <Status kind="good">Open</Status> : <Status kind="off">Ended</Status>;
}

export default function StaffRequests({ mayEdit }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState('pending');
  const [page, setPage]     = useState(1);
  const [answering, setAnswering] = useState(null);
  const { data, isLoading, error } = useQuery({
    queryKey: ['staff-requests', 'list', status, page], queryFn: () => api.get(`/staff-requests?status=${status}&page=${page}`), refetchInterval: 30_000,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['staff-requests', 'list'] });
    qc.invalidateQueries({ queryKey: ['staff-requests', 'waiting-count'] });
  };
  const close = useMutation({ mutationFn: id => api.delete(`/staff-requests/${id}/open`), onSettled: refresh });
  const rows = data?.requests || [];
  const more = data && data.total > page * data.page_size;
  return (
    <>
      <EmailProblem url={NOTICES} />
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <Choice label="Requests" options={[['pending', 'Waiting'], ['open', 'Open Now'], ['answered', 'Answered']]} value={status} onChange={(v) => { setStatus(v); setPage(1); }} />
        <EmailAlerts url={NOTICES} permission="staff_unblock.edit">The email doesn’t say who asked or for which site.</EmailAlerts>
      </div>
      {(error || close.error) && <p role="alert" className="text-sm text-red-700 mb-3">{(error || close.error).message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Site</th><th>Who Asked</th><th>Reason</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!rows.length && !error && <EmptyRow loading={isLoading} columns={5}>{EMPTY[status]}</EmptyRow>}
            {rows.map(r => (
              <tr key={r.id}>
                <td className="font-semibold text-slate-900 break-all">{r.host}</td>
                <td data-label="Who Asked">{r.name}<span className="block text-xs text-slate-500">{when(r.requested_at)}</span></td>
                <td data-label="Reason" className="break-words">{r.reason || 'None given'}</td>
                <td data-label="Status">
                  <State r={r} />
                  {r.status !== 'pending' && <span className="block text-xs text-slate-500">{r.is_open ? `Until ${when(r.open_until)}` : when(r.reviewed_at)}, by {r.reviewed_by_name || 'a removed account'}</span>}
                </td>
                <td className="text-right">
                  {mayEdit && r.status === 'pending' && (
                    <span className="inline-flex gap-2">
                      <button type="button" className="btn-secondary" onClick={() => setAnswering({ request: r, status: 'denied' })}>Deny</button>
                      <button type="button" className="btn-primary" onClick={() => setAnswering({ request: r, status: 'approved' })}>Open…</button>
                    </span>
                  )}
                  {mayEdit && r.is_open && <button type="button" className="btn-secondary" disabled={close.isPending} onClick={() => close.mutate(r.id)}>Close Now</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {(page > 1 || more) && (
        <div className="flex justify-end gap-2 mt-3">
          <button type="button" className="btn-secondary" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          <button type="button" className="btn-secondary" disabled={!more} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
      {data?.blocked_30_days > 0 && <p className="text-sm text-slate-500 mt-4">{data.blocked_30_days.toLocaleString()} {data.blocked_30_days === 1 ? 'page' : 'pages'} blocked for staff in the last 30 days. Only the number is saved.</p>}
      {answering && <AnswerModal {...answering} onClose={() => setAnswering(null)} onDone={refresh} />}
    </>
  );
}
