import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import PictureTarget from '../../components/admin/PictureTarget';

const STATUS_STYLES = {
  pending:  'bg-amber-100  text-amber-800  border border-amber-200',
  approved: 'bg-green-100  text-green-800  border border-green-200',
  denied:   'bg-red-100    text-red-700    border border-red-200',
};

const HOURS_OPTIONS = [
  { label: '30 minutes', value: 0.5 },
  { label: '1 hour',     value: 1   },
  { label: '4 hours',    value: 4   },
  { label: '1 day',      value: 24  },
  { label: '3 days',     value: 72  },
];

function OverrideCodeModal({ request, onClose }) {
  const qc = useQueryClient();
  const [hours,  setHours]  = useState(4);
  const [notes,  setNotes]  = useState('');
  const [code,   setCode]   = useState(null);

  const generate = useMutation({
    mutationFn: () => api.post('/override-codes', {
      domain:              request.domain,
      duration_hours:      hours,
      notes:               notes || null,
      unblock_request_id:  request.id,
    }),
    onSuccess: data => {
      setCode(data.code);
      qc.invalidateQueries(['unblock-requests']);
    },
  });

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-1">Generate Override Code</h2>
        <p className="text-sm text-slate-500 mb-4">
          Creates a one-time code for <span className="font-mono font-semibold text-slate-700">{request.domain}</span>.
          Give the code to the student verbally or via chat. It cannot be regenerated.
        </p>

        {!code ? (
          <>
            <div className="mb-4">
              <label className="block text-sm font-medium text-slate-700 mb-1">Valid for</label>
              <select className="input text-sm" value={hours} onChange={e => setHours(parseFloat(e.target.value))}>
                {HOURS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            <div className="mb-4">
              <label className="block text-sm font-medium text-slate-700 mb-1">Notes <span className="text-slate-400 font-normal">(optional)</span></label>
              <input className="input text-sm" placeholder="e.g. Approved for research project"
                value={notes} onChange={e => setNotes(e.target.value)} />
            </div>
            <div className="flex gap-3 mt-5">
              <button className="btn-primary flex-1" onClick={() => generate.mutate()} disabled={generate.isPending}>
                {generate.isPending ? 'Generating…' : 'Generate Code'}
              </button>
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
            </div>
            {generate.error && (
              <p className="text-red-600 text-sm mt-3">{generate.error.message}</p>
            )}
          </>
        ) : (
          <div className="text-center">
            <div className="bg-slate-50 border-2 border-dashed border-slate-300 rounded-xl py-6 px-4 mb-4">
              <p className="text-xs text-slate-500 mb-2 uppercase tracking-wide font-semibold">Override Code</p>
              <p className="text-4xl font-black tracking-[.3em] font-mono text-slate-800">{code}</p>
              <p className="text-xs text-slate-400 mt-2">Valid for {hours < 1 ? '30 minutes' : `${hours} hour${hours !== 1 ? 's' : ''}`} · Single-use</p>
            </div>
            <p className="text-sm text-slate-600 mb-4">
              Share this code with the student. It will allow access to <strong>{request.domain}</strong> for the specified duration.
              CIPA-protected content cannot be overridden.
            </p>
            <div className="flex gap-3">
              <button className="btn-secondary flex-1"
                onClick={() => navigator.clipboard.writeText(code)}>
                Copy Code
              </button>
              <button className="btn-primary flex-1" onClick={onClose}>Done</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// What the person who asked reads with the answer.
function AnswerMessage({ value, onChange }) {
  return (
    <>
      <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="answer-message">
        Message to the person who asked <span className="text-slate-500 font-normal">(optional)</span>
      </label>
      <textarea id="answer-message" className="input text-sm resize-none" rows={2} maxLength={500}
        placeholder="They see this with your answer" value={value} onChange={e => onChange(e.target.value)} />
    </>
  );
}

function DenyModal({ request, onClose }) {
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');

  const deny = useMutation({
    mutationFn: () => api.patch(`/unblock-requests/${request.id}`, { status: 'denied', review_note: note, message }),
    onSuccess:  () => { qc.invalidateQueries(['unblock-requests']); onClose(); },
  });

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-sm p-6">
        <h2 className="text-lg font-bold text-slate-900 mb-1">Deny Request</h2>
        <p className="text-sm text-slate-500 mb-4">
          Deny access to <span className="font-mono font-semibold text-slate-700">{request.domain}</span>
          {request.student_name ? ` for ${request.student_name}` : ''}.
        </p>
        <AnswerMessage value={message} onChange={setMessage} />
        <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="deny-note">Note for staff <span className="text-slate-500 font-normal">(optional)</span></label>
        <textarea id="deny-note" className="input text-sm resize-none" rows={2}
          placeholder="Not shown to the person who asked"
          value={note} onChange={e => setNote(e.target.value)} />
        {deny.error && <p role="alert" className="text-red-600 text-sm mt-3">{deny.error.message}</p>}
        <div className="flex gap-3 mt-4">
          <button className="flex-1 px-3 py-2 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-700 disabled:opacity-40"
            onClick={() => deny.mutate()} disabled={deny.isPending}>
            {deny.isPending ? 'Denying…' : 'Deny Request'}
          </button>
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// Who a request is approved for: the people it is most likely about, or anyone else.
function useWho(request) {
  const suggestions = [
    ...(request.for_student_id ? [{ target: 'student', id: request.for_student_id, label: `Only ${request.for_student_name}` }] : []),
    ...(request.class_id ? [{ target: 'class', id: request.class_id, label: `The whole class: ${request.class_name}` }] : []),
    ...(request.requester_role === 'student' ? [{ target: 'student', id: request.student_id, label: `Only ${request.student_name || request.student_email}` }] : []),
    ...(request.student_classes || []).map(c => ({ target: 'class', id: c.id, label: `The whole class: ${c.name}` })),
  ];
  const [choice, setChoice] = useState(suggestions.length ? '0' : 'other');
  const [other, setOther]   = useState(null);
  return { suggestions, choice, setChoice, other, setOther, picked: choice === 'other' ? other : suggestions[choice] };
}

// How many students the choice reaches, before it's approved.
function Reach({ target, ids }) {
  const ready = target === 'district' || ids.length > 0;
  const { data, error } = useQuery({
    queryKey: ['unblock-reach', target, ids.join(',')],
    queryFn:  () => api.get(`/unblock-requests/reach?${new URLSearchParams({ target, ids: ids.join(',') })}`),
    enabled:  ready,
  });
  if (!ready || error) return null;
  return (
    <p className="text-sm bg-slate-50 rounded-lg px-3 py-2 mb-4 text-slate-700" aria-live="polite">
      {!data ? 'Counting students…' : <>Opens it for <b>{data.students.toLocaleString()} {data.students === 1 ? 'student' : 'students'}</b>
        {target === 'district' && ', and for staff and every other device that uses ClassGuard for DNS'}.</>}
    </p>
  );
}

// One or more policies, the ones of whoever asked first.
function PolicyChoice({ request, picked, onChange }) {
  const { data = [], isLoading, error } = useQuery({
    queryKey: ['unblock-policies', request.id], queryFn: () => api.get(`/unblock-requests/${request.id}/policies`),
  });
  if (isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  if (error) return <p role="alert" className="text-sm text-red-600">{error.message}</p>;
  if (!data.length) return <p className="text-sm text-slate-500">There are no policies yet.</p>;
  return (
    <ul className="max-h-52 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100">
      {data.map(p => (
        <li key={p.id}>
          <label className="flex items-start gap-2 px-3 py-2 text-sm hover:bg-slate-50">
            <input type="checkbox" className="mt-0.5" checked={picked.includes(p.id)}
              onChange={e => onChange(e.target.checked ? [...picked, p.id] : picked.filter(id => id !== p.id))} />
            <span className="min-w-0">
              <span className="text-slate-900">{p.name}</span>
              <span className="text-slate-500"> · {p.students.toLocaleString()} {p.students === 1 ? 'student' : 'students'}</span>
              {p.suggested && <span className="block text-xs text-primary-700">Used by {request.class_name || request.student_name || 'whoever asked'}</span>}
              {p.network && <span className="block text-xs text-slate-500">Also decides what DNS blocks for every device on the school network</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}

// children: more choices, under the same radio buttons.
function WhoChoice({ who, legend, source, children }) {
  const { suggestions, choice, setChoice, other, setOther } = who;
  return (
    <fieldset className="space-y-2 mb-4">
      <legend className="text-sm font-medium text-slate-700 mb-1">{legend}</legend>
      {suggestions.map((s, i) => (
        <label key={`${s.target}-${s.id}`} className="flex items-center gap-2 text-sm text-slate-700">
          <input type="radio" name="who" checked={choice === String(i)} onChange={() => setChoice(String(i))} /> {s.label}
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="radio" name="who" checked={choice === 'other'} onChange={() => setChoice('other')} /> Another class, group or student
      </label>
      {choice === 'other' && <div className="pl-6"><PictureTarget value={other} onChange={setOther} source={source} /></div>}
      {children}
    </fieldset>
  );
}

function useApprove(request, body, onClose) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api.patch(`/unblock-requests/${request.id}`, { status: 'approved', ...body }),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['unblock-requests'] });
      qc.invalidateQueries({ queryKey: ['unblock-pending-count'] });
      qc.invalidateQueries({ queryKey: ['unblock-open'] });
      onClose();
    },
  });
}

const DURATIONS = [
  ['1h', '1 hour'], ['4h', '4 hours'], ['today', 'The rest of today'], ['7d', '7 days'], ['forever', 'Until someone closes it'],
];

// A request for a blocked site. Approving it opens the site for the people chosen.
function OpenSiteModal({ request, onClose }) {
  const who = useWho(request);
  const { can } = useAuth();
  const [duration, setDuration] = useState('4h');
  const [policies, setPolicies] = useState([]);
  const [reason, setReason]     = useState('');
  const [message, setMessage]   = useState('');
  const wide   = ['policy', 'district'].includes(who.choice);
  const target = wide ? who.choice : who.picked?.target;
  const ids    = who.choice === 'policy' ? policies : who.choice === 'district' || !who.picked ? [] : [who.picked.id];
  const ready  = (who.choice === 'district' || ids.length > 0) && (!wide || reason.trim());
  const approve = useApprove(request, { target, target_ids: ids, duration, reason, message }, onClose);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="open-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6">
        <h2 id="open-title" className="text-lg font-bold text-slate-900 mb-1">Open this site</h2>
        <p className="text-sm text-slate-500 mb-4">
          Look at <span className="font-mono font-semibold text-slate-700 break-all">{request.domain}</span> first. The people you
          choose can use it within about a minute, except in a Focus lesson, the Penalty Box or a lockdown test.
        </p>
        {request.reason && <p className="text-sm text-slate-700 mb-4 break-words">Reason given: {request.reason}</p>}
        <WhoChoice who={who} legend="Who can open it" source="/unblock-requests/targets">
          {can('policies.edit') && <>
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name="who" checked={who.choice === 'policy'} onChange={() => who.setChoice('policy')} /> Everyone on one or more policies
            </label>
            {who.choice === 'policy' && <div className="pl-6"><PolicyChoice request={request} picked={policies} onChange={setPolicies} /></div>}
            <label className="flex items-center gap-2 text-sm text-slate-700">
              <input type="radio" name="who" checked={who.choice === 'district'} onChange={() => who.setChoice('district')} /> The whole district
            </label>
          </>}
        </WhoChoice>
        {target && <Reach target={target} ids={ids} />}
        <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="open-duration">For how long</label>
        <select id="open-duration" className="input text-sm" value={duration} onChange={e => setDuration(e.target.value)}>
          {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="open-reason">
          Why {!wide && <span className="text-slate-500 font-normal">(optional)</span>}
        </label>
        <input id="open-reason" className="input text-sm" maxLength={500} placeholder="For staff, kept with the request" value={reason} onChange={e => setReason(e.target.value)} />
        <AnswerMessage value={message} onChange={setMessage} />
        {approve.error && <p role="alert" className="text-red-600 text-sm mt-3">{approve.error.message}</p>}
        <div className="flex gap-3 mt-5">
          <button className="btn-primary flex-1 justify-center disabled:opacity-50" onClick={() => approve.mutate()} disabled={!ready || approve.isPending}>
            {approve.isPending ? 'Opening…' : 'Approve and open'}
          </button>
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// A request to show blurred pictures. The person approving chooses who sees them.
function PicturesModal({ request, onClose }) {
  const who = useWho(request);
  const [everywhere, setEverywhere] = useState(false);
  const [message, setMessage] = useState('');
  const approve = useApprove(request, { target: who.picked?.target, target_id: who.picked?.id, everywhere, message }, onClose);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="pictures-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6">
        <h2 id="pictures-title" className="text-lg font-bold text-slate-900 mb-1">Show blurred pictures</h2>
        <p className="text-sm text-slate-500 mb-4">
          Look at <span className="font-mono font-semibold text-slate-700 break-all">{request.domain}</span> first. ClassGuard
          won’t blur any picture there for the people you choose.
        </p>
        {request.reason && <p className="text-sm text-slate-700 mb-4 break-words">Reason given: {request.reason}</p>}
        <WhoChoice who={who} legend="Who sees them" source="/picture-exceptions/targets" />
        <label className="flex items-start gap-2 text-sm text-slate-700">
          <input type="checkbox" className="mt-0.5" checked={everywhere} onChange={e => setEverywhere(e.target.checked)} />
          <span>On every site, not only this one. They then have no blurring at all.</span>
        </label>
        <AnswerMessage value={message} onChange={setMessage} />
        {approve.error && <p role="alert" className="text-red-600 text-sm mt-3">{approve.error.message}</p>}
        <div className="flex gap-3 mt-5">
          <button className="btn-primary flex-1 justify-center disabled:opacity-50" onClick={() => approve.mutate()} disabled={!who.picked || approve.isPending}>
            {approve.isPending ? 'Approving…' : 'Approve'}
          </button>
          <button className="btn-secondary" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

// Who gets an email when a request comes in.
function EmailAlerts() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [typed, setTyped] = useState(null); // null: closed
  const { data, error } = useQuery({ queryKey: ['unblock-notices'], queryFn: () => api.get('/unblock-requests/notices') });
  const save = useMutation({
    mutationFn: () => api.put('/unblock-requests/notices', { emails: typed.split(',').map(e => e.trim()).filter(Boolean) }),
    onSuccess:  saved => { qc.setQueryData(['unblock-notices'], saved); setTyped(null); },
  });
  if (error) return <p role="alert" className="text-sm text-red-600">Email alerts couldn’t be loaded: {error.message}</p>;
  if (!data) return null;
  const { emails } = data;
  return (
    <div className="text-sm sm:text-right">
      <button className="btn-secondary text-sm" disabled={!can('unblock_requests.edit')} onClick={() => { save.reset(); setTyped(emails.join(', ')); }}>Email Alerts</button>
      <p className="text-xs text-slate-500 mt-1">{emails.length ? `New requests go to ${emails.length === 1 ? emails[0] : `${emails.length} addresses`}` : 'Nobody is emailed about new requests'}</p>
      {data.error && <p role="alert" className="text-xs text-red-600 mt-1">The last email couldn’t be sent: {data.error}</p>}
      {typed !== null && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4 text-left">
          <form role="dialog" aria-modal="true" aria-labelledby="alerts-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6"
            onSubmit={e => { e.preventDefault(); save.mutate(); }}>
            <h2 id="alerts-title" className="text-lg font-bold text-slate-900 mb-1">Email Alerts</h2>
            <p className="text-sm text-slate-500 mb-4">
              ClassGuard emails new requests within about a minute. When more follow, it collects them for 10 minutes and sends
              one email. It names the person who asked, so only add people who may know that.
            </p>
            <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="alert-emails">Send to (separate addresses with commas)</label>
            <input id="alert-emails" autoFocus className="input text-sm" placeholder="Nobody: email alerts are off" value={typed} onChange={e => setTyped(e.target.value)} />
            {save.error && <p role="alert" className="text-red-600 text-sm mt-3">{save.error.message}</p>}
            <div className="flex gap-3 mt-5">
              <button className="btn-primary flex-1 justify-center" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
              <button type="button" className="btn-secondary" onClick={() => setTyped(null)}>Cancel</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// Sites open now because a request was approved.
const OPEN_FOR = { district: 'The whole district' };

// canCloseWide: for a policy or the whole district.
function OpenSites({ canClose, canCloseWide }) {
  const qc = useQueryClient();
  const { data = [], isLoading, error } = useQuery({ queryKey: ['unblock-open'], queryFn: () => api.get('/unblock-requests/open') });
  const close = useMutation({
    mutationFn: id => api.delete(`/unblock-requests/open/${id}`),
    onSettled:  () => qc.invalidateQueries({ queryKey: ['unblock-open'] }),
  });
  if (isLoading) return <div className="text-slate-500 text-sm">Loading…</div>;
  if (error) return <p role="alert" className="text-red-600 text-sm">{error.message}</p>;
  if (!data.length) return <div className="card p-12 text-center text-slate-500">No site is open because of a request</div>;
  return (
    <div className="card overflow-x-auto">
      {close.error && <p role="alert" className="text-red-600 text-sm px-4 pt-3">{close.error.message}</p>}
      <table className="w-full text-sm">
        <thead className="bg-slate-50 border-b border-slate-100">
          <tr>
            {['Site', 'Open for', 'Until', 'Opened by'].map(h => (
              <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">{h}</th>
            ))}
            <th className="px-4 py-3" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-50">
          {data.map(s => (
            <tr key={s.id}>
              <td className="px-4 py-3 font-mono font-medium text-slate-800 break-all">{s.host}</td>
              <td className="px-4 py-3 text-slate-700">
                {OPEN_FOR[s.target] || <>{s.name} <span className="text-slate-500">({s.target})</span></>}
                {s.reason && <span className="block text-xs text-slate-500 break-words">{s.reason}</span>}
              </td>
              <td className="px-4 py-3 text-slate-600 whitespace-nowrap">{s.expires_at ? new Date(s.expires_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Someone closes it'}</td>
              <td className="px-4 py-3 text-slate-600">{s.created_by_name || '—'}</td>
              <td className="px-4 py-3 text-right">
                {canClose && (canCloseWide || !['policy', 'district'].includes(s.target)) && (
                  <button className="text-xs px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 font-medium hover:bg-red-50 disabled:opacity-40"
                    onClick={() => close.mutate(s.id)} disabled={close.isPending} aria-label={`Close ${s.host} for ${OPEN_FOR[s.target] || s.name}`}>
                    Close
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function UnblockRequestsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('pending');
  const [modal, setModal] = useState(null); // { type: 'open'|'pictures'|'override'|'deny', request }

  const { data, isLoading } = useQuery({
    queryKey: ['unblock-requests', statusFilter],
    queryFn:  () => api.get(`/unblock-requests?status=${statusFilter}`),
    enabled:  statusFilter !== 'open',
    refetchInterval: statusFilter === 'pending' ? 30_000 : false,
  });

  const approve = useMutation({
    mutationFn: id => api.patch(`/unblock-requests/${id}`, { status: 'approved' }),
    onSuccess:  () => qc.invalidateQueries(['unblock-requests']),
  });

  const requests = data?.requests || [];
  const total    = data?.total    || 0;

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Unblock Requests</h1>
          <p className="text-slate-500 text-sm mt-0.5">
            Requests from the block page for blocked sites, and requests to show pictures ClassGuard blurred.
          </p>
        </div>
        <EmailAlerts />
      </div>

      {/* Filter tabs */}
      <div className="flex gap-2 mb-5">
        {[['pending', 'Pending'], ['approved', 'Approved'], ['denied', 'Denied'], ['open', 'Open now']].map(([s, label]) => (
          <button key={s}
            className={`px-4 py-1.5 rounded-full text-sm font-medium border transition-colors ${
              statusFilter === s
                ? 'bg-primary-600 text-white border-primary-600'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
            onClick={() => setStatusFilter(s)}
          >
            {label}
          </button>
        ))}
      </div>

      {statusFilter === 'open' ? <OpenSites canClose={can('unblock_requests.edit')} canCloseWide={can('policies.edit')} /> : isLoading ? (
        <div className="text-slate-400 text-sm">Loading…</div>
      ) : requests.length === 0 ? (
        <div className="card p-12 text-center text-slate-400">
          <div className="text-3xl mb-3">📬</div>
          <div className="font-medium">No {statusFilter} requests</div>
        </div>
      ) : (
        <div className="card overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 border-b border-slate-100">
              <tr>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Domain</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Requester</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Reason</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Requested</th>
                <th className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">Status</th>
                {statusFilter === 'pending' && (
                  <th className="px-4 py-3"></th>
                )}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-50">
              {requests.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <span className="font-mono text-slate-800 font-medium">{r.domain}</span>
                    {r.kind === 'pictures' && (
                      <div className="mt-0.5">
                        <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-medium">
                          Blurred pictures{r.class_name && ` for ${r.class_name}`}
                        </span>
                      </div>
                    )}
                    {r.penalty_box_id && (
                      <div className="mt-0.5">
                        <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-medium"
                          title="Requested by a teacher from Penalty Box. Approving it lets this student reach this site until they're released.">
                          Penalty Box
                        </span>
                      </div>
                    )}
                    {r.source_ip && <div className="text-xs text-slate-400">{r.source_ip}</div>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span className="font-medium text-slate-700">{r.student_name || r.requester_name || '—'}</span>
                      {r.student_id ? (
                        <span className="text-xs bg-green-100 text-green-700 px-1.5 py-0.5 rounded font-medium" title="Cryptographically verified via the signed-in Google account, not a typed name">
                          Verified
                        </span>
                      ) : (
                        <span className="text-xs bg-amber-100 text-amber-700 px-1.5 py-0.5 rounded font-medium" title="Self-reported from the block page directly — no extension/sign-in to verify this identity">
                          Self-reported
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-400">{r.student_email || r.requester_email || r.student_ou}</div>
                    {r.kind === 'site' && r.class_name && <div className="text-sm text-slate-700 mt-0.5">For {r.for_student_name ? `${r.for_student_name} in ${r.class_name}` : `the class ${r.class_name}`}</div>}
                  </td>
                  <td className="px-4 py-3 text-slate-500 max-w-xs">
                    <span className="line-clamp-2">{r.reason || <span className="italic text-slate-300">No reason given</span>}</span>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">
                    {new Date(r.requested_at).toLocaleString()}
                  </td>
                  <td className="px-4 py-3">
                    <span className={`inline-block text-xs font-semibold px-2 py-0.5 rounded-full capitalize ${STATUS_STYLES[r.status]}`}>
                      {r.status}
                    </span>
                    {r.review_note && (
                      <div className="text-xs text-slate-500 mt-0.5 max-w-xs">{r.review_note}</div>
                    )}
                    {r.answer_message && (
                      <div className="text-xs text-slate-500 mt-0.5 max-w-xs break-words">Told them: “{r.answer_message}”</div>
                    )}
                  </td>
                  {statusFilter === 'pending' && (
                    <td className="px-4 py-3">
                      <div className="flex gap-2 justify-end">
                        <button
                          className="text-xs px-2.5 py-1.5 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-40"
                          onClick={() => (r.penalty_box_id ? approve.mutate(r.id) : setModal({ type: r.kind === 'pictures' ? 'pictures' : 'open', request: r }))}
                          disabled={approve.isPending || (r.kind === 'pictures' && !can('picture_exceptions.edit'))}
                          title={r.kind === 'pictures' ? (can('picture_exceptions.edit') ? 'Choose who sees the pictures' : 'Needs the "Unblurred Pictures" permission (Edit)')
                            : r.penalty_box_id ? 'Approve: the student can reach this site until released from Penalty Box' : 'Choose who can open the site and for how long'}
                        >
                          Approve
                        </button>
                        {r.kind !== 'pictures' && (
                          <button
                            className="text-xs px-2.5 py-1.5 rounded-lg bg-primary-600 text-white font-medium hover:bg-primary-700"
                            onClick={() => setModal({ type: 'override', request: r })}
                            title="Generate a temporary override code"
                          >
                            + Code
                          </button>
                        )}
                        <button
                          className="text-xs px-2.5 py-1.5 rounded-lg border border-red-200 text-red-600 font-medium hover:bg-red-50"
                          onClick={() => setModal({ type: 'deny', request: r })}
                        >
                          Deny
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
          {total > requests.length && (
            <div className="px-4 py-3 text-xs text-slate-400 border-t border-slate-100">
              Showing {requests.length} of {total}
            </div>
          )}
        </div>
      )}

      {/* Modals */}
      {modal?.type === 'override' && (
        <OverrideCodeModal request={modal.request} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'open' && (
        <OpenSiteModal request={modal.request} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'pictures' && (
        <PicturesModal request={modal.request} onClose={() => setModal(null)} />
      )}
      {modal?.type === 'deny' && (
        <DenyModal request={modal.request} onClose={() => setModal(null)} />
      )}
    </div>
  );
}
