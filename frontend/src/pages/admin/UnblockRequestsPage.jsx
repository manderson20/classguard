import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import PictureTarget from '../../components/admin/PictureTarget';
import Modal from '../../components/Modal';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const STATUS = { pending: ['wait', 'Pending'], approved: ['good', 'Approved'], denied: ['bad', 'Denied'] };
const when = time => new Date(time).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

const HOURS_OPTIONS = [
  { label: '30 Minutes', value: 0.5 },
  { label: '1 Hour',     value: 1   },
  { label: '4 Hours',    value: 4   },
  { label: '1 Day',      value: 24  },
  { label: '3 Days',     value: 72  },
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
    <Modal title="Create Override Code" onClose={onClose} footer={code ? <>
      <button className="btn-secondary" onClick={() => navigator.clipboard.writeText(code)}>Copy Code</button>
      <button className="btn-primary" onClick={onClose}>Done</button>
    </> : <>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" onClick={() => generate.mutate()} disabled={generate.isPending}>{generate.isPending ? 'Creating…' : 'Create Code'}</button>
    </>}>
      {!code ? (
        <>
          <p className="text-sm text-slate-600 mb-4">
            Creates a one-time code for <span className="font-mono font-semibold text-slate-800 break-all">{request.domain}</span>.
            Give it to the student yourself. It is shown only once.
          </p>
          <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="code-hours">Valid For</label>
          <select id="code-hours" className="input text-sm" value={hours} onChange={e => setHours(parseFloat(e.target.value))}>
            {HOURS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="code-notes">Notes <span className="text-slate-500 font-normal">(Optional)</span></label>
          <input id="code-notes" className="input text-sm" placeholder="e.g. Approved for research project"
            value={notes} onChange={e => setNotes(e.target.value)} />
          {generate.error && <p role="alert" className="text-red-600 text-sm mt-3">{generate.error.message}</p>}
        </>
      ) : (
        <>
          <div className="bg-slate-50 border border-slate-200 rounded-xl py-6 px-4 mb-4 text-center">
            <p className="text-3xl sm:text-4xl font-bold tracking-[.2em] font-mono text-slate-900 break-all">{code}</p>
            <p className="text-sm text-slate-500 mt-2">Valid for {hours < 1 ? '30 minutes' : `${hours} hour${hours !== 1 ? 's' : ''}`}, works once</p>
          </div>
          <p className="text-sm text-slate-600">
            It opens <strong className="break-all">{request.domain}</strong> for the student who enters it. It can’t open sites that are always blocked under CIPA.
          </p>
        </>
      )}
    </Modal>
  );
}

// What the person who asked reads with the answer.
function AnswerMessage({ value, onChange }) {
  return (
    <>
      <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="answer-message">
        Message to the Person Who Asked <span className="text-slate-500 font-normal">(Optional)</span>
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
    <Modal title="Deny This Request" onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-danger" onClick={() => deny.mutate()} disabled={deny.isPending}>{deny.isPending ? 'Denying…' : 'Deny Request'}</button>
    </>}>
      <p className="text-sm text-slate-600">
        <span className="font-mono font-semibold text-slate-800 break-all">{request.domain}</span>
        {request.student_name ? ` for ${request.student_name}` : ''} stays blocked.
      </p>
      <AnswerMessage value={message} onChange={setMessage} />
      <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="deny-note">Note for Staff <span className="text-slate-500 font-normal">(Optional)</span></label>
      <textarea id="deny-note" className="input text-sm resize-none" rows={2}
        placeholder="Not shown to the person who asked"
        value={note} onChange={e => setNote(e.target.value)} />
      {deny.error && <p role="alert" className="text-red-600 text-sm mt-3">{deny.error.message}</p>}
    </Modal>
  );
}

