import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import Modal from '../Modal';

const useNotices = url => useQuery({ queryKey: ['request-notices', url], queryFn: () => api.get(url) });

// When the answer counts schools, a school's own people come first and this list
// gets the rest (Safety Alerts > Alerting > By School).
function goesTo({ emails, schools_with_people: covered = 0 }) {
  const list = emails.length === 1 ? emails[0] : `${emails.length} addresses`;
  if (!covered) return emails.length ? `New requests go to ${list}` : 'Nobody is emailed about new requests';
  return `New requests go to the people of ${covered === 1 ? '1 school' : `${covered} schools`}${emails.length ? `, and the others to ${list}` : ''}`;
}

// Email that can't be sent or set up, above the list.
export function EmailProblem({ url }) {
  const { data, error } = useNotices(url);
  const text = error ? `Email alerts couldn’t be loaded: ${error.message}` : data?.error && `The last email alert couldn’t be sent: ${data.error}`;
  const some = data?.too_much || []; // accounts limited to some schools, on the list for all of them
  return (
    <>
      {text && <p role="alert" className="text-sm text-red-800 bg-red-50 border border-red-200 rounded-xl px-4 py-3 mb-4">{text}</p>}
      {some.length > 0 && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 mb-4 break-words">
          {some.join(', ')} {some.length === 1 ? 'covers' : 'cover'} only some schools, but {some.length === 1 ? 'is' : 'are'} emailed about students of others too.
          Add {some.length === 1 ? 'this person' : 'them'} under <Link className="font-medium underline" to="/admin/safety-alerts?tab=alerting">By School</Link> instead.
        </p>
      )}
    </>
  );
}

// Who gets an email about new requests, as a button for the page's header.
// children: what the email says about people.
export default function EmailAlerts({ url, permission, children }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [typed, setTyped] = useState(null); // null: closed
  const close = () => setTyped(null);
  const { data } = useNotices(url);
  const save = useMutation({
    mutationFn: () => api.put(url, { emails: typed.split(',').map(e => e.trim()).filter(Boolean) }),
    onSuccess:  saved => { qc.setQueryData(['request-notices', url], saved); setTyped(null); },
  });
  if (!data) return null;
  const { emails } = data;
  const off = !emails.length && !data.schools_with_people;
  return (
    <>
      <button type="button" className="btn-secondary" title={goesTo(data)} disabled={!can(permission)}
        onClick={() => { save.reset(); setTyped(emails.join(', ')); }}>
        Email Alerts{off && ': Off'}
      </button>
      {typed !== null && (
        <Modal title="Email Alerts" onClose={close} footer={<>
          <button type="button" className="btn-secondary" onClick={close}>Cancel</button>
          <button type="submit" form="alerts-form" className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        </>}>
          <form id="alerts-form" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
            <p className="text-sm font-medium text-slate-900 mb-2">{goesTo(data)}.</p>
            <p className="text-sm text-slate-600 mb-4">
              ClassGuard emails new requests within about a minute. When more follow, it collects them for 10 minutes and sends
              one email. {children}
            </p>
            {data.schools > 0 && (
              <p className="text-sm text-slate-600 mb-4">
                {data.schools_with_people} of {data.schools} {data.schools === 1 ? 'school has' : 'schools have'} someone chosen. They get the requests about their own students.{' '}
                {can('safety_alerts.view') && <Link className="font-medium text-primary-700 hover:underline" to="/admin/safety-alerts?tab=alerting">Choose People by School</Link>}
              </p>
            )}
            <label className="label" htmlFor="alert-emails">{data.schools > 0 ? 'Send Requests About Other Students To' : 'Send To'}</label>
            <input id="alert-emails" autoFocus className="input" placeholder={data.schools_with_people > 0 ? 'Nobody' : 'Nobody: email alerts are off'} value={typed} onChange={e => setTyped(e.target.value)} />
            <p className="text-sm text-slate-500 mt-1">Separate addresses with commas.</p>
            {save.error && <p role="alert" className="text-red-700 text-sm mt-3">{save.error.message}</p>}
          </form>
        </Modal>
      )}
    </>
  );
}
