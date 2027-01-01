import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { clockTime } from '../../lib/classes';
import { hostOf, nameOf } from '../../lib/live';
import AuthedImage from '../AuthedImage';
import Modal from '../Modal';
import { Conversation } from './ChatWindow';

const Empty = ({ children }) => <p className="card p-10 text-center text-slate-600">{children}</p>;
const Problem = ({ error }) => <p role="alert" className="card p-6 text-rose-700 text-sm">{error.message}</p>;

// --- Timelines: which site each student was on, minute by minute ---------------------
const COLORS = ['#2563eb', '#0d9488', '#d97706', '#7c3aed', '#0891b2', '#4d7c0f'];
const OTHER = '#94a3b8', BLOCKED = '#e11d48';

export function TimelinesTab({ classId, members, onHistory }) {
  const { data, error } = useQuery({ queryKey: ['class-timelines', classId], queryFn: () => api.get(`/classes/${classId}/timelines`), refetchInterval: 30_000 });
  if (error) return <Problem error={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  const all = Object.values(data.students).flat();
  if (!all.length) return <Empty>No websites yet in this class.</Empty>;
  const from = new Date(data.from).getTime();
  const to = Math.max(from + 60_000, ...all.map(v => v.to));
  const time = new Map();
  for (const v of all) if (!v.blocked) time.set(v.site, (time.get(v.site) || 0) + v.to - v.from);
  const top = [...time].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, COLORS.length).map(([site]) => site);
  const colorOf = v => (v.blocked ? BLOCKED : COLORS[top.indexOf(v.site)] || OTHER);
  const key = (color, text) => <span key={text} className="flex items-center gap-1.5"><i className="w-3 h-3 rounded-sm" style={{ background: color }} />{text}</span>;
  return (
    <div className="card p-5">
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-700 mb-4">{top.map((site, i) => key(COLORS[i], site))}{key(OTHER, 'Other websites')}{key(BLOCKED, 'Blocked')}</div>
      <div className="flex justify-between text-xs text-slate-500 pl-44 mb-1"><span>{clockTime(from)}</span><span>{clockTime(to)}</span></div>
      <ul className="space-y-1.5">
        {members.map(m => (
          <li key={m.id} className="flex items-center gap-4">
            <button className="w-40 flex-shrink-0 text-left text-sm font-medium text-slate-800 hover:text-primary-700 hover:underline truncate" title={`What ${nameOf(m)} did in this class`} onClick={() => onHistory(m)}>{nameOf(m)}</button>
            <div className="relative flex-1 h-5 bg-slate-100 rounded overflow-hidden">
              {(data.students[m.id] || []).map(v => (
                <i key={v.from} className="absolute inset-y-0 border-r border-white" title={`${v.site}${v.blocked ? ' (blocked)' : ''}, ${clockTime(v.from)} to ${clockTime(v.to)}`}
                  style={{ left: `${(v.from - from) / (to - from) * 100}%`, width: `max(4px, ${(v.to - v.from) / (to - from) * 100}%)`, background: colorOf(v) }} />
              ))}
            </div>
          </li>
        ))}
      </ul>
      <p className="text-xs text-slate-500 mt-4">Choose a student to see every page. Point at a bar to see the website and the time.</p>
    </div>
  );
}

// --- Screenshots taken during this class ---------------------------------------------
export function ScreenshotsTab({ classId, lesson }) {
  const [open, setOpen] = useState(null);
  const { data, error } = useQuery({
    queryKey: ['class-screenshots', classId, lesson.id], refetchInterval: 15_000,
    queryFn: () => api.get(`/extension/screenshots?${new URLSearchParams({ class_id: classId, from: lesson.started_at, limit: 100 })}`),
  });
  if (error) return <Problem error={error} />;
  if (!data) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!data.length) return <Empty>No screenshots in this class yet. Take one from a student’s menu on Screens.</Empty>;
  const image = s => `/api/v1/extension/screenshots/${s.id}/image`;
  return (
    <>
      <ul className="grid gap-4 grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]">
        {data.map(s => (
          <li key={s.id}>
            <button className="card overflow-hidden w-full text-left hover:border-primary-600" onClick={() => setOpen(s)}>
              <span className="block aspect-video bg-slate-100 overflow-hidden"><AuthedImage src={image(s)} alt="" className="w-full h-full object-cover object-top" /></span>
              <span className="block px-3 py-2 text-xs text-slate-600"><b className="block text-sm text-slate-900">{s.student_name || s.student_email}</b>{clockTime(s.created_at)}, {hostOf(s.url)}</span>
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <Modal wide title={`${open.student_name || open.student_email}, ${clockTime(open.created_at)}`} onClose={() => setOpen(null)}>
          <AuthedImage src={image(open)} alt={`Screen of ${open.student_name || open.student_email}`} className="w-full" />
          <p className="text-xs text-slate-600 mt-2 break-all">{open.url}</p>
        </Modal>
      )}
    </>
  );
}

// --- Conversations with students of this class ----------------------------------------
export function ChatTab({ classId, chatOn, socket, selfId }) {
  const [picked, setPicked] = useState(null);
  const { data: threads = [], isLoading, error } = useQuery({ queryKey: ['class-chats', classId], queryFn: () => api.get(`/chat/threads?class_id=${classId}`), refetchInterval: 15_000 });
  if (error) return <Problem error={error} />;
  if (isLoading) return <p className="text-sm text-slate-500">Loading…</p>;
  const open = threads.some(t => t.id === picked) ? picked : threads[0]?.id;
  return (
    <>
      {!chatOn && <p className="text-sm text-slate-700 mb-3">Student chat is off: students can read your messages, but can’t write back.</p>}
      {!threads.length ? <Empty>No conversations yet. Select students on Screens and choose Message.</Empty> : (
        <div className="card grid md:grid-cols-[18rem_1fr] h-[32rem] overflow-hidden">
          <ul className="overflow-y-auto border-r border-slate-100">
            {threads.map(t => (
              <li key={t.id}>
                <button onClick={() => setPicked(t.id)} aria-current={t.id === open} className={`w-full text-left px-4 py-3 text-sm border-b border-slate-100 ${t.id === open ? 'bg-primary-50' : 'hover:bg-slate-50'}`}>
                  <span className="flex items-center gap-2"><b className="truncate text-slate-900">{t.name || (t.names || []).join(', ')}</b>{t.unread_count > 0 && <span className="ml-auto badge-blue" aria-label={`${t.unread_count} unread`}>{t.unread_count}</span>}</span>
                  <span className="block truncate text-slate-600">{t.last_message || 'No messages yet'}</span>
                </button>
              </li>
            ))}
          </ul>
          <Conversation key={open} threadId={open} socket={socket} selfId={selfId} />
        </div>
      )}
    </>
  );
}
