import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

function Section({ title, children }) {
  return (
    <div className="card p-6 mb-5">
      <h2 className="text-sm font-semibold text-slate-700 mb-4">{title}</h2>
      {children}
    </div>
  );
}

function Field({ label, hint, children }) {
  return (
    <div className="flex items-start gap-4 py-3 border-b border-slate-50 last:border-0">
      <div className="flex-1">
        <div className="text-sm font-medium text-slate-800">{label}</div>
        {hint && <div className="text-xs text-slate-400 mt-0.5">{hint}</div>}
      </div>
      <div className="flex-shrink-0 w-64">{children}</div>
    </div>
  );
}

const KEYWORD_CATEGORIES = [
  'self_harm', 'violence', 'weapons', 'hate_speech', 'drugs_alcohol', 'adult', 'gambling', 'proxy_vpn', 'profanity', 'other',
];

function FlaggedKeywordsTab() {
  const qc = useQueryClient();
  const [newKeyword, setNewKeyword]   = useState('');
  const [newCategory, setNewCategory] = useState('profanity');

  const { data: keywords = [], isLoading } = useQuery({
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

  return (
    <Section title="Flagged Keywords">
      <p className="text-sm text-slate-600 mb-4">
        The Chrome extension scans visible page text for these terms entirely on-device (never sends page
        content to the server) — a match captures a screenshot for review. Add region- or context-specific
        terms here; this list lives only in your own database, not in the public ClassGuard source.
      </p>

      <div className="flex items-center gap-2 mb-4">
        <input
          className="input flex-1"
          placeholder="Add a keyword or short phrase…"
          value={newKeyword}
          onChange={e => setNewKeyword(e.target.value)}
        />
        <select className="input w-44" value={newCategory} onChange={e => setNewCategory(e.target.value)}>
          {KEYWORD_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
        </select>
        <button
          className="btn-primary"
          disabled={!newKeyword.trim() || add.isPending}
          onClick={() => add.mutate()}
        >
          Add
        </button>
      </div>

      {isLoading ? (
        <div className="text-slate-400 text-sm">Loading…</div>
      ) : keywords.length === 0 ? (
        <div className="text-slate-400 text-sm">No keywords configured yet.</div>
      ) : (
        <div className="border border-slate-100 rounded-lg divide-y divide-slate-50 max-h-80 overflow-y-auto">
          {keywords.map(k => (
            <div key={k.id} className={`flex items-center gap-3 px-3 py-2 text-sm ${!k.is_active ? 'opacity-40' : ''}`}>
              <span className="font-mono flex-1 truncate">{k.keyword}</span>
              <span className="text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded">{k.category}</span>
              <button
                className="text-xs text-primary-600 hover:underline w-20 text-right"
                onClick={() => toggle.mutate({ id: k.id, is_active: !k.is_active })}
              >
                {k.is_active ? 'Disable' : 'Enable'}
              </button>
              <button
                className="text-xs text-red-500 hover:underline"
                onClick={() => remove.mutate(k.id)}
              >
                Delete
              </button>
            </div>
          ))}
        </div>
      )}
    </Section>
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
        These people hear about urgent flagged pages (a risk score of 85 or more) and filter bypass: right away for
        students whose school has nobody above, and after the wait for the others. They also hear about internet outages.
        Less serious matches only appear under Screenshots. Email needs a mail server under
        Settings &gt; Communications.
      </p>
      {recipientsLoading ? <div className="text-slate-400 text-sm">Loading…</div> : (
        <>
          <Field label="Email Addresses" hint="Separate addresses with commas.">
            <input className="input" value={recipients} onChange={e => setRecipients(e.target.value)} aria-label="Email addresses of the district list" placeholder="safety@example.org, admin@example.org" />
          </Field>

          <div className="flex items-center gap-3 mt-4">
            <button className="btn-primary" onClick={() => save.mutate()}>Save</button>
            <button className="btn-secondary" disabled={sendTest.isPending} onClick={() => { setTestResult(null); sendTest.mutate(); }}>
              {sendTest.isPending ? 'Sending…' : 'Send test alert'}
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
  { key: 'penalty_box',   label: 'Penalty Box Requests', page: 'Penalty Box requests' },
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
        {mayEdit && <button className="text-sm text-primary-600 hover:underline" onClick={() => setDraft([...people, { ...NEW_PERSON }])}>Add Person</button>}
      </div>
      {!people.length && <p className="text-sm text-slate-500">Nobody yet. Alerts go to the district list right away.</p>}
      {people.map((p, i) => (
        <div key={i} className="py-1.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <input className="input flex-1 min-w-[12rem]" type="email" value={p.email} readOnly={!mayEdit} placeholder="counselor@example.org"
              aria-label="Email address" onChange={e => edit(i, { email: e.target.value, name: null, cannot_open: [] })} />
            {KINDS.map(k => (
              <label key={k.key} className="flex items-center gap-1.5 text-sm text-slate-700 whitespace-nowrap">
                <input type="checkbox" checked={p[k.key]} disabled={!mayEdit} onChange={e => edit(i, { [k.key]: e.target.checked })} />
                {k.label}
              </label>
            ))}
            {mayEdit && <button className="text-sm text-red-600 hover:underline" aria-label={`Remove ${p.email || 'this person'}`}
              onClick={() => { save.reset(); setDraft(people.filter((_, n) => n !== i)); }}>Remove</button>}
          </div>
          {p.cannot_open.length > 0 && (
            <p className="text-xs text-amber-700 mt-1">
              Gets the email but can&rsquo;t open {KINDS.filter(k => p.cannot_open.includes(k.key)).map(k => k.page).join(', ')} in ClassGuard.{' '}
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
          The district list hears
          <select className="input w-auto" value={data.delay_minutes} disabled={!mayEdit || delay.isPending} onChange={e => delay.mutate(Number(e.target.value))}>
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

const TABS = ['Flagged Keywords', 'Alerting'];

export default function SafetyAlertsPage() {
  const [tab, setTab] = useState(useSearchParams()[0].get('tab') === 'alerting' ? 'Alerting' : 'Flagged Keywords');

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900">Safety Alerts</h1>
        <p className="text-slate-500 text-sm mt-0.5">Which words are flagged, and who hears about urgent alerts</p>
      </div>

      <div className="flex gap-1 border-b border-slate-200 mb-5">
        {TABS.map(t => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-4 py-2 text-sm font-medium rounded-t-lg transition-colors
              ${tab === t
                ? 'bg-white border border-b-white border-slate-200 text-primary-700 -mb-px'
                : 'text-slate-500 hover:text-slate-700'}`}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Flagged Keywords' && <FlaggedKeywordsTab />}
      {tab === 'Alerting' && <><SchoolAlerts /><AlertingTab /></>}
    </div>
  );
}
