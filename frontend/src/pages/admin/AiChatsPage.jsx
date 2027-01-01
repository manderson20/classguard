import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { LevelBadge, StatusBadge } from '../../components/AiChatBadges';
import InstructionsLink from '../../components/InstructionsLink';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import Pager from '../../components/page/Pager';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';

const PAGE = 50;

function ChatsTab({ services }) {
  const { canHere } = useAuth();
  const navigate = useNavigate();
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
  const both  = canHere('ai_chats.view') && canHere('ai_chats_staff.view');

  return (
    <>
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 sm:gap-3 mb-4">
        <select className="input sm:w-auto!" aria-label="Status" value={filters.status} onChange={set('status')}>
          <option value="new">Waiting for Review</option>
          <option value="flagged">All Flagged</option>
          <option value="follow_up">Following Up</option>
          <option value="resolved">Resolved</option>
          <option value="no_concern">No Concern</option>
          <option value="">All Chats</option>
        </select>
        {both && (
          <select className="input sm:w-auto!" aria-label="Students or staff" value={filters.audience} onChange={set('audience')}>
            <option value="">Students and Staff</option>
            <option value="student">Students</option>
            <option value="staff">Staff</option>
          </select>
        )}
        <select className="input sm:w-auto!" aria-label="Service" value={filters.service} onChange={set('service')}>
          <option value="">All Services</option>
          {services.map(s => <option key={s.key} value={s.key}>{s.label}</option>)}
        </select>
        <input type="search" className="input sm:w-56!" placeholder="Name or Email" aria-label="Name or email" value={filters.person} onChange={set('person')} />
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Person</th><th>Service</th><th>Flagged For</th><th>Status</th><th>Messages</th><th>Last Message</th></tr></thead>
          <tbody>
            {!chats.length && !error && (
              <EmptyRow loading={isLoading} columns={6}>{filters.status === 'new' ? 'Nothing is waiting for review.' : 'No chats match these filters.'}</EmptyRow>
            )}
            {chats.map(c => (
              <tr key={c.id} className="cursor-pointer" onClick={() => navigate(`/admin/ai-chats/${c.id}`)}>
                <td>
                  <Link className="font-semibold text-primary-700 hover:underline" to={`/admin/ai-chats/${c.id}`} onClick={e => e.stopPropagation()}>{c.person}</Link>
                  {c.audience === 'staff' && <span className="ml-2 text-xs text-slate-500">Staff</span>}
                  <span className="block text-xs text-slate-500 break-all">{c.email}</span>
                </td>
                <td>{c.service}</td>
                <td>{c.level && <><LevelBadge level={c.level} /> <span className="block text-slate-600">{c.category}</span></>}</td>
                <td><StatusBadge status={c.status} /></td>
                <td data-label="Messages">{c.turns}</td>
                <td className="whitespace-nowrap" data-label="Last Message">{new Date(c.last_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page + 1} pages={Math.ceil(total / PAGE)} onChange={p => setPage(p - 1)} />
      <p className="text-xs text-slate-500 mt-3">
        Opening a chat is recorded in the Device View Audit. Your own chats aren&apos;t listed.
      </p>
    </>
  );
}

function ServicesTab({ services }) {
  return (
    <>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Service</th><th>What Is Recorded</th><th>Last 7 Days</th><th>Last Message</th></tr></thead>
          <tbody>
            {services.map(s => (
              <tr key={s.key}>
                <td className="font-semibold text-slate-900">{s.label}</td>
                <td>{s.replies ? 'Messages and replies' : 'Messages only'}</td>
                <td data-label="Last 7 Days">
                  {s.prompts} message{s.prompts === 1 ? '' : 's'}
                  {s.problem && <span className="block"><Status kind="warn">{s.missing} without a reply</Status></span>}
                </td>
                <td className="whitespace-nowrap" data-label="Last Message">{s.last_at ? new Date(s.last_at).toLocaleString() : 'Never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-500 mt-3">
        Only typed messages in school-managed Chrome are read. <InstructionsLink to="ai-chats" />
      </p>
    </>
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
          <div className="text-sm text-slate-500 mt-0.5">{on ? <><Status kind="good">On</Status>. A short notice is shown on AI sites.</> : <><Status kind="off">Off</Status>. Nothing is recorded.</>}</div>
        </div>
        <button type="button" disabled={disabled} className={on ? 'btn-secondary btn-sm' : 'btn-primary btn-sm'}
          onClick={() => (on ? onChange({ [name]: false }) : setAsking(true))}>
          {on ? 'Turn Off' : 'Turn On'}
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
              onClick={() => { onChange({ [name]: true, notice_confirmed: true }); close(); }}>Start Recording</button>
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
      <div className="card px-4 sm:px-6 py-2">
        <RecordSwitch name="record_students" label="Record Student AI Chats" on={saved.record_students} disabled={!canEdit || save.isPending} onChange={save.mutate} />
        <RecordSwitch name="record_staff" label="Record Staff AI Chats" on={saved.record_staff} disabled={!canEdit || save.isPending} onChange={save.mutate} />
        <p className="text-sm text-slate-500 py-3">
          Turning recording off keeps chats already recorded. A student's policy still decides which AI sites open.
        </p>
      </div>

      <form className="card p-4 sm:p-6 space-y-4" onSubmit={e => {
        e.preventDefault();
        save.mutate({ ...form, keep_days: Number(form.keep_days), keep_flagged_days: Number(form.keep_flagged_days) });
      }}>
        <h2 className="font-semibold text-slate-900">Who Gets Emails</h2>
        <p className="text-sm text-slate-500">
          Urgent chats send an email right away. Separate addresses with commas. <InstructionsLink to="ai-chats" />
        </p>
        <label className="block text-sm font-medium text-slate-700">Student Chats
          <input className="input mt-1" placeholder="counselor@example.org" {...field('alert_emails_students')} />
        </label>
        <label className="block text-sm font-medium text-slate-700">Staff Chats
          <input className="input mt-1" placeholder="hr@example.org" {...field('alert_emails_staff')} />
        </label>

        <h2 className="font-semibold text-slate-900 pt-2">How Long Chats Are Kept</h2>
        <div className="grid sm:grid-cols-2 gap-4">
          <label className="block text-sm font-medium text-slate-700">Ordinary Chats (Days)
            <input type="number" min="1" max="3650" required className="input mt-1" {...field('keep_days')} />
          </label>
          <label className="block text-sm font-medium text-slate-700">Flagged chats, after they&apos;re resolved (days)
            <input type="number" min="1" max="3650" required className="input mt-1" {...field('keep_flagged_days')} />
          </label>
        </div>
        <p className="text-sm text-slate-500">
          Flagged chats that are waiting for review or being followed up are kept until someone finishes with them.
        </p>
        {save.error && <p className="text-sm text-red-600">{save.error.message}</p>}
        {canEdit && <button className="btn-primary" disabled={save.isPending}>{save.isSuccess ? 'Saved' : 'Save'}</button>}
      </form>

      {saved.history.length > 0 && (
        <div className="card p-4 sm:p-6">
          <h2 className="font-semibold text-slate-900 mb-2">Recent Changes</h2>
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
  const { can, canHere } = useAuth();
  const canRead = canHere('ai_chats.view') || canHere('ai_chats_staff.view');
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
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="AI Chats">
        AI chats in school-managed Chrome, checked for concerning words.
      </PageHeader>

      {recording && (
        <p className="text-sm mb-4">
          {recording.length ? <Status kind="good">Recording is on for {recording.join(' and ')}.</Status>
            : <Status kind="warn">Recording is off. Nothing new is being recorded.</Status>}
        </p>
      )}
      {problems.length > 0 && (
        <div className="mb-4 px-4 py-3 rounded-lg text-sm bg-amber-50 text-amber-900 border border-amber-200">
          Replies from {problems.map(s => s.label).join(' and ')} aren&apos;t being read. The site may have changed its design.
          Messages people type are still recorded and checked.
        </div>
      )}

      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}

      {tab === 'chats' && <ChatsTab services={services} />}
      {tab === 'services' && <ServicesTab services={services} />}
      {tab === 'settings' && <SettingsTab />}
    </div>
  );
}
