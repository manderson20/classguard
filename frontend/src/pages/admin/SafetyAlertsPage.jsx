import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import InstructionsLink from '../../components/InstructionsLink';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import { ask } from '../../lib/ask';
import ConcernDetection from './ConcernDetection';

function Section({ title, children }) {
  return (
    <div className="card p-4 sm:p-6 mb-5">
      <h2 className="font-semibold text-slate-900 mb-2">{title}</h2>
      {children}
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-start gap-2 sm:gap-4 py-3">
      <div className="flex-1">
        <div className="text-sm font-medium text-slate-800">{label}</div>
        {hint && <div className="text-xs text-slate-500 mt-0.5">{hint}</div>}
      </div>
      <div className="w-full sm:w-96">{children}</div>
    </div>
  );
}

const keywordLabel = c => (c === 'proxy_vpn' ? 'Proxy / VPN' : c.replace(/_/g, ' ').replace(/\b[a-z]/g, l => l.toUpperCase()));

const KEYWORD_CATEGORIES = [
  'self_harm', 'violence', 'weapons', 'hate_speech', 'drugs_alcohol', 'adult', 'gambling', 'proxy_vpn', 'profanity', 'other',
];

function FlaggedKeywordsTab() {
  const qc = useQueryClient();
  const mayEdit = useAuth().can('safety_alerts.edit');
  const [newKeyword, setNewKeyword]   = useState('');
  const [newCategory, setNewCategory] = useState('profanity');

  const { data: keywords = [], isLoading, error } = useQuery({
    queryKey: ['content-keywords'],
    queryFn:  () => api.get('/extension/keywords/manage'),
  });

  const add = useMutation({
    mutationFn: () => api.post('/extension/keywords', { keyword: newKeyword, category: newCategory }),
    onSuccess:  () => { setNewKeyword(''); qc.invalidateQueries({ queryKey: ['content-keywords'] }); },
  });

  const toggle = useMutation({
    mutationFn: ({ id, is_active }) => api.patch(`/extension/keywords/${id}`, { is_active }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['content-keywords'] }),
  });

  const remove = useMutation({
    mutationFn: (id) => api.delete(`/extension/keywords/${id}`),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['content-keywords'] }),
  });

  const problem = error || add.error || toggle.error || remove.error;

  return (
    <>
      <p className="text-sm text-slate-600 mb-4">
        The extension checks page text on the device. A match takes a screenshot for review. Your list stays on your own
        server.
      </p>

      {mayEdit && (
        <form className="grid grid-cols-[1fr_auto] sm:flex gap-2 mb-4" onSubmit={e => { e.preventDefault(); add.mutate(); }}>
          <input className="input col-span-2 sm:w-80" placeholder="Keyword or Short Phrase" aria-label="Keyword or short phrase"
            value={newKeyword} onChange={e => setNewKeyword(e.target.value)} />
          <select className="input sm:w-44" aria-label="Category" value={newCategory} onChange={e => setNewCategory(e.target.value)}>
            {KEYWORD_CATEGORIES.map(c => <option key={c} value={c}>{keywordLabel(c)}</option>)}
          </select>
          <button className="btn-primary" disabled={!newKeyword.trim() || add.isPending}>Add Keyword</button>
        </form>
      )}
      {problem && <p role="alert" className="text-sm text-red-600 mb-3">{problem.message}</p>}

      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Keyword</th><th>Category</th><th>Status</th><th /></tr></thead>
          <tbody>
            {!keywords.length && !error && (
              <tr><td colSpan={4} className="py-8! text-center text-slate-500">{isLoading ? 'Loading…' : 'No keywords yet.'}</td></tr>
            )}
            {keywords.map(k => (
              <tr key={k.id}>
                <td className="font-semibold text-slate-900 break-words">{k.keyword}</td>
                <td data-label="Category">{keywordLabel(k.category)}</td>
                <td data-label="Status">{k.is_active ? <Status kind="good">Enabled</Status> : <Status kind="off">Disabled</Status>}</td>
                <td className="text-right">
                  {mayEdit && <RowMenu label={k.keyword} items={[
                    { label: k.is_active ? 'Disable' : 'Enable', onClick: () => toggle.mutate({ id: k.id, is_active: !k.is_active }) },
                    { label: 'Delete', danger: true, onClick: async () => {
                      if (await ask({ title: `Delete “${k.keyword}”?`, text: 'Pages with it are no longer flagged.' })) remove.mutate(k.id);
                    } },
                  ]} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

// Who gets notified and how — distinct from the SMTP server connection
// itself (Settings > Communications), since the mail relay is reusable
// infrastructure while "who should know about a safety event" is an
// application-level policy decision.
function AlertingTab() {
  const qc = useQueryClient();
  const [recipients, setRecipients] = useState('');
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState(null);

  const { data: recipientsData, isLoading: recipientsLoading } = useQuery({
    queryKey: ['safety-alert-recipients'],
    queryFn:  () => api.get('/settings/safety-alert-recipients'),
  });

  useEffect(() => {
    if (recipientsData) setRecipients(recipientsData.safety_alert_emails || '');
  }, [recipientsData]);

  const save = useMutation({
    mutationFn: () => api.put('/settings/safety-alert-recipients', { safety_alert_emails: recipients }),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['safety-alert-recipients'] });
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    },
  });

  const sendTest = useMutation({
    mutationFn: () => api.post('/settings/safety-alerts/test'),
    onSuccess:  (res) => setTestResult({ ok: true, msg: `Sent to ${res.sentTo.join(', ')}` }),
    onError:    (err) => setTestResult({ ok: false, msg: err.message }),
  });

  return (
    <Section title="District List">
      <p className="text-sm text-slate-600 mb-4">
        These people get the urgent alerts (risk score 85 or more) and filter bypass alerts. Email needs a mail server
        under Settings &gt; Communications. <InstructionsLink to="safety-alerts" />
      </p>
      {recipientsLoading ? <div className="text-slate-400 text-sm">Loading…</div> : (
        <>
          <Field label="Email Addresses" hint="Separate addresses with commas.">
            <input className="input" value={recipients} onChange={e => setRecipients(e.target.value)} aria-label="Email addresses of the district list" placeholder="safety@example.org, admin@example.org" />
          </Field>

          <div className="flex flex-wrap items-center gap-3 mt-4">
            <button className="btn-primary" onClick={() => save.mutate()}>Save</button>
            <button className="btn-secondary" disabled={sendTest.isPending} onClick={() => { setTestResult(null); sendTest.mutate(); }}>
              {sendTest.isPending ? 'Sending…' : 'Send Test Alert'}
            </button>
            {saved && <span className="text-green-600 text-sm font-medium">Saved!</span>}
            {testResult && (
              <span className={`text-sm font-medium ${testResult.ok ? 'text-green-600' : 'text-red-600'}`}>{testResult.msg}</span>
            )}
          </div>
        </>
      )}
    </Section>
  );
}

const KINDS = [
  { key: 'safety',        label: 'Flagged Pages', page: 'Screenshots' },
  { key: 'ai_chats',      label: 'AI Chats',      page: 'AI Chats' },
  { key: 'filter_bypass', label: 'Filter Bypass', page: 'Filter Bypass Alerts' },
  { key: 'penalty_box',   label: 'Penalty Box Requests', page: 'Penalty Box Requests' },
  { key: 'unblock_requests', label: 'Unblock Requests', page: 'Unblock Requests' },
];
const NEW_PERSON = { email: '', safety: true, ai_chats: true, filter_bypass: false, penalty_box: false, unblock_requests: false, cannot_open: [] };
const fields = list => JSON.stringify(list.map(p => [p.email.trim(), ...KINDS.map(k => p[k.key])]));

function SchoolPeople({ school, mayEdit }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(null); // null: nothing changed
  const people = draft || school.people;
  const changed = !!draft && fields(draft) !== fields(school.people);
  const edit = (i, change) => { save.reset(); test.reset(); setDraft(people.map((p, n) => (n === i ? { ...p, ...change } : p))); };

  const save = useMutation({
    mutationFn: () => api.put(`/safety-recipients/schools/${school.id}`, {
      people: people.filter(p => p.email.trim()).map(p => ({ email: p.email.trim(), ...Object.fromEntries(KINDS.map(k => [k.key, p[k.key]])) })),
    }),
    onSuccess: data => { qc.setQueryData(['safety-recipients'], data); setDraft(null); },
  });
  const test = useMutation({ mutationFn: () => api.post(`/safety-recipients/schools/${school.id}/test`) });

  return (
    <div className="py-4 border-t border-slate-100 first:border-0" role="group" aria-label={school.name}>
      <div className="flex items-center justify-between mb-2">
        <h3 className="text-sm font-semibold text-slate-800">{school.name}</h3>
        {mayEdit && <button className="btn-secondary btn-sm" onClick={() => setDraft([...people, { ...NEW_PERSON }])}>Add Person</button>}
      </div>
      {!people.length && <p className="text-sm text-slate-500">Nobody yet. Alerts go to the district list right away.</p>}
      {people.map((p, i) => (
        <div key={i} className="py-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <input className="input flex-1 min-w-[14rem] max-sm:basis-full" type="email" value={p.email} readOnly={!mayEdit} placeholder="counselor@example.org"
              aria-label="Email address" onChange={e => edit(i, { email: e.target.value, name: null, cannot_open: [] })} />
            {KINDS.map(k => (
              <label key={k.key} className="pointer-coarse:py-1.5 flex items-center gap-1.5 text-sm text-slate-700 whitespace-nowrap">
                <input type="checkbox" checked={p[k.key]} disabled={!mayEdit} onChange={e => edit(i, { [k.key]: e.target.checked })} />
                {k.label}
              </label>
            ))}
            {mayEdit && <button className="text-sm font-medium text-red-700 hover:underline pointer-coarse:py-2.5" aria-label={`Remove ${p.email || 'this person'}`}
              onClick={() => { save.reset(); setDraft(people.filter((_, n) => n !== i)); }}>Remove</button>}
          </div>
          {p.cannot_open.length > 0 && (
            <p className="text-xs text-amber-700 mt-1">
              Gets the email but can&rsquo;t open {KINDS.filter(k => p.cannot_open.includes(k.key)).map(k => k.page).join(', ')} in ClassHawk.{' '}
              {p.name ? 'Add the permission to one of their roles.' : 'This address has no account yet.'}
            </p>
          )}
        </div>
      ))}
      {mayEdit && (changed || school.people.length > 0) && (
        <div className="flex flex-wrap items-center gap-3 mt-2">
          {changed && <button className="btn-primary text-sm" disabled={save.isPending} onClick={() => save.mutate()}>Save</button>}
          {changed && <button className="btn-secondary text-sm" onClick={() => { save.reset(); setDraft(null); }}>Cancel</button>}
          {!changed && <button className="btn-secondary text-sm" disabled={test.isPending} onClick={() => test.mutate()}>{test.isPending ? 'Sending…' : 'Send Test'}</button>}
          {save.isError && <span className="text-sm text-red-600" role="alert">{save.error.message}</span>}
          {test.isError && <span className="text-sm text-red-600" role="alert">{test.error.message}</span>}
          {test.isSuccess && !changed && <span className="text-sm text-green-700">Sent to {test.data.sentTo.join(', ')}</span>}
        </div>
      )}
    </div>
  );
}

// The people of a student's own school hear first.
function SchoolAlerts() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('safety_alerts.edit');
  const { data, error } = useQuery({ queryKey: ['safety-recipients'], queryFn: () => api.get('/safety-recipients') });
  const delay = useMutation({
    mutationFn: minutes => api.put('/safety-recipients/delay', { minutes }),
    onSuccess: saved => qc.setQueryData(['safety-recipients'], saved),
  });

  return (
    <Section title="By School">
      <p className="text-sm text-slate-600 mb-4">
        Add the counselor and principal of each school. They get the email first when one of their own students sets off an urgent alert.
        Penalty Box and unblock requests go to them alone.
      </p>
      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {data && <>
        <label className="flex flex-wrap items-center gap-2 text-sm text-slate-700 mb-2">
          The District List Hears
          <select className="input w-auto max-w-full" value={data.delay_minutes} disabled={!mayEdit || delay.isPending} onChange={e => delay.mutate(Number(e.target.value))}>
            {data.delays.map(m => <option key={m} value={m}>{m ? `${m} minutes later, if nobody has started on it` : 'at the same time'}</option>)}
          </select>
        </label>
        {delay.isError && <p className="text-sm text-red-600" role="alert">{delay.error.message}</p>}
        {data.schools.length
          ? data.schools.map(s => <SchoolPeople key={s.id} school={s} mayEdit={mayEdit} />)
          : <p className="text-sm text-slate-500">No schools yet. Add them under <Link className="text-primary-600 hover:underline" to="/admin/roster">Roster Sync</Link>.</p>}
        {data.students_without_school > 0 && data.schools.length > 0 && (
          <p className="text-sm text-slate-500 border-t border-slate-100 pt-3">
            {data.students_without_school === 1 ? '1 student has' : `${data.students_without_school.toLocaleString()} students have`} no school. Their alerts go straight to the district list.
          </p>
        )}
      </>}
    </Section>
  );
}

export default function SafetyAlertsPage() {
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = [
    can('safety_alerts.view') && ['keywords', 'Flagged Keywords'],
    can('concern_detection.view') && ['self-harm', 'Self-Harm Detection'],
    can('safety_alerts.view') && ['alerting', 'Alerting'],
  ].filter(Boolean);
  const wanted = params.get('tab');
  const tab = tabs.some(([key]) => key === wanted) ? wanted : tabs[0]?.[0];

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Safety Alerts">Which words are flagged, and who hears about urgent alerts</PageHeader>
      <p className="mb-4 px-4 py-3 rounded-lg text-sm bg-slate-50 text-slate-700 border border-slate-200">
        ClassHawk can miss things. No alert does not mean a student is safe. If someone may be in danger now, call 911 and follow your crisis procedures.
      </p>
      <Tabs tabs={tabs} value={tab} onChange={key => setParams({ tab: key }, { replace: true })} />

      {tab === 'keywords' && <FlaggedKeywordsTab />}
      {tab === 'self-harm' && <ConcernDetection />}
      {tab === 'alerting' && <><SchoolAlerts /><AlertingTab /></>}
    </div>
  );
}
