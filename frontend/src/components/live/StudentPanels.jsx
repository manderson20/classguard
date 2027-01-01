import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { TraceContent } from '../WhyBlockedTrace';
import { blockReason } from '../../lib/blockReason';
import { hostOf } from '../../lib/live';

// Session-scoped history panel — strictly the active lesson session's own
// rows (lesson_session_id filter), not all-time history, per explicit user
// requirement: a teacher reviewing "what did this student do during class"
// should never see activity from outside the lesson.
export function SessionHistoryPanel({ studentId, lesson, limit = 25, live = false, className = 'mt-2 pt-2 border-t border-slate-100 max-h-40' }) {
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
                <span className="font-mono text-slate-600 truncate">{r.title || hostOf(r.url)}</span>
                <span className={r.action === 'blocked' ? 'text-red-600 flex-shrink-0' : 'text-slate-400 flex-shrink-0'}>
                  {new Date(r.visited_at).toLocaleTimeString()}
                </span>
              </div>
              {r.action === 'blocked' && (
                <button
                  onClick={() => setWhyDomain(whyDomain === hostOf(r.url) ? null : hostOf(r.url))}
                  className="text-red-500 hover:underline"
                >
                  Blocked: {blockReason(r.block_reason) || 'why?'}
                </button>
              )}
              {whyDomain === hostOf(r.url) && (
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

// Per-student quick filter-test — runs the same simulator the admin Policy
// Simulator page uses, now teacher-accessible (scoped to students on their
// own roster, enforced server-side).
export function TestUrlPanel({ studentId }) {
  const [input, setInput]   = useState('');
  const [domain, setDomain] = useState(null);

  const submit = () => {
    const v = input.trim();
    if (!v) return;
    setDomain(v.replace(/^https?:\/\//, '').split('/')[0]);
  };

  return (
    <div>
      <div className="flex gap-1.5">
        <input autoFocus value={input} onChange={e => setInput(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && submit()}
          placeholder="example.org" aria-label="Website" className="flex-1 input" />
        <button onClick={submit} className="btn-primary">Test</button>
      </div>
      {domain && (
        <div className="mt-2 bg-slate-50 rounded p-2 max-h-96 overflow-y-auto">
          <TraceContent studentId={studentId} domain={domain} />
        </div>
      )}
    </div>
  );
}
