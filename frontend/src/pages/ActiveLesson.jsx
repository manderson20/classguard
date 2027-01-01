import { useState, useEffect, useRef } from 'react';
import { useParams, Link, useNavigate } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { blockReason } from '../lib/blockReason';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import Avatar from '../components/Avatar';
import { TraceContent } from '../components/WhyBlockedTrace';
import LiveViewModal from '../components/LiveViewModal';
import BlockAppsPanel from '../components/BlockAppsPanel';
import useLiveFrames, { frameAgeMs } from '../lib/useLiveFrames';
import StartLessonModal from '../components/StartLessonModal';
import { Icon as MdiIcon } from '@mdi/react';
import {
  mdiEyeOutline, mdiTarget, mdiPresentationPlay, mdiChatOutline,
  mdiShieldLockOutline, mdiAccountQuestionOutline, mdiViewGridOutline,
  mdiMonitorShare, mdiMonitorOff, mdiStopCircleOutline,
  mdiLockOutline, mdiLockOpenVariantOutline, mdiCancel,
} from '@mdi/js';

// Neutral toolbar button for the live-class top bar — translucent on the
// dark bar, with color reserved for state accents and destructive actions.
function ToolbarButton({ icon, label, onClick, disabled, title, accent = null }) {
  const accentClass =
    accent === 'red'       ? 'bg-red-600/90 hover:bg-red-600' :
    accent === 'red-pulse' ? 'bg-red-600/90 hover:bg-red-600 animate-pulse' :
    accent === 'emerald'   ? 'bg-emerald-600/80 hover:bg-emerald-600' :
    'bg-white/10 hover:bg-white/20';
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title || label}
      className={`flex items-center gap-1.5 text-xs font-medium text-white rounded-lg px-2.5 py-1.5
                  transition-colors disabled:opacity-40 ${accentClass}`}
    >
      <MdiIcon path={icon} size="1.1em" className="flex-shrink-0" />
      <span className="whitespace-nowrap">{label}</span>
    </button>
  );
}

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch { return url; }
}

