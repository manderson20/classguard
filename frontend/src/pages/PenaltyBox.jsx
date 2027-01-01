import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import Modal from '../components/Modal';
import EmailAlerts, { EmailProblem } from '../components/admin/EmailAlerts';
import PageHeader, { SectionHeader } from '../components/page/PageHeader';
import Status from '../components/page/Status';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { tell } from '../lib/ask';

function timeSince(dateStr) {
  const diff = Date.now() - new Date(dateStr).getTime();
  const m = Math.floor(diff / 60_000);
  if (m < 1)  return 'Just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function AllowSiteModal({ entry, onClose }) {
  const [domain, setDomain] = useState('');
  const [reason, setReason] = useState('');
  const site = domain.trim();
  const submit = useMutation({
    mutationFn: () => api.post(`/penalty-box/${entry.student_id}/allow-request`, { domain: site, reason: reason.trim() || undefined }),
    onSuccess: () => { onClose(); tell('Request sent', `If an administrator approves ${site}, it opens for this student until they are released.`); },
  });
  return (
    <Modal title="Request Site Access" onClose={onClose} footer={<>
      <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
      <button type="submit" form="site-form" className="btn-primary" disabled={!site || submit.isPending}>{submit.isPending ? 'Sending…' : 'Send Request'}</button>
    </>}>
      <form id="site-form" onSubmit={e => { e.preventDefault(); submit.mutate(); }}>
        <p className="text-sm text-slate-600 mb-4">For <strong>{entry.student_name || entry.student_email}</strong>. An administrator decides.</p>
        <label className="label" htmlFor="site-domain">Website</label>
        <input id="site-domain" className="input mb-4" placeholder="khanacademy.org" autoFocus value={domain} onChange={e => setDomain(e.target.value)} />
        <label className="label" htmlFor="site-reason">Reason (Optional)</label>
        <textarea id="site-reason" className="input" rows={2} placeholder="Why does this student need this site?" value={reason} onChange={e => setReason(e.target.value)} />
        {submit.error && <p role="alert" className="text-sm text-red-700 mt-3">{submit.error.message}</p>}
      </form>
    </Modal>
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
      <label className="label" htmlFor="decline-message">Message to {request.requested_by_name || 'the Teacher'} (Optional)</label>
      <textarea id="decline-message" className="input" rows={2} maxLength={500} autoFocus value={message} onChange={e => setMessage(e.target.value)} />
      {decline.error && <p role="alert" className="text-sm text-red-700 mt-3">{decline.error.message}</p>}
    </Modal>
  );
}

const STATUS = {
  pending:  ['wait', 'Waiting'],
  approved: ['good', 'Approved'],
  declined: ['bad', 'Declined'],
};

