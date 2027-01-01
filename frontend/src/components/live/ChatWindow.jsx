import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';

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

export function Conversation({ threadId, onClose, socket, selfId }) {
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
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center justify-between px-4 py-3 border-b border-slate-100">
        <div>
          <div className="font-semibold text-sm text-slate-800">{title}</div>
          {thread?.type === 'group' && (
            <div className="text-xs text-slate-400">
              {thread.members?.filter(m => m.role === 'student').map(m => m.full_name).join(', ')}
            </div>
          )}
        </div>
        {onClose && <button onClick={onClose} aria-label="Close" className="text-slate-500 hover:text-slate-800 text-lg leading-none">✕</button>}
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
  );
}

export default function ChatWindow(props) {
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={props.onClose}>
      <div role="dialog" aria-modal="true" aria-label="Chat" className="bg-white rounded-xl shadow-2xl w-full max-w-md h-[520px]" onClick={e => e.stopPropagation()}>
        <Conversation {...props} />
      </div>
    </div>
  );
}