// Who a request is approved for: the people it is most likely about, or anyone else.
function useWho(request) {
  const suggestions = [
    ...(request.for_student_id ? [{ target: 'student', id: request.for_student_id, label: `Only ${request.for_student_name}` }] : []),
    ...(request.class_id ? [{ target: 'class', id: request.class_id, label: `The Whole Class: ${request.class_name}` }] : []),
    ...(request.requester_role === 'student' ? [{ target: 'student', id: request.student_id, label: `Only ${request.student_name || request.student_email}` }] : []),
    ...(request.student_classes || []).map(c => ({ target: 'class', id: c.id, label: `The Whole Class: ${c.name}` })),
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
        <label key={`${s.target}-${s.id}`} className="flex items-center gap-2 text-sm text-slate-700 pointer-coarse:py-1.5">
          <input type="radio" name="who" checked={choice === String(i)} onChange={() => setChoice(String(i))} /> {s.label}
        </label>
      ))}
      <label className="flex items-center gap-2 text-sm text-slate-700 pointer-coarse:py-1.5">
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
  ['1h', '1 Hour'], ['4h', '4 Hours'], ['today', 'The Rest of Today'], ['7d', '7 Days'], ['forever', 'Until Someone Closes It'],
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
    <Modal title="Open This Site" onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" onClick={() => approve.mutate()} disabled={!ready || approve.isPending}>{approve.isPending ? 'Opening…' : 'Approve and Open'}</button>
    </>}>
      <p className="text-sm text-slate-500 mb-4">
        Look at <span className="font-mono font-semibold text-slate-700 break-all">{request.domain}</span> first. The people you
        choose can use it within about a minute, except in a Focus lesson, the Penalty Box or a lockdown test.
      </p>
      {request.reason && <p className="text-sm text-slate-700 mb-4 break-words">Reason given: {request.reason}</p>}
      <WhoChoice who={who} legend="Who Can Open It" source="/unblock-requests/targets">
        {can('policies.edit') && <>
          <label className="flex items-center gap-2 text-sm text-slate-700 pointer-coarse:py-1.5">
          <input type="radio" name="who" checked={who.choice === 'policy'} onChange={() => who.setChoice('policy')} /> Everyone on One or More Policies
          </label>
          {who.choice === 'policy' && <div className="pl-6"><PolicyChoice request={request} picked={policies} onChange={setPolicies} /></div>}
          <label className="flex items-center gap-2 text-sm text-slate-700 pointer-coarse:py-1.5">
          <input type="radio" name="who" checked={who.choice === 'district'} onChange={() => who.setChoice('district')} /> The Whole District
          </label>
        </>}
      </WhoChoice>
      {target && <Reach target={target} ids={ids} />}
      <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="open-duration">For How Long</label>
      <select id="open-duration" className="input text-sm" value={duration} onChange={e => setDuration(e.target.value)}>
        {DURATIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
      </select>
      <label className="block text-sm font-medium text-slate-700 mb-1 mt-4" htmlFor="open-reason">
        Why {!wide && <span className="text-slate-500 font-normal">(Optional)</span>}
      </label>
      <input id="open-reason" className="input text-sm" maxLength={500} placeholder="For staff, kept with the request" value={reason} onChange={e => setReason(e.target.value)} />
      <AnswerMessage value={message} onChange={setMessage} />
      {approve.error && <p role="alert" className="text-red-600 text-sm mt-3">{approve.error.message}</p>}
    </Modal>
  );
}

// A request to show blurred pictures. The person approving chooses who sees them.
function PicturesModal({ request, onClose }) {
  const who = useWho(request);
  const [everywhere, setEverywhere] = useState(false);
  const [message, setMessage] = useState('');
  const approve = useApprove(request, { target: who.picked?.target, target_id: who.picked?.id, everywhere, message }, onClose);

  return (
    <Modal title="Show Blurred Pictures" onClose={onClose} footer={<>
      <button className="btn-secondary" onClick={onClose}>Cancel</button>
      <button className="btn-primary" onClick={() => approve.mutate()} disabled={!who.picked || approve.isPending}>{approve.isPending ? 'Approving…' : 'Approve'}</button>
    </>}>
      <p className="text-sm text-slate-500 mb-4">
        Look at <span className="font-mono font-semibold text-slate-700 break-all">{request.domain}</span> first. ClassGuard
        won’t blur any picture there for the people you choose.
      </p>
      {request.reason && <p className="text-sm text-slate-700 mb-4 break-words">Reason given: {request.reason}</p>}
      <WhoChoice who={who} legend="Who Sees Them" source="/picture-exceptions/targets" />
      <label className="flex items-start gap-2 text-sm text-slate-700">
        <input type="checkbox" className="mt-0.5" checked={everywhere} onChange={e => setEverywhere(e.target.checked)} />
        <span>On every site, not only this one. They then have no blurring at all.</span>
      </label>
      <AnswerMessage value={message} onChange={setMessage} />
      {approve.error && <p role="alert" className="text-red-600 text-sm mt-3">{approve.error.message}</p>}
    </Modal>
  );
}

const useAlerts = () => useQuery({ queryKey: ['unblock-notices'], queryFn: () => api.get('/unblock-requests/notices') });

