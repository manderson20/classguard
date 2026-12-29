import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { LevelBadge, StatusBadge } from '../../components/AiChatBadges';

const PAGE = 50;

function ChatsTab({ services }) {
  const { can } = useAuth();
  const [filters, setFilters] = useState({ status: 'new', audience: '', service: '', person: '' });
  const [page, setPage] = useState(0);
  const set = (name) => (e) => { setFilters(f => ({ ...f, [name]: e.target.value })); setPage(0); };

  const { data, isLoading, error } = useQuery({
    queryKey: ['ai-chats', filters, page],
    queryFn: () => {
      const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v));
      params.set('limit', PAGE);
      params.set('offset', page * PAGE);
      return api.get(`/ai-chats?${params}`);
    },
    refetchInterval: 30_000,
  });
  const chats = data?.chats || [];
  const total = data?.total || 0;
  const both  = can('ai_chats.view') && can('ai_chats_staff.view');

  return (
    <>
      <div className="flex flex-wrap gap-3 mb-4">
        <select className="input !w-auto" aria-label="Status" value={filters.status} onChange={set('status')}>
          <option value="new">Waiting for review</option>
          <option value="flagged">All flagged</option>
          <option value="follow_up">Following up</option>
          <option value="resolved">Resolved</option>
          <option value="no_concern">No concern</option>
          <option value="">All chats</option>
        </select>
        {both && (
          <select className="input !w-auto" aria-label="Students or staff" value={filters.audience} onChange={set('audience')}>
            <option value="">Students and staff</option>
            <option value="student">Students</option>
            <option value="staff">Staff</option>
          </select>
        )}
        <select className="input !w-auto" aria-label="Service" value={filters.service} onChange={set('service')}>
          <option value="">All services</option>
          {services.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <input className="input !w-56" placeholder="Name or email" value={filters.person} onChange={set('person')} />
      </div>

      <div className="card overflow-x-auto">
        {isLoading ? <div className="p-6 text-slate-400 text-sm">Loading…</div>
          : error ? <div className="p-6 text-red-600 text-sm">{error.message}</div>
          : !chats.length ? (
            <div className="p-12 text-center text-slate-400 text-sm">
              {filters.status === 'new' ? 'Nothing is waiting for review.' : 'No chats match these filters.'}
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-100">
                <tr>{['Person', 'Service', 'Flagged for', 'Status', 'Messages', 'Last message', ''].map(h => (
                  <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">{h}</th>
                ))}</tr>
              </thead>
              <tbody className="divide-y divide-slate-50">
                {chats.map(c => (
                  <tr key={c.id} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <div className="font-medium text-slate-700">{c.person}{c.audience === 'staff' && <span className="ml-2 text-xs text-slate-400">Staff</span>}</div>
                      <div className="text-xs text-slate-400">{c.email}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{c.service}</td>
                    <td className="px-4 py-3"><LevelBadge level={c.level} /> <span className="text-slate-600">{c.category}</span></td>
                    <td className="px-4 py-3"><StatusBadge status={c.status} /></td>
                    <td className="px-4 py-3 text-slate-500">{c.turns}</td>
                    <td className="px-4 py-3 text-xs text-slate-400 whitespace-nowrap">{new Date(c.last_at).toLocaleString()}</td>
                    <td className="px-4 py-3 text-right"><Link className="text-primary-600 hover:underline" to={`/admin/ai-chats/${c.id}`}>Open</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
      </div>
      {total > PAGE && (
        <div className="flex items-center gap-3 mt-3 text-sm text-slate-500">
          <button className="btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage(p => p - 1)}>Newer</button>
          <span>{page * PAGE + 1} to {Math.min((page + 1) * PAGE, total)} of {total}</span>
          <button className="btn-secondary btn-sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(p => p + 1)}>Older</button>
        </div>
      )}
      <p className="text-xs text-slate-400 mt-3">
        Opening a chat is recorded in the Device View Audit. Your own chats aren&apos;t listed.
      </p>
    </>
  );
}

function ServicesTab({ services }) {
  return (
    <div className="card overflow-x-auto max-w-3xl">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 border-b border-slate-100">
          <tr>{['Service', 'What is recorded', 'Last 7 days', 'Last message'].map(h => (
            <th key={h} className="px-4 py-3 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">{h}</th>
          ))}</tr>
        </thead>
        <tbody className="divide-y divide-slate-50">
          {services.map(s => (
            <tr key={s.key}>
              <td className="px-4 py-3 font-medium text-slate-700">{s.label}</td>
              <td className="px-4 py-3 text-slate-600">{s.replies ? 'Messages and replies' : 'Messages only'}</td>
              <td className="px-4 py-3 text-slate-600">
                {s.prompts} message{s.prompts === 1 ? '' : 's'}
                {s.problem && <div className="text-xs text-amber-700">{s.missing} without a reply. The site may have changed.</div>}
              </td>
              <td className="px-4 py-3 text-xs text-slate-400">{s.last_at ? new Date(s.last_at).toLocaleString() : 'Never'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="text-xs text-slate-400 p-4 border-t border-slate-100">
        Only typed messages in school-managed Chrome are read. Pictures, voice chats, uploaded files, AI apps, other
        browsers and other AI sites are not.
      </p>
    </div>
  );
}

const NOTICE = {
  record_students: 'Students and families have been told that AI chats in school-managed Chrome are recorded and may be reviewed, and this follows district policy.',
  record_staff: 'Staff have been told in writing that AI chats in school-managed Chrome are recorded and may be reviewed, including on personal AI accounts, and this follows district policy.',
};

function RecordSwitch({ name, label, on, disabled, onChange }) {
  const [asking, setAsking] = useState(false);
  const [told, setTold] = useState(false);
  const close = () => { setAsking(false); setTold(false); };

  return (
    <div className="py-4 border-b border-slate-100">
      <div className="flex items-center justify-between gap-4">
        <div>
          <div className="text-sm font-medium text-slate-800">{label}</div>
          <div className="text-xs text-slate-500">{on ? 'On. A short notice is shown on AI sites.' : 'Off. Nothing is recorded.'}</div>
        </div>
        <button type="button" disabled={disabled} className={on ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'}
          onClick={() => (on ? onChange({ [name]: false }) : setAsking(true))}>
          {on ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      {asking && !on && (
        <div className="mt-3 p-3 rounded-lg bg-amber-50 border border-amber-200 text-sm text-amber-900">
          <label className="flex gap-2 items-start">
            <input type="checkbox" className="mt-1" checked={told} onChange={e => setTold(e.target.checked)} />
            <span>{NOTICE[name]}</span>
          </label>
          <p className="text-xs mt-2">ClassGuard keeps your name and the time with this change.</p>
          <div className="flex gap-2 mt-3">
            <button type="button" className="btn-primary btn-sm" disabled={!told || disabled}
              onClick={() => { onChange({ [name]: true, notice_confirmed: true }); close(); }}>Start recording</button>
            <button type="button" className="btn-secondary btn-sm" onClick={close}>Cancel</button>
          </div>
        </div>
      )}
    </div>
  );
}

const CHANGE_LABELS = {
  record_students: v => `Student recording turned ${v ? 'on' : 'off'}`,
  record_staff: v => `Staff recording turned ${v ? 'on' : 'off'}`,
  keep_days: v => `Ordinary chats kept ${v} days`,
  keep_flagged_days: v => `Flagged chats kept ${v} days`,
  alert_emails_students: () => 'Student alert emails changed',
  alert_emails_staff: () => 'Staff alert emails changed',
};

function SettingsForm({ saved }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const canEdit = can('ai_chat_settings.edit');
  const [form, setForm] = useState({
    alert_emails_students: saved.alert_emails_students, alert_emails_staff: saved.alert_emails_staff,
    keep_days: String(saved.keep_days), keep_flagged_days: String(saved.keep_flagged_days),
  });
  const save = useMutation({
    mutationFn: (body) => api.put('/ai-chats/settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['ai-chat-settings'] });
      qc.invalidateQueries({ queryKey: ['ai-chat-services'] });
    },
  });
  const field = (name) => ({ value: form[name], disabled: !canEdit, onChange: e => setForm(f => ({ ...f, [name]: e.target.value })) });

  return (
    <div className="max-w-2xl space-y-5">
      <div className="card px-6 py-2">
        <RecordSwitch name="record_students" label="Record student AI chats" on={saved.record_students} disabled={!canEdit || save.isPending} onChange={save.mutate} />
        <RecordSwitch name="record_staff" label="Record staff AI chats" on={saved.record_staff} disabled={!canEdit || save.isPending} onChange={save.mutate} />
        <p className="text-xs text-slate-500 py-3">
          Devices pick up a change within about a minute. Turning recording off keeps the chats already recorded until
          their time is up. Whether students can open an AI site at all is still set in their policy.
        </p>
      </div>

      <form className="card p-6 space-y-4" onSubmit={e => {
        e.preventDefault();
        save.mutate({ ...form, keep_days: Number(form.keep_days), keep_flagged_days: Number(form.keep_flagged_days) });
      }}>
        <h2 className="text-sm font-semibold text-slate-700">Who gets emails</h2>
        <p className="text-xs text-slate-500">
          Urgent chats send an email right away, and each morning there&apos;s a reminder if anything is still waiting. Emails
          never include a name or what was typed. Separate addresses with commas. Email is set up under Settings.
        </p>
        <label className="block text-xs font-medium text-slate-600">Student chats
          <input className="input mt-1" placeholder="counselor@example.org" {...field('alert_emails_students')} />
        </label>
        <label className="block text-xs font-medium text-slate-600">Staff chats
          <input className="input mt-1" placeholder="hr@example.org" {...field('alert_emails_staff')} />
        </label>

        <h2 className="text-sm font-semibold text-slate-700 pt-2">How long chats are kept</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block text-xs font-medium text-slate-600">Ordinary chats (days)
            <input type="number" min="1" max="3650" required className="input mt-1" {...field('keep_days')} />
          </label>
          <label className="block text-xs font-medium text-slate-600">Flagged chats, after they&apos;re resolved (days)
            <input type="number" min="1" max="3650" required className="input mt-1" {...field('keep_flagged_days')} />
          </label>
        </div>
        <p className="text-xs text-slate-500">
          Flagged chats that are waiting for review or being followed up are kept until someone finishes with them.
        </p>
        {save.error && <p className="text-sm text-red-600">{save.error.message}</p>}
        {canEdit && <button className="btn-primary" disabled={save.isPending}>{save.isSuccess ? 'Saved' : 'Save'}</button>}
      </form>

      {saved.history.length > 0 && (
        <div className="card p-6">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Recent changes</h2>
          <ul className="text-sm text-slate-600 space-y-1">
            {saved.history.map(h => (
              <li key={h.at}>
                <span className="text-xs text-slate-400">{new Date(h.at).toLocaleString()}</span> {h.by}:{' '}
                {Object.entries(h.changes).filter(([k]) => CHANGE_LABELS[k]).map(([k, v]) => CHANGE_LABELS[k](v)).join(', ')}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function SettingsTab() {
  const { data, error } = useQuery({ queryKey: ['ai-chat-settings'], queryFn: () => api.get('/ai-chats/settings') });
  if (error) return <p className="text-sm text-red-600">{error.message}</p>;
  return data ? <SettingsForm saved={data} /> : <p className="text-sm text-slate-400">Loading…</p>;
}

export default function AiChatsPage() {
  const { can } = useAuth();
  const canRead = can('ai_chats.view') || can('ai_chats_staff.view');
  const tabs = [
    canRead && ['chats', 'Chats'],
    ['services', 'Services'],
    can('ai_chat_settings.view') && ['settings', 'Settings'],
  ].filter(Boolean);
  const [tab, setTab] = useState(tabs[0][0]);

  const { data } = useQuery({ queryKey: ['ai-chat-services'], queryFn: () => api.get('/ai-chats/services') });
  const services = data?.services || [];
  const problems = services.filter(s => s.problem);
  const recording = data && [data.record_students && 'students', data.record_staff && 'staff'].filter(Boolean);

  return (
    <div className="p-6">
      <div className="mb-5">
        <h1 className="text-2xl font-bold text-slate-900">AI Chats</h1>
        <p className="text-slate-500 text-sm mt-0.5">
          What people type into AI websites in school-managed Chrome, checked for concerning words and phrases.
        </p>
      </div>

      {recording && (
        <div className={`mb-4 px-4 py-2 rounded-lg text-sm ${recording.length ? 'bg-slate-100 text-slate-700' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>
          {recording.length ? `Recording is on for ${recording.join(' and ')}.` : 'Recording is off. Nothing new is being recorded.'}
        </div>
      )}
      {problems.length > 0 && (
        <div className="mb-4 px-4 py-2 rounded-lg text-sm bg-amber-50 text-amber-900 border border-amber-200">
          Replies from {problems.map(s => s.label).join(' and ')} aren&apos;t being read. The site may have changed its design.
          Messages people type are still recorded and checked.
        </div>
      )}

      <div className="flex gap-1 border-b border-slate-200 mb-5">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'chats' && <ChatsTab services={services} />}
      {tab === 'services' && <ServicesTab services={services} />}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}
