import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import { Person, PersonFilter } from './auditParts';

const TYPES = { direct: 'Direct', group: 'Group' };

export default function ChatAuditPage() {
  const [filters, setFilters] = useState({ student: '', teacher: '', from: '', to: '' });
  const set = (name, value) => setFilters(f => ({ ...f, [name]: value }));

  const { data: messages = [], isLoading, error } = useQuery({
    queryKey: ['chat-audit', filters],
    queryFn: () => {
      const { student, teacher, from, to } = filters;
      const params = new URLSearchParams();
      if (student.trim()) params.set('student', student);
      if (teacher.trim()) params.set('teacher', teacher);
      if (from) params.set('from', new Date(`${from}T00:00:00`).toISOString());
      if (to)   params.set('to', new Date(`${to}T23:59:59.999`).toISOString()); // the whole last day
      return api.get(`/chat/admin/messages?${params}`);
    },
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });
  const deleted = messages.filter(m => m.deleted_at).length;

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Chat Audit">
        Every message between staff and students, including messages that were deleted from the chat.
      </PageHeader>

      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <div className="col-span-2"><PersonFilter label="Student" value={filters.student} onChange={v => set('student', v)} /></div>
        <div className="col-span-2"><PersonFilter label="Teacher" value={filters.teacher} onChange={v => set('teacher', v)} /></div>
        {[['from', 'From'], ['to', 'To']].map(([key, label]) => (
          <label key={key} className="flex items-center gap-2 text-sm text-slate-600 min-w-0">
            {label}<input type="date" className="input sm:w-40! min-w-0 max-sm:px-2" value={filters[key]} onChange={e => set(key, e.target.value)} />
          </label>
        ))}
        {messages.length > 0 && (
          <span className="col-span-2 text-sm text-slate-500">
            {messages.length === 500 ? 'The newest 500 messages' : `${messages.length} message${messages.length === 1 ? '' : 's'}`}{deleted > 0 && `, ${deleted} deleted`}
          </span>
        )}
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Sender</th><th>Message</th><th>Thread</th><th>Sent</th><th>Status</th></tr></thead>
          <tbody>
            {!messages.length && !error && <EmptyRow loading={isLoading} columns={5}>No chat messages match these filters.</EmptyRow>}
            {messages.map(m => (
              <tr key={m.id}>
                <td><Person name={m.sender_name} email={m.sender_email} /></td>
                <td className="text-slate-900 whitespace-pre-wrap! break-words md:max-w-md max-md:my-1.5">{m.body}</td>
                <td data-label="Thread">{TYPES[m.thread_type] || m.thread_type}{m.thread_name && `: ${m.thread_name}`}</td>
                <td className="whitespace-nowrap">{new Date(m.created_at).toLocaleString()}</td>
                <td>
                  {m.deleted_at ? (
                    <>
                      <Status kind="bad">Deleted</Status>
                      <span className="block text-xs text-slate-500">By {m.deleted_by_name || '—'}, {new Date(m.deleted_at).toLocaleString()}</span>
                    </>
                  ) : <Status kind="good">Active</Status>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
