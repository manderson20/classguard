import { useState } from 'react';
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

// Who gets an email about new requests. children: what the email says about people.
// When the answer counts schools, a school's own people come first and this list
// gets the rest (Safety Alerts > Alerting > By School).
function goesTo({ emails, schools_with_people: covered = 0 }) {
  const list = emails.length === 1 ? emails[0] : `${emails.length} addresses`;
  if (!covered) return emails.length ? `New requests go to ${list}` : 'Nobody is emailed about new requests';
  return `New requests go to the people of ${covered === 1 ? '1 school' : `${covered} schools`}${emails.length ? `, and the others to ${list}` : ''}`;
}

export default function EmailAlerts({ url, permission, children }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [typed, setTyped] = useState(null); // null: closed
  const { data, error } = useQuery({ queryKey: ['request-notices', url], queryFn: () => api.get(url) });
  const save = useMutation({
    mutationFn: () => api.put(url, { emails: typed.split(',').map(e => e.trim()).filter(Boolean) }),
    onSuccess:  saved => { qc.setQueryData(['request-notices', url], saved); setTyped(null); },
  });
  if (error) return <p role="alert" className="text-sm text-red-600">Email alerts couldn’t be loaded: {error.message}</p>;
  if (!data) return null;
  const { emails } = data;
  return (
    <div className="text-sm sm:text-right sm:max-w-xs">
      <button className="btn-secondary text-sm" disabled={!can(permission)} onClick={() => { save.reset(); setTyped(emails.join(', ')); }}>Email Alerts</button>
      <p className="text-xs text-slate-500 mt-1">{goesTo(data)}</p>
      {data.error && <p role="alert" className="text-xs text-red-600 mt-1">The last email couldn’t be sent: {data.error}</p>}
      {data.too_much?.length > 0 && (
        <p className="text-xs text-amber-700 mt-1">
          {data.too_much.join(', ')} {data.too_much.length === 1 ? 'covers' : 'cover'} only some schools, but {data.too_much.length === 1 ? 'gets' : 'get'} requests
          from others too. Add {data.too_much.length === 1 ? 'this address' : 'these addresses'} under By School instead.
        </p>
      )}
      {typed !== null && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4 text-left">
          <form role="dialog" aria-modal="true" aria-labelledby="alerts-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6"
            onSubmit={e => { e.preventDefault(); save.mutate(); }}>
            <h2 id="alerts-title" className="text-lg font-bold text-slate-900 mb-1">Email Alerts</h2>
            <p className="text-sm text-slate-500 mb-4">
              ClassGuard emails new requests within about a minute. When more follow, it collects them for 10 minutes and sends
              one email. {children}
            </p>
            {data.schools > 0 && (
              <div className="text-sm text-slate-700 mb-4">
                <h3 className="font-medium">By School</h3>
                <p className="text-slate-500">
                  {data.schools_with_people} of {data.schools} {data.schools === 1 ? 'school has' : 'schools have'} someone chosen. They get the requests about their own students.{' '}
                  {can('safety_alerts.view') && <Link className="text-primary-600 hover:underline" to="/admin/safety-alerts?tab=alerting">Choose People by School</Link>}
                </p>
              </div>
            )}
            <label className="block text-sm font-medium text-slate-700 mb-1" htmlFor="alert-emails">{data.schools > 0 ? 'Send requests about other students to' : 'Send to'} (separate addresses with commas)</label>
            <input id="alert-emails" autoFocus className="input text-sm" placeholder={data.schools_with_people > 0 ? 'Nobody' : 'Nobody: email alerts are off'} value={typed} onChange={e => setTyped(e.target.value)} />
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
