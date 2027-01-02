import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

const EMAIL = /[^\s,;:<>"'()]+@[^\s,;:<>"'()]+\.[^\s,;:<>"'()]+/g;

function Result({ label, emails, tone = 'text-slate-600' }) {
  if (!emails.length) return null;
  return (
    <div className={`text-sm ${tone}`}>
      <p className="font-medium">{label}: {emails.length}</p>
      <p className="text-xs break-words max-h-24 overflow-y-auto">{emails.join(', ')}</p>
    </div>
  );
}

// Adds students by email. Anything can be pasted, such as rows from a
// spreadsheet: only the email addresses in it are used and sent.
export default function AddStudentsModal({ classId, onClose }) {
  const qc = useQueryClient();
  const [text, setText] = useState('');
  const emails = [...new Set((text.match(EMAIL) || []).map(e => e.toLowerCase()))];

  const add = useMutation({
    mutationFn: () => api.post(`/classes/${classId}/members`, { emails }),
    onSuccess:  () => {
      qc.invalidateQueries({ queryKey: ['class', classId] });
      qc.invalidateQueries({ queryKey: ['classes'] });
    },
  });
  const result = add.data;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-label="Add Students" className="bg-white rounded-2xl shadow-2xl max-h-full overflow-y-auto w-full max-w-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="font-semibold text-slate-900 text-lg">Add Students</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 text-xl leading-none">✕</button>
        </div>

        <div className="px-6 py-5 space-y-3">
          {result ? (
            <>
              <Result label="Added" emails={result.added} tone="text-green-700" />
              <Result label="Already in this class" emails={result.already} />
              <Result label="Not added, because the account isn't a student" emails={result.not_students} tone="text-amber-700" />
              <Result label="Not in ClassGuard yet" emails={result.not_found} tone="text-red-600" />
              {result.not_found.length > 0 && (
                <p className="text-xs text-slate-500">
                  Check the spelling. New Google accounts appear after the next Google sync, under Integrations &gt; Google Workspace.
                </p>
              )}
            </>
          ) : (
            <>
              <label className="label" htmlFor="student-emails">Student Email Addresses</label>
              <textarea id="student-emails" className="input font-mono text-xs" rows={8} autoFocus value={text} onChange={e => setText(e.target.value)}
                placeholder={'student1@students.example.org\nstudent2@students.example.org'} />
              <p className="text-xs text-slate-500">
                Paste a list or a column from a spreadsheet. {emails.length} address{emails.length === 1 ? '' : 'es'} found.
              </p>
              {add.error && <p className="text-sm text-red-600 font-medium">{add.error.message}</p>}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-3">
          {result ? (
            <button className="btn-primary" onClick={onClose}>Done</button>
          ) : (
            <>
              <button className="btn-secondary" onClick={onClose}>Cancel</button>
              <button className="btn-primary" disabled={!emails.length || add.isPending} onClick={() => add.mutate()}>
                {add.isPending ? 'Adding…' : `Add ${emails.length || ''} student${emails.length === 1 ? '' : 's'}`}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