// Session-scoped history panel — strictly the active lesson session's own
// rows (lesson_session_id filter), not all-time history, per explicit user
// requirement: a teacher reviewing "what did this student do during class"
// should never see activity from outside the lesson.
function SessionHistoryPanel({ studentId, lesson, limit = 25, live = false, className = 'mt-2 pt-2 border-t border-slate-100 max-h-40' }) {
  const [whyDomain, setWhyDomain] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['session-history', studentId, lesson.id, limit],
    queryFn:  () => {
      const p = new URLSearchParams({
        student_id:        studentId,
        lesson_session_id: lesson.id,
        from:              lesson.started_at,
        limit,
      });
      return api.get(`/extension/browser-history?${p}`);
    },
    refetchInterval: live ? 15_000 : false,
  });

  const rows = data?.results || [];

  return (
    <div className={`${className} overflow-y-auto`}>
      {isLoading ? (
        <div className="text-xs text-slate-400">Loading…</div>
      ) : rows.length === 0 ? (
        <div className="text-xs text-slate-400">No activity yet this session</div>
      ) : (
        <ul className="space-y-1">
          {rows.map(r => (
            <li key={r.id} className="text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-slate-600 truncate">{r.title || hostnameOf(r.url)}</span>
                <span className={r.action === 'blocked' ? 'text-red-600 flex-shrink-0' : 'text-slate-400 flex-shrink-0'}>
                  {new Date(r.visited_at).toLocaleTimeString()}
                </span>
              </div>
              {r.action === 'blocked' && (
                <button
                  onClick={() => setWhyDomain(whyDomain === hostnameOf(r.url) ? null : hostnameOf(r.url))}
                  className="text-red-500 hover:underline"
                >
                  Blocked: {blockReason(r.block_reason) || 'why?'}
                </button>
              )}
              {whyDomain === hostnameOf(r.url) && (
                <div className="mt-1 bg-slate-50 rounded p-2">
                  <TraceContent studentId={studentId} domain={whyDomain} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Class screen thumbnails ("Show Screens"): one downscaled frame per student
// every 5s — a whole class at this cadence is a few hundred KB/s at most.
const SCREEN_INTERVAL_MS    = 5000;
const SCREEN_STALE_AFTER_MS = 20_000;
const SHOW_SCREENS_KEY      = 'cg_show_screens';

// Per-student quick filter-test — runs the same simulator the admin Policy
// Simulator page uses, now teacher-accessible (scoped to students on their
// own roster, enforced server-side).
function TestUrlPanel({ studentId }) {
  const [input, setInput]   = useState('');
  const [domain, setDomain] = useState(null);

  const submit = () => {
    const v = input.trim();
    if (!v) return;
    setDomain(v.replace(/^https?:\/\//, '').split('/')[0]);
  };

  return (
    <div className="mt-2 pt-2 border-t border-slate-100">
      <div className="flex gap-1.5">
        <input autoFocus value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
          placeholder="domain or URL to test…" className="flex-1 text-xs border border-slate-300 rounded-md px-2 py-1" />
        <button onClick={submit} className="text-xs px-2 py-1 rounded-md bg-blue-600 text-white">Test</button>
      </div>
      {domain && (
        <div className="mt-2 bg-slate-50 rounded p-2 max-h-48 overflow-y-auto">
          <TraceContent studentId={studentId} domain={domain} />
        </div>
      )}
    </div>
  );
}

// The API only accepts a Bearer header, not a cookie — a plain <a href>
// to an authenticated route would 401. Same fetch+blob+createObjectURL
// pattern ReportsPage.jsx already uses for PDF downloads.
async function downloadAttachment(messageId, filename) {
  const token = localStorage.getItem('cg_token');
  const res = await fetch(`/api/v1/chat/messages/${messageId}/attachment`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'file';
  a.click();
  URL.revokeObjectURL(url);
}

function ChatPanel({ threadId, onClose, socket, selfId }) {
  const qc = useQueryClient();
  const [input, setInput] = useState('');
  const [attachError, setAttachError] = useState(null);
  const listRef = useRef(null);
  const fileInputRef = useRef(null);

  const { data: thread } = useQuery({
    queryKey: ['chat-thread', threadId],
    queryFn:  () => api.get(`/chat/threads/${threadId}`),
  });

  const { data: messages = [] } = useQuery({
    queryKey: ['chat-messages', threadId],
    queryFn:  () => api.get(`/chat/threads/${threadId}/messages`),
  });

  useEffect(() => {
    api.patch(`/chat/threads/${threadId}/read`).catch(() => {});
  }, [threadId]);

  useEffect(() => {
    if (!socket) return;
    const handler = (data) => {
      if (data.threadId !== threadId) return;
      qc.setQueryData(['chat-messages', threadId], (prev = []) => [...prev, data.message]);
      api.patch(`/chat/threads/${threadId}/read`).catch(() => {});
    };
    socket.on('chat:message', handler);
    return () => socket.off('chat:message', handler);
  }, [socket, threadId, qc]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [messages]);

  const send = useMutation({
    mutationFn: (body) => api.post(`/chat/threads/${threadId}/messages`, { body }),
    onSuccess: (msg) => {
      qc.setQueryData(['chat-messages', threadId], (prev = []) => [...prev, msg]);
      setInput('');
    },
  });

  // 25 MB cap mirrors the backend's own limit (routes/chat.js) — checked
  // here too so a student/teacher on a slow connection gets an immediate
  // error instead of uploading most of an oversized file before the server
  // rejects it.
  const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
  const sendFile = useMutation({
    mutationFn: (file) => {
      const form = new FormData();
      form.append('file', file);
      return api.post(`/chat/threads/${threadId}/messages/attachment`, form);
    },
    onSuccess: (msg) => {
      qc.setQueryData(['chat-messages', threadId], (prev = []) => [...prev, msg]);
      setAttachError(null);
    },
    onError: (e) => setAttachError(e.message || 'Upload failed'),
  });

  const submit = () => {
    const body = input.trim();
    if (!body) return;
    send.mutate(body);
  };

  const onFileChosen = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > MAX_ATTACHMENT_BYTES) {
      setAttachError('File too large (maximum 25 MB)');
      return;
    }
    sendFile.mutate(file);
  };

  const formatBytes = (n) => {
    if (n == null) return '';
    if (n < 1024) return `${n} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  };

  const title = thread?.type === 'group'
    ? (thread.name || 'Group discussion')
    : thread?.members?.find(m => m.role === 'student')?.full_name || 'Conversation';

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-md h-[520px] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
          <div>
            <div className="font-semibold text-sm text-slate-800">{title}</div>
            {thread?.type === 'group' && (
              <div className="text-xs text-slate-400">
                {thread.members?.filter(m => m.role === 'student').map(m => m.full_name).join(', ')}
              </div>
            )}
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
        </div>

        <div ref={listRef} className="flex-1 overflow-y-auto p-3 space-y-2 bg-slate-50">
          {messages.length === 0 && (
            <div className="text-xs text-slate-400 text-center mt-8">No messages yet</div>
          )}
          {messages.map(m => {
            const mine = m.sender_id === selfId;
            const sender = thread?.members?.find(mem => mem.id === m.sender_id);
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div className="max-w-[75%]">
                  {!mine && thread?.type === 'group' && (
                    <div className="text-xs text-slate-400 mb-0.5">{sender?.full_name || '—'}</div>
                  )}
                  <div className={`text-sm px-3 py-1.5 rounded-xl ${mine ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-700'}`}>
                    {m.deleted ? (
                      <em className="text-slate-400">message deleted</em>
                    ) : (
                      <>
                        {m.body && <div>{m.body}</div>}
                        {m.attachment_name && (
                          <button
                            onClick={() => downloadAttachment(m.id, m.attachment_name)}
                            className={`flex items-center gap-1.5 text-xs mt-1 underline ${mine ? 'text-blue-100' : 'text-blue-600'}`}
                          >
                            📎 {m.attachment_name} ({formatBytes(m.attachment_size)})
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {attachError && (
          <div className="px-3 py-1.5 text-xs text-red-600 bg-red-50 border-t border-red-100">{attachError}</div>
        )}
        <div className="flex gap-2 p-3 border-t border-slate-100">
          <input ref={fileInputRef} type="file" onChange={onFileChosen} className="hidden" />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={sendFile.isPending}
            title="Attach a file"
            className="btn btn-sm btn-secondary px-3 disabled:opacity-40"
          >
            📎
          </button>
          <input value={input} onChange={e => setInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submit()}
            placeholder="Type a message…" maxLength={2000}
            className="flex-1 text-sm border border-slate-300 rounded-lg px-3 py-1.5" />
          <button onClick={submit} disabled={send.isPending} className="btn-primary text-sm px-4">Send</button>
        </div>
      </div>
    </div>
  );
}

function LockdownForm({ count, onClose, onStart }) {
  const [targetUrl, setTargetUrl] = useState('');
  const [duration, setDuration]   = useState('');

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-6 py-3 flex items-center gap-3">
      <span className="text-sm text-amber-800 font-medium whitespace-nowrap">🔒 Lock {count} student{count > 1 ? 's' : ''} to —</span>
      <input value={targetUrl} onChange={e => setTargetUrl(e.target.value)}
        placeholder="https://docs.google.com/forms/d/e/…/viewform"
        className="flex-1 max-w-lg text-sm border border-slate-300 rounded-lg px-3 py-1.5" />
      <input value={duration} onChange={e => setDuration(e.target.value)}
        type="number" min="1" placeholder="Minutes (optional)"
        className="w-40 text-sm border border-slate-300 rounded-lg px-3 py-1.5" />
      <button
        onClick={() => onStart(targetUrl.trim(), duration ? parseInt(duration, 10) : null)}
        disabled={!targetUrl.trim()}
        className="btn btn-sm bg-amber-600 text-white hover:bg-amber-700 border-0 disabled:opacity-40 whitespace-nowrap"
      >
        Start Lockdown
      </button>
      <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-sm whitespace-nowrap">Cancel</button>
    </div>
  );
}

function RaisedHandsBanner({ raisedHands, members, onDismiss, onFullScreen }) {
  if (raisedHands.size === 0) return null;
  const entries = [...raisedHands.entries()].sort((a, b) => a[1] - b[1]);
  return (
    <div className="bg-yellow-50 border-b border-yellow-200 px-6 py-2.5 flex items-center gap-2 flex-wrap">
      <span className="text-sm text-yellow-800 font-medium whitespace-nowrap">🖐 Raised hands —</span>
      {entries.map(([studentId]) => {
        const student = members.find(m => m.id === studentId);
        return (
          <div key={studentId} className="flex items-center gap-1.5 bg-white border border-yellow-300 rounded-full pl-1 pr-2 py-1">
            <Avatar photoUrl={student?.photo_url} name={student?.full_name} email={student?.email} className="w-5 h-5 text-[10px]" />
            <button onClick={() => onFullScreen(student)} className="text-xs font-medium text-yellow-900 hover:underline">
              {student?.full_name || 'Unknown student'}
            </button>
            <button onClick={() => onDismiss(studentId)} className="text-yellow-500 hover:text-yellow-700 text-xs ml-1">✕</button>
          </div>
        );
      })}
    </div>
  );
}

function RandomPickerBanner({ picked, onPickAgain, onClose, exhausted }) {
  return (
    <div className="bg-purple-50 border-b border-purple-200 px-6 py-3 flex items-center gap-3">
      <span className="text-sm text-purple-800 font-medium whitespace-nowrap">🎲 Picked —</span>
      {picked ? (
        <div className="flex items-center gap-2">
          <Avatar photoUrl={picked.photo_url} name={picked.full_name} email={picked.email} className="w-6 h-6 text-xs" />
          <span className="font-semibold text-purple-900">{picked.full_name}</span>
        </div>
      ) : (
        <span className="text-sm text-purple-700">No students available</span>
      )}
      {exhausted && (
        <span className="text-xs text-purple-500">(everyone's had a turn — starting over)</span>
      )}
      <button onClick={onPickAgain} className="btn btn-sm bg-purple-600 text-white hover:bg-purple-700 border-0 whitespace-nowrap">
        Pick Again
      </button>
      <button onClick={onClose} className="text-slate-400 hover:text-slate-600 text-sm whitespace-nowrap">Close</button>
    </div>
  );
}

function StudentTile({ student, activity, lesson, selected, onToggleSelect, onRestrict, onRelease, onLock, onUnlock, onOpenTab, onOpenTabUrl, onCloseTab, onFullScreen, lockdownSession, lockdownEventCount, onEndLockdown, showScreen, screenFrame, now, can }) {
  const canControl = can('class_control.edit');
  const [highlight, setHighlight]   = useState(false);
  const [urlInputOpen, setUrlInputOpen] = useState(false);
  const [urlInput, setUrlInput]     = useState('');
  const [historyOpen, setHistoryOpen]   = useState(false);
  const [testUrlOpen, setTestUrlOpen]   = useState(false);
  const prevUrl = useRef(null);

  useEffect(() => {
    if (activity?.url && activity.url !== prevUrl.current) {
      prevUrl.current = activity.url;
      setHighlight(true);
      const t = setTimeout(() => setHighlight(false), 2000);
      return () => clearTimeout(t);
    }
  }, [activity?.url]);

  const hostname = (() => {
    try { return activity?.url ? new URL(activity.url).hostname : null; } catch { return null; }
  })();

  const isRestricted = student.policy_mode === 'penalty_box';
  // Server-side mirror of the lock (GET /classes/:id), updated optimistically
  // by the lock/unlock mutations, so it survives a page reload.
  const locked       = !!student.screen_locked;
  const isBlocked     = activity?.action === 'blocked';
  const isClosed       = activity?.event === 'closed';

  const toggleLock = () => {
    if (locked) onUnlock(student.id);
    else onLock(student.id);
  };

  const submitUrl = () => {
    if (!urlInput.trim()) return;
    onOpenTabUrl(student.id, urlInput.trim());
    setUrlInput('');
    setUrlInputOpen(false);
  };

  return (
    <div className={`card p-4 transition-all ${highlight ? 'ring-2 ring-blue-400' : ''} ${isRestricted ? 'opacity-60' : ''} ${selected ? 'ring-2 ring-blue-500' : ''}`}>
      <div className="flex items-center justify-between mb-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <input type="checkbox" checked={!!selected} onChange={() => onToggleSelect(student.id)}
            className="flex-shrink-0" />
          <Avatar photoUrl={student.photo_url} name={student.full_name} email={student.email} className="w-5 h-5 text-[10px]" />
          <div className="font-semibold text-sm text-slate-800 truncate">
            {student.given_name || student.full_name?.split(' ')[0] || student.email}
          </div>
        </div>
        {!can('penalty_box.edit') ? null : isRestricted ? (
          <button onClick={() => onRelease(student.id)} className="btn btn-sm btn-secondary flex-shrink-0">Release</button>
        ) : (
          <button onClick={() => onRestrict(student.id)} className="btn btn-sm text-xs px-2 py-1 text-amber-700 border border-amber-300 rounded-md hover:bg-amber-50 flex-shrink-0">
            Restrict
          </button>
        )}
      </div>

      {showScreen && (
        <button onClick={() => onFullScreen(student)} title="Click to enlarge"
          className="relative flex items-center justify-center w-full aspect-video bg-slate-100 rounded-md overflow-hidden mb-2 hover:ring-2 hover:ring-blue-400">
          {screenFrame ? (
            <img src={screenFrame.dataUrl} alt="" className="w-full h-full object-cover object-top" />
          ) : (
            <span className="text-slate-400 text-xs">Waiting…</span>
          )}
          {screenFrame && frameAgeMs(screenFrame, now) > SCREEN_STALE_AFTER_MS && (
            <span className="absolute inset-x-0 bottom-0 bg-black/60 text-amber-300 text-[10px] py-0.5">No recent frame — offline?</span>
          )}
          {screenFrame?.tabs?.length > 1 && (
            <span className="absolute top-1 right-1 bg-black/60 text-white text-[10px] rounded px-1">{screenFrame.tabs.length} tabs</span>
          )}
        </button>
      )}

      {lockdownSession && (
        <div className="flex items-center justify-between bg-amber-50 border border-amber-200 rounded-md px-2 py-1 mb-2">
          <span className="text-xs text-amber-700 font-medium truncate">
            🔒 Locked test{lockdownEventCount > 0 ? ` · ${lockdownEventCount} escape attempt${lockdownEventCount > 1 ? 's' : ''}` : ''}
          </span>
          {can('lockdown_tests.edit') && (
            <button onClick={() => onEndLockdown(lockdownSession.id)} className="text-xs text-amber-700 hover:underline flex-shrink-0 ml-1">
              End
            </button>
          )}
        </div>
      )}

      <div className="min-h-[36px]">
        {isRestricted ? (
          <span className="text-xs text-amber-600 font-medium">⚠️ Restricted</span>
        ) : isBlocked ? (
          <div>
            <div className="text-xs font-semibold text-red-600 truncate">Blocked: {blockReason(activity.block_reason) || hostname}</div>
            <div className="text-xs text-slate-400 font-mono truncate">{hostname}</div>
          </div>
        ) : hostname ? (
          <div>
            <div className="text-xs font-mono text-primary-700 truncate">{hostname}</div>
            {activity?.ts && (
              <div className="text-xs text-slate-400 mt-0.5">{new Date(activity.ts).toLocaleTimeString()}</div>
            )}
          </div>
        ) : (
          <span className="text-xs text-slate-400">Waiting for activity…</span>
        )}
        {isClosed && <div className="text-xs text-slate-400 italic mt-0.5">Tab closed</div>}
      </div>

      <div className="flex flex-wrap gap-1.5 mt-3 pt-3 border-t border-slate-100">
        {canControl && <>
        <button onClick={toggleLock}
          title={student.mac_connected ? 'The whole Mac, not only Chrome' : undefined}
          className={`text-xs px-2 py-1 rounded-md border ${locked ? 'bg-slate-700 text-white border-slate-700' : 'text-slate-600 border-slate-300 hover:bg-slate-50'}`}>
          {locked ? 'Unlock' : 'Lock'}{student.mac_connected ? ' Mac' : ''}
        </button>
        <button onClick={() => onOpenTab(student.id)}
          className="text-xs px-2 py-1 rounded-md border text-slate-600 border-slate-300 hover:bg-slate-50">
          Open Tab
        </button>
        <button onClick={() => setUrlInputOpen(v => !v)}
          className="text-xs px-2 py-1 rounded-md border text-slate-600 border-slate-300 hover:bg-slate-50">
          Open URL…
        </button>
        <button onClick={() => onCloseTab(student.id)}
          className="text-xs px-2 py-1 rounded-md border text-slate-600 border-slate-300 hover:bg-slate-50">
          Close Tab
        </button>
        </>}
        {can('class_screens.view') && (
          <button onClick={() => onFullScreen(student)}
            className="text-xs px-2 py-1 rounded-md border text-slate-600 border-slate-300 hover:bg-slate-50">
            Full Screen
          </button>
        )}
        {lesson?.id && can('class_activity.view') && (
          <button onClick={() => setHistoryOpen(v => !v)}
            className={`text-xs px-2 py-1 rounded-md border ${historyOpen ? 'bg-slate-700 text-white border-slate-700' : 'text-slate-600 border-slate-300 hover:bg-slate-50'}`}>
            History
          </button>
        )}
        <button onClick={() => setTestUrlOpen(v => !v)}
          className={`text-xs px-2 py-1 rounded-md border ${testUrlOpen ? 'bg-slate-700 text-white border-slate-700' : 'text-slate-600 border-slate-300 hover:bg-slate-50'}`}>
          Test URL
        </button>
      </div>

      {urlInputOpen && (
        <div className="flex gap-1.5 mt-2">
          <input autoFocus value={urlInput} onChange={e => setUrlInput(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && submitUrl()}
            placeholder="https://…" className="flex-1 text-xs border border-slate-300 rounded-md px-2 py-1" />
          <button onClick={submitUrl} className="text-xs px-2 py-1 rounded-md bg-blue-600 text-white">Go</button>
        </div>
      )}

      {historyOpen && lesson?.id && <SessionHistoryPanel studentId={student.id} lesson={lesson} />}
      {testUrlOpen && <TestUrlPanel studentId={student.id} />}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ClassPulse lesson picker — launch an interactive lesson for this class
// without leaving the live class view. Multiple lessons can run one after
// another within the same class session.
// ---------------------------------------------------------------------------
function PulseLessonPicker({ onClose, onLaunch, launching, classId }) {
  const { data: lessons = [], isLoading } = useQuery({
    queryKey: ['classpulse-lessons-published'],
    queryFn:  () => api.get('/classpulse/lessons?status=published'),
  });
  const { data: sessions = [] } = useQuery({
    queryKey: ['classpulse-sessions'],
    queryFn:  () => api.get('/classpulse/sessions?limit=10'),
    // "Is a session live right now?" must not serve the app-default 60s
    // stale cache — a session started moments ago has to show as Rejoin.
    staleTime: 0,
    refetchOnMount: 'always',
  });
  const liveForClass = sessions.find(s => s.status === 'active' && s.class_id === classId);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[80vh] flex flex-col">
        <div className="px-6 py-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">Launch a lesson</h2>
          <p className="text-sm text-slate-500 mt-0.5">
            Students in this class join live and answer as you present.
          </p>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-4 space-y-2">
          {liveForClass && (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-emerald-800 truncate">
                  {liveForClass.lesson_title || 'Live session'} is already running
                </p>
                <p className="text-xs text-emerald-600">Code {liveForClass.join_code?.toUpperCase()}</p>
              </div>
              <Link to={`/classpulse/sessions/${liveForClass.id}/teach`} className="btn btn-sm btn-primary flex-shrink-0">
                Rejoin
              </Link>
            </div>
          )}

          {isLoading && <p className="text-sm text-slate-400 text-center py-6">Loading lessons…</p>}
          {!isLoading && lessons.length === 0 && (
            <div className="text-center py-6">
              <p className="text-sm text-slate-400 mb-3">No published lessons yet.</p>
              <Link to="/classpulse/lessons/new" className="btn btn-sm btn-primary">Build a lesson</Link>
            </div>
          )}
          {lessons.map(l => (
            <div key={l.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 px-4 py-3 hover:border-indigo-300 transition-colors">
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-800 truncate">{l.title}</p>
                <p className="text-xs text-slate-400">
                  {l.page_count ? `${l.page_count} slides` : l.subject || 'Lesson'}
                </p>
              </div>
              <button
                onClick={() => onLaunch(l.id)}
                disabled={launching}
                className="btn btn-sm btn-primary flex-shrink-0 disabled:opacity-40"
              >
                {launching ? 'Starting…' : '▶ Start'}
              </button>
            </div>
          ))}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex items-center justify-between">
          <Link to="/classpulse/lessons" className="text-xs text-indigo-600 hover:text-indigo-800 font-medium">
            Open Lesson Library →
          </Link>
          <button onClick={onClose} className="btn btn-sm btn-secondary">Close</button>
        </div>
      </div>
    </div>
  );
}

export default function ActiveLesson() {
  const { classId }   = useParams();
  const navigate      = useNavigate();
  const { socket }    = useSocket();
  const { user, can } = useAuth();
  const canSeeScreens = can('class_screens.view');
  const canControl    = can('class_control.edit');
  const queryClient   = useQueryClient();
  const [activity, setActivity] = useState({});
  const [selected, setSelected] = useState(new Set());
  const [chatThreadId, setChatThreadId] = useState(null);
  const [chatChoiceOpen, setChatChoiceOpen] = useState(false);
  const [lockdownFormOpen, setLockdownFormOpen] = useState(false);
  const [lockdownEventCounts, setLockdownEventCounts] = useState({});
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState(null);
  const [pickedIds, setPickedIds] = useState(new Set());
  const [pickExhausted, setPickExhausted] = useState(false);
  const [fullScreenStudent, setFullScreenStudent] = useState(null);
  const [raisedHands, setRaisedHands] = useState(new Map());
  const [showScreens, setShowScreens] = useState(() => {
    try { return localStorage.getItem(SHOW_SCREENS_KEY) === '1'; } catch { return false; }
  });
  const toggleShowScreens = () => {
    const next = !showScreens;
    setShowScreens(next);
    try { localStorage.setItem(SHOW_SCREENS_KEY, next ? '1' : '0'); } catch { /* per-viewer convenience only */ }
  };
  const [focusEditorOpen, setFocusEditorOpen] = useState(false);
  const [pulsePickerOpen, setPulsePickerOpen] = useState(false);
  const [broadcasting, setBroadcasting] = useState(false);
  const [broadcastError, setBroadcastError] = useState(null);
  const broadcastStreamRef = useRef(null);
  const broadcastIntervalRef = useRef(null);

  const toggleSelect = (studentId) => {
    setSelected(prev => {
      const next = new Set(prev);
      if (next.has(studentId)) next.delete(studentId); else next.add(studentId);
      return next;
    });
  };

  const startChat = useMutation({
    mutationFn: (studentId) => api.post('/chat/threads', { student_ids: [studentId], type: 'direct', class_id: classId }),
    onSuccess: (thread) => { setChatThreadId(thread.id); setSelected(new Set()); },
  });

  const startGroupChat = useMutation({
    mutationFn: (studentIds) => api.post('/chat/threads', { student_ids: studentIds, type: 'group', class_id: classId }),
    onSuccess: (thread) => { setChatThreadId(thread.id); setSelected(new Set()); setChatChoiceOpen(false); },
  });

  const [broadcastBody, setBroadcastBody] = useState('');
  const broadcastChat = useMutation({
    mutationFn: ({ studentIds, body }) => api.post('/chat/broadcast', { student_ids: studentIds, body, class_id: classId }),
    onSuccess: () => { setSelected(new Set()); setChatChoiceOpen(false); setBroadcastBody(''); },
  });

  const openChat = () => {
    const ids = Array.from(selected);
    if (ids.length === 1) startChat.mutate(ids[0]);
    else if (ids.length > 1) setChatChoiceOpen(true);
  };

  const { data: cls } = useQuery({
    queryKey:        ['class', classId],
    queryFn:         () => api.get(`/classes/${classId}`),
    refetchInterval: 15_000,
  });

  const { data: lockdownSessions = [] } = useQuery({
    queryKey:        ['lockdown-active', classId],
    queryFn:         () => api.get('/lockdown/active'),
    enabled:         can('lockdown_tests.view'),
    refetchInterval: 10_000,
    select:          (rows) => rows.filter(r => r.class_id === classId),
  });
  const lockdownByStudent = new Map(lockdownSessions.map(s => [s.student_id, s]));

  // Real-time feed
  useEffect(() => {
    if (!socket) return;
    socket.emit('join:class', classId);
    const handler = (data) => setActivity(prev => ({ ...prev, [data.studentId]: data }));
    socket.on('student:activity', handler);
    const lockdownHandler = (data) => {
      setLockdownEventCounts(prev => ({ ...prev, [data.studentId]: (prev[data.studentId] || 0) + 1 }));
    };
    socket.on('lockdown:event', lockdownHandler);
    const raiseHandHandler = (data) => {
      setRaisedHands(prev => new Map(prev).set(data.studentId, data.ts));
    };
    socket.on('student:raise_hand', raiseHandHandler);
    return () => {
      socket.off('student:activity', handler);
      socket.off('lockdown:event', lockdownHandler);
      socket.off('student:raise_hand', raiseHandHandler);
      socket.emit('leave:class', classId);
    };
  }, [socket, classId]);

  // Stop any in-progress screen broadcast if the teacher navigates away
  // mid-share, so students aren't left with a stale overlay and the
  // server-side session doesn't linger.
  useEffect(() => {
    return () => {
      clearInterval(broadcastIntervalRef.current);
      if (broadcastStreamRef.current) {
        broadcastStreamRef.current.getTracks().forEach(t => t.stop());
        api.post(`/live-view/class-broadcast/${classId}/end`).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const dismissRaisedHand = (studentId) => {
    setRaisedHands(prev => {
      const next = new Map(prev);
      next.delete(studentId);
      return next;
    });
  };

  const startLockdown = useMutation({
    mutationFn: ({ studentIds, targetUrl, durationMinutes }) => api.post('/lockdown', {
      student_ids: studentIds, class_id: classId, target_url: targetUrl, duration_minutes: durationMinutes,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lockdown-active', classId] });
      setSelected(new Set());
      setLockdownFormOpen(false);
    },
  });

  const endLockdown = useMutation({
    mutationFn: (sessionId) => api.delete(`/lockdown/${sessionId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['lockdown-active', classId] }),
  });

  const endLesson = useMutation({
    mutationFn: (lessonId) => api.delete(`/classes/${classId}/lessons/${lessonId}`),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['class', classId] });
      navigate(`/classes/${classId}`);
    },
  });

  // Mid-class restriction change (monitor <-> focus, edit allowed sites)
  const updateRestrictions = useMutation({
    mutationFn: ({ lessonId, ...body }) => api.patch(`/classes/${classId}/lessons/${lessonId}`, body),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['class', classId] });
      setFocusEditorOpen(false);
    },
  });

  // Launch a ClassPulse lesson for this class mid-session
  const startPulseSession = useMutation({
    mutationFn: (lessonId) => api.post('/classpulse/sessions/start', {
      lesson_id: lessonId,
      class_id:  classId,
      mode: 'teacher_paced',
    }),
    onSuccess: (session) => navigate(`/classpulse/sessions/${session.id}/teach`),
  });

  const restrict = useMutation({
    mutationFn: (studentId) => api.post('/penalty-box', { student_id: studentId }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['class', classId] }),
  });

  const release = useMutation({
    mutationFn: (studentId) => api.delete(`/penalty-box/${studentId}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['class', classId] }),
  });

  // Lock state shows on the student's card; flip it in the cached class data
  // straight away, then re-read the server's copy either way.
  const setScreenLocked = (studentId, screenLocked) =>
    queryClient.setQueryData(['class', classId], (prev) => prev && ({
      ...prev,
      members: (prev.members || []).map(m => (m.id === studentId ? { ...m, screen_locked: screenLocked } : m)),
    }));
  const lock        = useMutation({
    mutationFn: (studentId) => api.post('/extension/lock-request', { student_id: studentId, class_id: classId }),
    onMutate:   (studentId) => setScreenLocked(studentId, true),
    onSettled:  () => queryClient.invalidateQueries({ queryKey: ['class', classId] }),
  });
  const unlock       = useMutation({
    mutationFn: (studentId) => api.post('/extension/unlock-request', { student_id: studentId }),
    onMutate:   (studentId) => setScreenLocked(studentId, false),
    onSettled:  () => queryClient.invalidateQueries({ queryKey: ['class', classId] }),
  });
  // For the selected students, or the whole class.
  const lockMany     = useMutation({
    mutationFn: ({ ids, on }) => api.post(`/extension/${on ? 'lock' : 'unlock'}-request`, { student_ids: ids, class_id: classId }),
    onMutate:   ({ ids, on }) => ids.forEach(id => setScreenLocked(id, on)),
    onSettled:  () => queryClient.invalidateQueries({ queryKey: ['class', classId] }),
  });
  const [appsOpen, setAppsOpen] = useState(false);
  const openTab      = useMutation({ mutationFn: (studentId) => api.post('/extension/open-tab-request', { student_id: studentId }) });
  const openTabUrl   = useMutation({ mutationFn: ({ studentId, url }) => api.post('/extension/open-tab-request', { student_id: studentId, url }) });
  const closeTab     = useMutation({ mutationFn: ({ studentId, tabId, url }) => api.post('/extension/close-tab-request', { student_id: studentId, tab_id: tabId, url }) });

  const screenIds = showScreens && canSeeScreens ? (cls?.members || []).map(m => m.id) : [];
  const { frames: screenFrames, now: screenNow } = useLiveFrames(screenIds, { intervalMs: SCREEN_INTERVAL_MS, size: 'thumb' });

  if (!cls) return null;

  const members    = cls.members || [];
  const lesson     = cls.active_lesson;
  const allowed    = lesson?.allowed_domains || [];
  const activeCount = members.filter(m => activity[m.id]).length;
  const onlineMembers = members.filter(m => activity[m.id]);
  const targets    = members.filter(m => selected.size === 0 || selected.has(m.id));
  const allLocked  = targets.length > 0 && targets.every(m => m.screen_locked);
  const targetName = selected.size ? `(${selected.size})` : 'All';

  // Random student picker — prefers currently-online students (no point
  // calling on someone not there), falls back to the full roster if nobody
  // shows online yet. Tracks who's already been picked this session so the
  // same student isn't called on repeatedly until everyone's had a turn.
  const pickRandomStudent = () => {
    const pool = onlineMembers.length > 0 ? onlineMembers : members;
    if (pool.length === 0) { setPicked(null); setPickerOpen(true); return; }
    let candidates = pool.filter(m => !pickedIds.has(m.id));
    let exhausted = false;
    if (candidates.length === 0) {
      candidates = pool;
      exhausted = true;
      setPickedIds(new Set());
    }
    const choice = candidates[Math.floor(Math.random() * candidates.length)];
    setPickedIds(prev => new Set(prev).add(choice.id));
    setPicked(choice);
    setPickExhausted(exhausted);
    setPickerOpen(true);
  };

  // Screen broadcasting — standard getDisplayMedia() Web API in the
  // teacher's own tab, no extension involvement on this side at all.
  // Captures a frame to a canvas every 2s (fast enough to feel reasonably
  // live for a screen-share, since this is the teacher's own browser doing
  // the capture directly, not a round-trip through a student's extension
  // like Live View/Live Thumbnails) and POSTs it as a JPEG data URL.
  const BROADCAST_INTERVAL_MS = 2000;

  const startBroadcast = async () => {
    setBroadcastError(null);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
      broadcastStreamRef.current = stream;
      const track = stream.getVideoTracks()[0];
      track.addEventListener('ended', stopBroadcast); // browser's own "Stop sharing" UI

      const video = document.createElement('video');
      video.srcObject = stream;
      await video.play();
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');

      await api.post(`/live-view/class-broadcast/${classId}/start`);

      const captureAndSend = () => {
        if (!video.videoWidth) return;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        ctx.drawImage(video, 0, 0);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.6);
        api.post(`/live-view/class-broadcast/${classId}/frame`, { data_url: dataUrl }).catch(() => {});
      };
      captureAndSend();
      broadcastIntervalRef.current = setInterval(captureAndSend, BROADCAST_INTERVAL_MS);
      setBroadcasting(true);
    } catch (e) {
      // Most common case: the teacher clicked "Cancel" on the browser's own
      // share picker -- not a real error, just don't start.
      if (e.name !== 'NotAllowedError') setBroadcastError(e.message || 'Failed to start screen share');
    }
  };

  const stopBroadcast = () => {
    clearInterval(broadcastIntervalRef.current);
    broadcastStreamRef.current?.getTracks().forEach(t => t.stop());
    broadcastStreamRef.current = null;
    setBroadcasting(false);
    api.post(`/live-view/class-broadcast/${classId}/end`).catch(() => {});
  };

  return (
    <div className="flex flex-col h-full">
      {/* Top bar */}
      <div className="bg-blue-700 text-white px-6 py-3 flex items-center justify-between flex-shrink-0">
        <div className="flex items-center gap-4">
          <Link to={`/classes/${classId}`} className="text-blue-200 hover:text-white text-sm">← {cls.name}</Link>
          <div>
            <span className="font-bold">{lesson?.name || 'Live Class'}</span>
            <span className="text-blue-300 text-sm ml-3">{activeCount} / {members.length} online</span>
          </div>
        </div>

        {/* Toolbar — neutral translucent buttons with MDI icons; color is
            reserved for state (restriction mode, live share) and the one
            destructive action (End Class). */}
        <div className="flex flex-wrap items-center justify-end gap-2">
          <ToolbarButton
            icon={lesson?.restriction_mode === 'monitor' ? mdiEyeOutline : mdiTarget}
            label={lesson?.restriction_mode === 'monitor'
              ? 'Monitoring'
              : `Focus${allowed.length ? `: ${allowed.slice(0, 2).join(', ')}${allowed.length > 2 ? ` +${allowed.length - 2}` : ''}` : ''}`}
            title="Change what students can browse during this class"
            onClick={() => setFocusEditorOpen(true)}
            disabled={!can('my_classes.edit')}
            accent={lesson?.restriction_mode === 'monitor' ? null : 'emerald'}
          />
          <ToolbarButton
            icon={mdiPresentationPlay}
            label="Launch Lesson"
            onClick={() => setPulsePickerOpen(true)}
            disabled={!can('lessons.edit')}
          />
          <ToolbarButton
            icon={mdiChatOutline}
            label={`Chat${selected.size > 0 ? ` (${selected.size})` : ''}`}
            onClick={openChat}
            disabled={selected.size === 0 || !can('class_chat.edit')}
          />
          <ToolbarButton
            icon={allLocked ? mdiLockOpenVariantOutline : mdiLockOutline}
            label={`${allLocked ? 'Unlock' : 'Lock'} ${targetName}`}
            title="Lock Chrome, and the whole Mac on Macs with the ClassGuard app"
            onClick={() => lockMany.mutate({ ids: targets.map(m => m.id), on: !allLocked })}
            disabled={targets.length === 0 || !canControl || lockMany.isPending}
            accent={allLocked ? 'emerald' : null}
          />
          <ToolbarButton
            icon={mdiCancel}
            label={`Block Apps${selected.size > 0 ? ` (${selected.size})` : ''}`}
            title="Block apps on your students' Macs"
            onClick={() => setAppsOpen(true)}
            disabled={members.length === 0 || !canControl}
          />
          <ToolbarButton
            icon={mdiShieldLockOutline}
            label={`Lockdown Test${selected.size > 0 ? ` (${selected.size})` : ''}`}
            onClick={() => setLockdownFormOpen(true)}
            disabled={selected.size === 0 || !can('lockdown_tests.edit')}
          />
          <ToolbarButton
            icon={mdiAccountQuestionOutline}
            label="Pick Student"
            onClick={pickRandomStudent}
            disabled={members.length === 0}
          />
          <ToolbarButton
            icon={mdiViewGridOutline}
            label={showScreens ? 'Hide Screens' : 'Show Screens'}
            title="Show a live thumbnail of each student's screen — click one to enlarge"
            onClick={toggleShowScreens}
            disabled={members.length === 0 || !canSeeScreens}
            accent={showScreens ? 'emerald' : null}
          />
          <ToolbarButton
            icon={broadcasting ? mdiMonitorOff : mdiMonitorShare}
            label={broadcasting ? 'Stop Sharing' : 'Share Screen'}
            onClick={broadcasting ? stopBroadcast : startBroadcast}
            disabled={members.length === 0 || !can('class_control.edit')}
            accent={broadcasting ? 'red-pulse' : null}
          />
          <ToolbarButton
            icon={mdiStopCircleOutline}
            label="End Class"
            onClick={() => lesson && endLesson.mutate(lesson.id)}
            disabled={endLesson.isPending || !lesson || !can('my_classes.edit')}
            accent="red"
          />
        </div>
      </div>

      {/* Multi-select chat mode choice */}
      {chatChoiceOpen && (
        <div className="bg-blue-50 border-b border-blue-200 px-6 py-3 flex items-center gap-3">
          <span className="text-sm text-blue-800 font-medium">{selected.size} students selected —</span>
          <input value={broadcastBody} onChange={e => setBroadcastBody(e.target.value)}
            placeholder="Message to send privately to each…"
            className="flex-1 max-w-md text-sm border border-slate-300 rounded-lg px-3 py-1.5" />
          <button
            onClick={() => broadcastChat.mutate({ studentIds: Array.from(selected), body: broadcastBody })}
            disabled={!broadcastBody.trim() || broadcastChat.isPending}
            className="btn btn-sm btn-secondary disabled:opacity-40"
          >
            Message each privately
          </button>
          <button
            onClick={() => startGroupChat.mutate(Array.from(selected))}
            disabled={startGroupChat.isPending}
            className="btn btn-sm btn-primary"
          >
            Start group discussion
          </button>
          <button onClick={() => { setChatChoiceOpen(false); setSelected(new Set()); }} className="text-slate-400 hover:text-slate-600 text-sm">
            Cancel
          </button>
        </div>
      )}

      {/* Lockdown test form */}
      {lockdownFormOpen && (
        <LockdownForm
          count={selected.size}
          onClose={() => setLockdownFormOpen(false)}
          onStart={(targetUrl, durationMinutes) => startLockdown.mutate({
            studentIds: Array.from(selected), targetUrl, durationMinutes,
          })}
        />
      )}

      {broadcastError && (
        <div className="bg-red-50 border-b border-red-200 px-6 py-2 flex items-center justify-between">
          <span className="text-sm text-red-700">{broadcastError}</span>
          <button onClick={() => setBroadcastError(null)} className="text-red-400 hover:text-red-600 text-sm">✕</button>
        </div>
      )}

      {/* Raised hands */}
      <RaisedHandsBanner
        raisedHands={raisedHands}
        members={members}
        onDismiss={dismissRaisedHand}
        onFullScreen={(s) => { dismissRaisedHand(s.id); setFullScreenStudent(s); }}
      />

      {/* Random student picker */}
      {pickerOpen && (
        <RandomPickerBanner
          picked={picked}
          exhausted={pickExhausted}
          onPickAgain={pickRandomStudent}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {/* Student grid */}
      <div className="flex-1 overflow-auto p-5">
        {members.length === 0 ? (
          <div className="flex items-center justify-center h-full text-slate-400">
            No students in this class
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-3">
            {members.map(student => (
              <StudentTile
                key={student.id}
                student={student}
                activity={activity[student.id]}
                lesson={lesson}
                selected={selected.has(student.id)}
                onToggleSelect={toggleSelect}
                onRestrict={(id) => restrict.mutate(id)}
                onRelease={(id) => release.mutate(id)}
                onLock={(id) => lock.mutate(id)}
                onUnlock={(id) => unlock.mutate(id)}
                onOpenTab={(id) => openTab.mutate(id)}
                onOpenTabUrl={(id, url) => openTabUrl.mutate({ studentId: id, url })}
                onCloseTab={(id) => closeTab.mutate({ studentId: id })}
                onFullScreen={(s) => setFullScreenStudent(s)}
                can={can}
                showScreen={showScreens && canSeeScreens}
                screenFrame={screenFrames[student.id]}
                now={screenNow}
                lockdownSession={lockdownByStudent.get(student.id)}
                lockdownEventCount={lockdownEventCounts[student.id] || 0}
                onEndLockdown={(sessionId) => endLockdown.mutate(sessionId)}
              />
            ))}
          </div>
        )}
      </div>

      {fullScreenStudent && (
        <LiveViewModal
          student={fullScreenStudent}
          onClose={() => setFullScreenStudent(null)}
          onLock={canControl ? () => lock.mutate(fullScreenStudent.id) : undefined}
          onUnlock={canControl ? () => unlock.mutate(fullScreenStudent.id) : undefined}
          onOpenUrl={canControl ? (url) => openTabUrl.mutate({ studentId: fullScreenStudent.id, url }) : undefined}
          onCloseTab={canControl ? (tab) => closeTab.mutate({ studentId: fullScreenStudent.id, tabId: tab?.id, url: tab?.url }) : undefined}
          onMessage={can('class_chat.edit') ? () => startChat.mutate(fullScreenStudent.id) : undefined}
          history={lesson?.id && can('class_activity.view') ? (
            <SessionHistoryPanel studentId={fullScreenStudent.id} lesson={lesson} limit={100} live className="max-h-72" />
          ) : null}
        />
      )}

      {appsOpen && (
        <BlockAppsPanel classId={classId} members={members} selected={selected} onClose={() => setAppsOpen(false)} />
      )}

      {focusEditorOpen && lesson && (
        <StartLessonModal
          initial={lesson}
          loading={updateRestrictions.isPending}
          onClose={() => setFocusEditorOpen(false)}
          onStart={({ restriction_mode, allowed_domains }) =>
            updateRestrictions.mutate({ lessonId: lesson.id, restriction_mode, allowed_domains })}
        />
      )}

      {pulsePickerOpen && (
        <PulseLessonPicker
          onClose={() => setPulsePickerOpen(false)}
          onLaunch={(lessonId) => startPulseSession.mutate(lessonId)}
          launching={startPulseSession.isPending}
          classId={classId}
        />
      )}

      {/* Activity log sidebar — latest events */}
      <div className="flex-shrink-0 bg-slate-800 text-white px-4 py-2 text-xs font-mono max-h-28 overflow-y-auto">
        <div className="text-slate-400 mb-1">Recent navigation</div>
        {Object.entries(activity)
          .sort((a, b) => (b[1].ts || 0) - (a[1].ts || 0))
          .slice(0, 20)
          .map(([studentId, ev]) => {
            const student = members.find(m => m.id === studentId);
            const name    = student?.given_name || student?.full_name?.split(' ')[0] || '?';
            let host = ev.url;
            try { host = new URL(ev.url).hostname; } catch {}
            return (
              <div key={`${studentId}-${ev.ts}`} className="text-slate-300">
                <span className="text-primary-400">{name}</span>
                {' → '}
                <span>{host}</span>
              </div>
            );
          })}
        {Object.keys(activity).length === 0 && (
          <div className="text-slate-500">Waiting for student activity…</div>
        )}
      </div>

      {chatThreadId && (
        <ChatPanel threadId={chatThreadId} socket={socket} selfId={user?.id} onClose={() => setChatThreadId(null)} />
      )}
    </div>
  );
}