// Who gets an email when a request comes in.
function EmailAlerts() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [typed, setTyped] = useState(null); // null: closed
  const { data } = useAlerts();
  const close = () => setTyped(null);
  const save = useMutation({
    mutationFn: () => api.put('/unblock-requests/notices', { emails: typed.split(',').map(e => e.trim()).filter(Boolean) }),
    onSuccess:  saved => { qc.setQueryData(['unblock-notices'], saved); setTyped(null); },
  });
  if (!data) return null;
  const { emails } = data;
  return (
    <>
      <button className="btn-secondary" disabled={!can('unblock_requests.edit')} onClick={() => { save.reset(); setTyped(emails.join(', ')); }}
        title={emails.length ? `New requests go to ${emails.join(', ')}` : 'Nobody is emailed about new requests'}>
        Email Alerts: {emails.length || 'Off'}
      </button>
      {typed !== null && (
        <Modal title="Email Alerts" onClose={close} footer={<>
          <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
          <button type="submit" form="alerts-form" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        </>}>
          <form id="alerts-form" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
            <p className="text-sm text-slate-600 mb-4">
              ClassGuard emails new requests within about a minute. When more follow, it collects them for 10 minutes and sends
              one email. It names the person who asked, so only add people who may know that.
            </p>
            <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="alert-emails">Send To (Separate Addresses with Commas)</label>
            <input id="alert-emails" autoFocus className="input text-sm" placeholder="Nobody: email alerts are off" value={typed} onChange={e => setTyped(e.target.value)} />
            {save.error && <p role="alert" className="text-red-600 text-sm mt-3">{save.error.message}</p>}
          </form>
        </Modal>
      )}
    </>
  );
}

// A failed alert email, above the list.
function EmailProblem() {
  const { data, error } = useAlerts();
  const text = error ? `Email alerts couldn’t be loaded: ${error.message}` : data?.error && `The last email alert couldn’t be sent: ${data.error}`;
  return text ? <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">{text}</p> : null;
}

