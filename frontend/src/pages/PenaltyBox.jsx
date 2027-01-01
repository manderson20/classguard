import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import Modal from '../components/Modal';
import EmailAlerts from '../components/admin/EmailAlerts';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';

function timeSince(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1)  return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function AllowSiteModal({ entry, onClose }) {
  const [domain, setDomain] = useState('');
  const [reason, setReason] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState(null);

  const submit = useMutation({
    mutationFn: () => api.post(`/penalty-box/${entry.student_id}/allow-request`, { domain: domain.trim(), reason: reason.trim() || undefined }),
    onSuccess: () => setSubmitted(true),
    onError: (err) => setError(err?.message || 'Request failed'),
  });

  if (submitted) {
    return (
      <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
        <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6 text-center">
          <div className="text-4xl mb-3">✅</div>
          <h2 className="text-lg font-semibold text-slate-900 mb-1">Request Sent</h2>
          <p className="text-sm text-slate-500 mb-5">
            If an administrator approves <strong>{domain}</strong>, it opens for this student until they are released.
          </p>
          <button onClick={onClose} className="btn btn-primary w-full">Done</button>
        </div>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md">
        <div className="px-6 pt-6 pb-4">
          <h2 className="text-lg font-semibold text-slate-900">Request Site Access</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            For <strong>{entry.student_name || entry.student_email}</strong>. An administrator decides.
          </p>
        </div>
        <div className="px-6 pb-6 space-y-4">
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Domain or URL</label>
            <input
              type="text"
              placeholder="e.g. khanacademy.org"
              value={domain}
              onChange={e => setDomain(e.target.value)}
              className="input w-full"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1">Reason <span className="text-slate-400 font-normal">(Optional)</span></label>
            <textarea
              rows={2}
              placeholder="Why does this student need access to this site?"
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="input w-full resize-none"
            />
          </div>
          {error && <p className="text-sm text-red-600">{error}</p>}
          <div className="flex gap-3 pt-1">
            <button onClick={onClose} className="btn btn-secondary flex-1">Cancel</button>
            <button
              onClick={() => submit.mutate()}
              disabled={!domain.trim() || submit.isPending}
              className="btn btn-primary flex-1"
            >
              {submit.isPending ? 'Sending…' : 'Send Request'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function DeclineModal({ request, onClose, onDone }) {
  const [message, setMessage] = useState('');
  const decline = useMutation({
    mutationFn: () => api.patch(`/penalty-box/requests/${request.id}`, { status: 'declined', message }),
    onSuccess: onDone,
  });
  return (
    <Modal title="Decline Request" onClose={onClose} footer={(
      <>
        <button className="btn-secondary" onClick={onClose}>Cancel</button>
        <button className="btn-danger" disabled={decline.isPending} onClick={() => decline.mutate()}>Decline</button>
      </>
    )}>
      <label className="label" htmlFor="decline-message">Message to {request.requested_by_name} <span className="text-slate-500 font-normal">(Optional)</span></label>
      <textarea id="decline-message" className="input" rows={2} maxLength={500} autoFocus value={message} onChange={e => setMessage(e.target.value)} />
      {decline.error && <p role="alert" className="text-sm text-rose-700 mt-3">{decline.error.message}</p>}
    </Modal>
  );
}

const STATUS = {
  pending:  ['Waiting', 'badge-yellow'],
  approved: ['Approved', 'badge-green'],
  declined: ['Declined', 'badge-slate'],
};

// For who may answer: every request that is waiting. For who asked: their own,
// and the answers of the last week.
function Requests({ mine, rows, onChange }) {
  const { can } = useAuth();
  const [declining, setDeclining] = useState(null);
  const approve = useMutation({ mutationFn: id => api.patch(`/penalty-box/requests/${id}`, { status: 'approved' }), onSettled: onChange });
  const cancel  = useMutation({ mutationFn: id => api.delete(`/penalty-box/requests/${id}`), onSettled: onChange });
  const error = approve.error || cancel.error;
  const busy = approve.isPending || cancel.isPending;
  if (!rows.length) return null;

  return (
    <section className="mb-8">
      <h2 className="text-lg font-semibold text-slate-900 mb-3">{mine ? 'Your Requests' : 'Waiting for an Answer'}</h2>
      {error && <p role="alert" className="text-sm text-rose-700 mb-3">{error.message}</p>}
      <div className="card divide-y divide-slate-100 overflow-hidden">
        {rows.map(r => (
          <div key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
            <div className="flex-1 min-w-0">
              <div className="font-medium text-sm text-slate-900">{r.student_name}</div>
              <div className="text-sm text-slate-700 break-words">{r.reason}</div>
              <div className="text-xs text-slate-500">
                {mine ? 'Requested' : `${r.requested_by_name || 'A teacher'} requested this`} {timeSince(r.requested_at)}{r.class_name && ` in ${r.class_name}`}
              </div>
              {mine && r.answer_message && <div className="text-sm text-slate-700 mt-1 break-words">Answer: {r.answer_message}</div>}
            </div>
            {mine && <span className={STATUS[r.status][1]}>{STATUS[r.status][0]}</span>}
            {mine && r.status === 'pending' && <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => cancel.mutate(r.id)}>Cancel Request</button>}
            {!mine && can('penalty_box_requests.edit') && (
              <>
                <button className="btn btn-sm btn-secondary" disabled={busy} onClick={() => setDeclining(r)}>Decline</button>
                <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => approve.mutate(r.id)}>Approve</button>
              </>
            )}
          </div>
        ))}
      </div>
      {declining && <DeclineModal request={declining} onClose={() => setDeclining(null)} onDone={() => { setDeclining(null); onChange(); }} />}
    </section>
  );
}

export default function PenaltyBox() {
  const qc = useQueryClient();
  const { can, user } = useAuth();
  const { socket } = useSocket();
  const [allowModal, setAllowModal] = useState(null); // entry object or null
  const answers = can('penalty_box_requests.view');
  const asks = can('penalty_box_ask.edit');

  const { data: entries = [], isLoading } = useQuery({
    queryKey: ['penalty-box'], queryFn: () => api.get('/penalty-box'), refetchInterval: 30_000, enabled: can('penalty_box.view'),
  });
  const { data: requests = [] } = useQuery({
    queryKey: ['penalty-requests', 'list'], queryFn: () => api.get('/penalty-box/requests'), refetchInterval: 30_000, enabled: answers || asks,
  });
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['penalty-box'] });
    qc.invalidateQueries({ queryKey: ['penalty-requests'] });
  };
  useEffect(() => {
    if (!socket) return undefined;
    const answered = () => {
      qc.invalidateQueries({ queryKey: ['penalty-box'] });
      qc.invalidateQueries({ queryKey: ['penalty-requests'] });
    };
    socket.on('penalty:answered', answered);
    return () => socket.off('penalty:answered', answered);
  }, [socket, qc]);

  const release = useMutation({ mutationFn: studentId => api.delete(`/penalty-box/${studentId}`), onSettled: refresh });

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Penalty Box</h1>
          <p className="text-slate-500 text-sm mt-0.5">Students here can’t open websites, except any allowed just for them.</p>
        </div>
        {answers && <EmailAlerts url="/penalty-box/requests/notices" permission="penalty_box_requests.edit">It names the teacher and the class, not the student.</EmailAlerts>}
      </div>

      {answers && <Requests rows={requests.filter(r => r.status === 'pending')} onChange={refresh} />}
      {asks && <Requests mine rows={requests.filter(r => r.requested_by === user?.id)} onChange={refresh} />}

      <h2 className="text-lg font-semibold text-slate-900 mb-3">In the Penalty Box</h2>
      {release.error && <p role="alert" className="text-sm text-rose-700 mb-3">{release.error.message}</p>}
      {isLoading ? (
        <div className="card p-4 animate-pulse space-y-3">
          {[...Array(3)].map((_, i) => <div key={i} className="h-12 bg-slate-100 rounded" />)}
        </div>
      ) : entries.length === 0 ? (
        <p className="card p-10 text-center text-slate-500">No students are in the Penalty Box.</p>
      ) : (
        <div className="card divide-y divide-slate-100 overflow-hidden">
          {entries.map(entry => (
            <div key={entry.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
              <div className="flex-1 min-w-0">
                <div className="font-medium text-sm text-slate-900">{entry.student_name || entry.student_email}</div>
                {entry.reason && <div className="text-sm text-slate-700 break-words">{entry.reason}</div>}
                <div className="text-xs text-slate-500">
                  {entry.requested_by_name && `Requested by ${entry.requested_by_name}. `}Put in {timeSince(entry.placed_at)}{entry.placed_by_name && ` by ${entry.placed_by_name}`}
                  {entry.expires_at && `. Ends ${new Date(entry.expires_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })}`}
                </div>
              </div>
              {(asks || can('penalty_box_place.edit')) && <button onClick={() => setAllowModal(entry)} className="btn btn-sm btn-secondary">Request Site Access</button>}
              {can('penalty_box_release.edit') && (
                <button onClick={() => release.mutate(entry.student_id)} disabled={release.isPending} className="btn btn-sm btn-secondary">Release</button>
              )}
            </div>
          ))}
        </div>
      )}

      {allowModal && <AllowSiteModal entry={allowModal} onClose={() => setAllowModal(null)} />}
    </div>
  );
}
