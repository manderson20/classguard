import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { LevelBadge, StatusBadge } from '../../components/AiChatBadges';
import PageHeader from '../../components/page/PageHeader';

// Marks the words that caused the flag. The rules ignore curly quotes and
// line breaks, so the search does too.
function Marked({ text, words }) {
  if (!words.length) return text;
  const patterns = words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/'/g, "['‘’ʼ`]").replace(/\\?"/g, '["“”]').replace(/ /g, '\\s+'));
  return text.split(new RegExp(`(${patterns.join('|')})`, 'gi'))
    .map((part, i) => (i % 2 ? <mark key={i} className="bg-amber-200 rounded px-0.5">{part}</mark> : part));
}

const UNREADABLE = "This text can't be decrypted. The server's secret key has changed since it was recorded.";
const NO_REPLY = {
  waiting: 'No reply was recorded.',
  missing: "ClassGuard couldn't read the reply.",
  unsupported: "Replies aren't recorded on this service.",
};

function Turn({ turn, service }) {
  const words = (where) => turn.reasons.filter(r => r.in === where).map(r => r.match);
  const categories = [...new Set(turn.reasons.map(r => r.category))].join(', ');
  return (
    <div className={`border-l-4 pl-4 ${turn.level === 'urgent' ? 'border-red-400' : turn.level ? 'border-amber-300' : 'border-transparent'}`}>
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 mb-1">
        {new Date(turn.at).toLocaleString()} <LevelBadge level={turn.level} /> {categories}
      </div>
      <div className="bg-primary-50 rounded-lg p-3 text-sm text-slate-800 whitespace-pre-wrap break-words">
        {turn.prompt === null ? UNREADABLE : <Marked text={turn.prompt} words={words('prompt')} />}
      </div>
      <div className="mt-2 p-3 text-sm text-slate-600 whitespace-pre-wrap break-words">
        <div className="text-xs font-semibold text-slate-500 mb-1">{service}</div>
        {turn.reply ? <Marked text={turn.reply} words={words('reply')} />
          : <span className="italic text-slate-500">{turn.reply_state === 'done' ? UNREADABLE : NO_REPLY[turn.reply_state]}</span>}
      </div>
    </div>
  );
}

function Review({ chat }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [note, setNote] = useState(chat.note || '');
  const refreshLists = () => {
    qc.invalidateQueries({ queryKey: ['ai-chats'] });
    qc.invalidateQueries({ queryKey: ['ai-chats-waiting'] });
  };
  const review = useMutation({
    mutationFn: (status) => api.patch(`/ai-chats/${chat.id}`, { status, note }),
    onSuccess: () => { refreshLists(); navigate('/admin/ai-chats'); },
  });
  const remove = useMutation({
    mutationFn: () => api.delete(`/ai-chats/${chat.id}`),
    onSuccess: () => { refreshLists(); navigate('/admin/ai-chats'); },
  });
  const busy = review.isPending || remove.isPending;
  const error = review.error || remove.error;

  return (
    <div className="card p-4 sm:p-5 space-y-3">
      <h2 className="font-semibold text-slate-900">Review</h2>
      {chat.reviewed_at && (
        <p className="text-xs text-slate-500">Last reviewed by {chat.reviewer || 'someone'} on {new Date(chat.reviewed_at).toLocaleString()}</p>
      )}
      {chat.can_review ? (
        <>
          <textarea className="input" rows={4} maxLength={5000} placeholder="Note for other reviewers (optional)" value={note} onChange={e => setNote(e.target.value)} />
          <div className="flex flex-col gap-2">
            <button className="btn-secondary justify-center" disabled={busy} onClick={() => review.mutate('no_concern')}>No Concern</button>
            <button className="btn-secondary justify-center" disabled={busy} onClick={() => review.mutate('follow_up')}>Follow Up</button>
            <button className="btn-primary justify-center" disabled={busy} onClick={() => review.mutate('resolved')}>Resolved</button>
          </div>
          <p className="text-xs text-slate-500">Following up keeps the chat until you resolve it. Nothing is sent to the person.</p>
        </>
      ) : chat.note && <p className="text-sm text-slate-600 whitespace-pre-wrap">{chat.note}</p>}
      {chat.can_delete && (
        <button className="text-sm font-medium text-red-700 hover:underline pointer-coarse:min-h-11" disabled={busy}
          onClick={async () => { if (await ask({ title: 'Delete this chat for good?' })) remove.mutate(); }}>Delete This Chat</button>
      )}
      {error && <p className="text-sm text-red-600">{error.message}</p>}
    </div>
  );
}

export default function AiChatDetailPage() {
  const { id } = useParams();
  // Every load is written to the audit log, so don't reload by itself.
  const { data: chat, error } = useQuery({
    queryKey: ['ai-chat', id], queryFn: () => api.get(`/ai-chats/${id}`),
    refetchOnWindowFocus: false, refetchOnReconnect: false, retry: false, gcTime: 0,
  });

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <Link to="/admin/ai-chats" className="inline-flex items-center text-sm text-primary-700 hover:underline pointer-coarse:min-h-11">Back to AI Chats</Link>
      {error && <p className="mt-6 text-sm text-red-600">{error.message}</p>}
      {!chat && !error && <p className="mt-6 text-sm text-slate-500">Loading…</p>}
      {chat && (
        <>
          <div className="mt-2 mb-5 [&>div]:mb-2">
            <PageHeader title={chat.person}>{chat.email} · {chat.audience === 'staff' ? 'Staff' : 'Student'} · {chat.service}</PageHeader>
            <p className="text-sm text-slate-600 flex flex-wrap items-center gap-x-4 gap-y-1">
              <StatusBadge status={chat.status} />
              {chat.level && <span className="inline-flex flex-wrap gap-x-2"><LevelBadge level={chat.level} /> {chat.category}</span>}
            </p>
          </div>
          <div className="grid lg:grid-cols-[1fr_300px] gap-5 items-start">
            <div className="card p-4 sm:p-5 space-y-6 min-w-0">
              {chat.turns.map(t => <Turn key={t.id} turn={t} service={chat.service} />)}
            </div>
            <Review key={chat.id} chat={chat} />
          </div>
          {chat.level && (
            <p className="text-xs text-slate-500 mt-4 max-w-3xl">
              Flags come from fixed words and phrases. They miss things and are sometimes wrong, so read the whole chat before acting.
            </p>
          )}
        </>
      )}
    </div>
  );
}