// Sites open now because a request was approved.
const OPEN_FOR = { district: 'The Whole District' };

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
  if (!data.length) return <Empty>No site is open because of a request.</Empty>;
  return (
    <>
      {close.error && <p role="alert" className="text-red-600 text-sm mb-3">{close.error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Site</th><th>Open For</th><th>Until</th><th>Opened By</th><th /></tr>
          </thead>
          <tbody>
            {data.map(s => (
              <tr key={s.id}>
                <td className="font-semibold text-slate-900 break-all">{s.host}</td>
                <td data-label="Open for">
                  {OPEN_FOR[s.target] || <>{s.name} <span className="text-slate-500">({s.target})</span></>}
                  {s.reason && <span className="block text-xs text-slate-500 break-words">{s.reason}</span>}
                </td>
                <td data-label="Until" className="whitespace-nowrap">{s.expires_at ? when(s.expires_at) : 'Someone closes it'}</td>
                <td data-label="Opened by">{s.created_by_name || '—'}</td>
                <td className="text-right">
                  {canClose && (canCloseWide || !['policy', 'district'].includes(s.target)) && (
                    <button className="btn-secondary btn-sm" onClick={() => close.mutate(s.id)} disabled={close.isPending}
                      aria-label={`Close ${s.host} for ${OPEN_FOR[s.target] || s.name}`}>
                      Close Site
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

const Empty = ({ children }) => <div className="table-card p-10 text-center text-sm text-slate-500">{children}</div>;

// One line of a request's own details, under its name or site.
const Small = ({ children, title }) => <div className="text-xs text-slate-500 mt-0.5 break-words" title={title}>{children}</div>;

export default function UnblockRequestsPage() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [statusFilter, setStatusFilter] = useState('pending');
  const [modal, setModal] = useState(null); // { type: 'open'|'pictures'|'override'|'deny', request }

  const { data, isLoading, error } = useQuery({
    queryKey: ['unblock-requests', statusFilter],
    queryFn:  () => api.get(`/unblock-requests?status=${statusFilter}`),
    enabled:  statusFilter !== 'open',
    refetchInterval: statusFilter === 'pending' ? 30_000 : false,
  });

  const approve = useMutation({
    mutationFn: id => api.patch(`/unblock-requests/${id}`, { status: 'approved' }),
    onSuccess:  () => qc.invalidateQueries(['unblock-requests']),
  });

  const mayAnswer = can('unblock_requests.edit');
  const requests = data?.requests || [];
  const total    = data?.total    || 0;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Unblock Requests" actions={<EmailAlerts />}>
        Requests to open a blocked site or to show pictures ClassGuard blurred
      </PageHeader>
      <EmailProblem />

      <Tabs tabs={[['pending', 'Pending'], ['approved', 'Approved'], ['denied', 'Denied'], ['open', 'Open Now']]} value={statusFilter} onChange={setStatusFilter} />
      {approve.error && <p role="alert" className="text-red-600 text-sm mb-3">{approve.error.message}</p>}

      {statusFilter === 'open' ? <OpenSites canClose={mayAnswer} canCloseWide={can('policies.edit')} /> : isLoading ? (
        <p className="text-slate-500 text-sm">Loading…</p>
      ) : error ? (
        <p role="alert" className="text-red-600 text-sm">{error.message}</p>
      ) : requests.length === 0 ? (
        <Empty>No {statusFilter} requests.</Empty>
      ) : (
        <>
          <div className="table-card table-stack">
            <table>
              <thead>
                <tr><th>Site</th><th>Asked By</th><th>Reason</th><th>Asked</th><th>{statusFilter === 'pending' ? '' : 'Answer'}</th></tr>
              </thead>
              <tbody>
                {requests.map(r => (
                  <tr key={r.id}>
                    <td>
                      <div className="font-semibold text-slate-900 break-all">{r.domain}</div>
                      {r.kind === 'pictures' && <Small>Blurred pictures{r.class_name && ` for ${r.class_name}`}</Small>}
                      {r.penalty_box_id && <Small title="Requested by a teacher from Penalty Box. Approving it lets this student reach this site until they're released.">From the Penalty Box</Small>}
                      {r.source_ip && <Small>{r.source_ip}</Small>}
                    </td>
                    <td>
                      <div className="text-slate-900">{r.student_name || r.requester_name || '—'}</div>
                      {(r.student_email || r.requester_email || r.student_ou) && <Small>{r.student_email || r.requester_email || r.student_ou}</Small>}
                      {r.kind === 'site' && r.class_name && <Small>For {r.for_student_name ? `${r.for_student_name} in ${r.class_name}` : `the class ${r.class_name}`}</Small>}
                      <div className="text-xs mt-0.5">
                        {r.student_id
                          ? <Status kind="good" title="Signed in with their Google account">Verified</Status>
                          : <Status kind="warn" title="Typed on the block page without signing in, so the name isn't checked">Typed Name, Not Checked</Status>}
                      </div>
                    </td>
                    <td className="md:max-w-xs"><span className="line-clamp-3 break-words" title={r.reason}>{r.reason || <span className="text-slate-400">No reason given</span>}</span></td>
                    <td className="whitespace-nowrap text-slate-500">{when(r.requested_at)}</td>
                    {statusFilter === 'pending' ? (
                      <td>
                        {mayAnswer && (
                          <div className="flex items-center gap-2 md:justify-end max-md:pt-2">
                            <button className="btn-primary btn-sm max-md:flex-1" onClick={() => (r.penalty_box_id ? approve.mutate(r.id) : setModal({ type: r.kind === 'pictures' ? 'pictures' : 'open', request: r }))}
                              disabled={approve.isPending || (r.kind === 'pictures' && !can('picture_exceptions.edit'))}
                              title={r.kind === 'pictures' ? (can('picture_exceptions.edit') ? 'Choose who sees the pictures' : 'Needs the "Unblurred Pictures" permission (Edit)')
                                : r.penalty_box_id ? 'The student can reach this site until released from Penalty Box' : 'Choose who can open the site and for how long'}>
                              Approve
                            </button>
                            <button className="btn-secondary btn-sm max-md:flex-1" onClick={() => setModal({ type: 'deny', request: r })}>Deny</button>
                            {r.kind !== 'pictures' && <RowMenu label={r.domain} items={[{ label: 'Create Override Code', onClick: () => setModal({ type: 'override', request: r }) }]} />}
                          </div>
                        )}
                      </td>
                    ) : (
                      <td>
                        <Status kind={STATUS[r.status][0]}>{STATUS[r.status][1]}</Status>
                        {r.review_note && <Small>{r.review_note}</Small>}
                        {r.answer_message && <Small>Told them: “{r.answer_message}”</Small>}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {total > requests.length && <p className="text-sm text-slate-500 mt-3">Showing {requests.length} of {total}</p>}
        </>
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