// For who may answer: every request that is waiting. For who asked: their own,
// and the answers of the last week.
function Requests({ mine, rows, onChange }) {
  const { canHere } = useAuth();
  const [declining, setDeclining] = useState(null);
  const approve = useMutation({ mutationFn: id => api.patch(`/penalty-box/requests/${id}`, { status: 'approved' }), onSettled: onChange });
  const cancel  = useMutation({ mutationFn: id => api.delete(`/penalty-box/requests/${id}`), onSettled: onChange });
  const error = approve.error || cancel.error;
  const busy = approve.isPending || cancel.isPending;
  if (!rows.length) return null;

  return (
    <section className="mb-8">
      <SectionHeader title={mine ? 'Your Requests' : 'Waiting for an Answer'} />
      {error && <p role="alert" className="text-sm text-red-700 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Student</th><th>Reason</th><th>Requested</th>{mine && <th>Status</th>}<th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td className="font-medium text-slate-900">{r.student_name}</td>
                <td className="break-words">{r.reason}</td>
                <td>
                  {timeSince(r.requested_at)}{!mine && ` by ${r.requested_by_name || 'a teacher'}`}
                  {r.class_name && <div className="text-xs text-slate-500">{r.class_name}</div>}
                </td>
                {mine && (
                  <td>
                    <Status kind={STATUS[r.status][0]}>{STATUS[r.status][1]}</Status>
                    {r.answer_message && <div className="text-slate-700 break-words">{r.answer_message}</div>}
                  </td>
                )}
                <td className="text-right md:whitespace-nowrap">
                  {mine && r.status === 'pending' && <button className="btn-secondary btn-sm max-md:mt-2" disabled={busy} onClick={() => cancel.mutate(r.id)}>Cancel Request</button>}
                  {!mine && canHere('penalty_box_requests.edit') && (
                    <div className="flex md:justify-end gap-2 max-md:mt-2">
                      <button className="btn-primary btn-sm max-md:flex-1" disabled={busy} onClick={() => approve.mutate(r.id)}>Approve</button>
                      <button className="btn-secondary btn-sm max-md:flex-1" disabled={busy} onClick={() => setDeclining(r)}>Decline</button>
                    </div>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {declining && <DeclineModal request={declining} onClose={() => setDeclining(null)} onDone={() => { setDeclining(null); onChange(); }} />}
    </section>
  );
}

const NOTICES = '/penalty-box/requests/notices';

export default function PenaltyBox() {
  const qc = useQueryClient();
  const { can, canHere, user } = useAuth();
  const { socket } = useSocket();
  const [allowModal, setAllowModal] = useState(null); // entry object or null
  const answers = canHere('penalty_box_requests.view');
  const everywhere = can('penalty_box_requests.view'); // not limited to some schools
  const asks = can('penalty_box_ask.edit');

  const { data: entries = [], isLoading } = useQuery({
    queryKey: ['penalty-box'], queryFn: () => api.get('/penalty-box'), refetchInterval: 30_000, enabled: canHere('penalty_box.view'),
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
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Penalty Box" actions={everywhere && (
        <EmailAlerts url={NOTICES} permission="penalty_box_requests.edit">It names the teacher and the class, not the student.</EmailAlerts>
      )}>
        Students here can’t open websites, except any allowed just for them
      </PageHeader>
      {everywhere && <EmailProblem url={NOTICES} />}

      {answers && <Requests rows={requests.filter(r => r.status === 'pending')} onChange={refresh} />}
      {asks && <Requests mine rows={requests.filter(r => r.requested_by === user?.id)} onChange={refresh} />}

      <SectionHeader title="In the Penalty Box" />
      {release.error && <p role="alert" className="text-sm text-red-700 mb-3">{release.error.message}</p>}
      {isLoading ? <p className="text-sm text-slate-500">Loading…</p> : !entries.length ? (
        <p className="card p-8 text-center text-sm text-slate-500">No students are in the Penalty Box.</p>
      ) : (
        <div className="table-card table-stack">
          <table>
            <thead><tr><th>Student</th><th>Reason</th><th>Put In</th><th>Ends</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {entries.map(entry => (
                <tr key={entry.id}>
                  <td className="font-medium text-slate-900">{entry.student_name || entry.student_email}</td>
                  <td className="break-words">{entry.reason}</td>
                  <td data-label="Put In">
                    {timeSince(entry.placed_at)}{entry.placed_by_name && ` by ${entry.placed_by_name}`}
                    {entry.requested_by_name && <div className="text-xs text-slate-500">Requested by {entry.requested_by_name}</div>}
                  </td>
                  <td data-label="Ends" className="md:whitespace-nowrap">{entry.expires_at ? new Date(entry.expires_at).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' }) : 'When released'}</td>
                  <td className="text-right md:whitespace-nowrap">
                    <div className="flex md:justify-end gap-2 max-md:mt-2">
                      {(asks || canHere('penalty_box_place.edit')) && <button onClick={() => setAllowModal(entry)} className="btn-secondary btn-sm max-md:flex-1">Request Site Access</button>}
                      {canHere('penalty_box_release.edit') && <button onClick={() => release.mutate(entry.student_id)} disabled={release.isPending} className="btn-secondary btn-sm max-md:flex-1">Release</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {allowModal && <AllowSiteModal entry={allowModal} onClose={() => setAllowModal(null)} />}
    </div>
  );
}
