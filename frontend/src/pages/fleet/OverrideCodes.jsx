import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import LockHistory from '../../components/LockHistory';

const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });

function MyCode() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [shown, setShown] = useState(false);
  const { data, error, isLoading } = useQuery({ queryKey: ['my-override-code'], queryFn: () => api.get('/staff-codes/mine'), gcTime: 0 });
  const make = useMutation({
    mutationFn: () => api.post('/staff-codes/mine'),
    onSuccess: mine => {
      qc.setQueryData(['my-override-code'], mine);
      qc.invalidateQueries({ queryKey: ['override-codes'] });
      setShown(true);
    },
  });
  const replace = () => {
    if (window.confirm('Make a new code? Your old one stops working within about a minute.')) make.mutate();
  };

  return (
    <div className="card p-5 space-y-4">
      <div>
        <h2 className="font-semibold text-slate-900">My Code</h2>
        <p className="text-sm text-slate-500">
          Unlocks any student&apos;s Chromebook, PC or Mac that a teacher locked. Every use is recorded with your name, so keep it to yourself.
        </p>
      </div>
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {(error || make.error) && <p className="text-sm text-red-600" role="alert">{(error || make.error).message}</p>}
      {data && !data.is_on && <p className="text-sm text-slate-700">Your code was turned off. Ask an administrator of ClassGuard.</p>}
      {data?.is_on && !data.created_at && (
        <button type="button" className="btn-primary" disabled={make.isPending} onClick={() => make.mutate()}>Make My Code</button>
      )}
      {data?.is_on && data.created_at && (
        <div className="flex flex-wrap items-center gap-3">
          {data.code
            ? <code className="text-2xl tracking-wider text-slate-900 bg-slate-100 rounded px-4 py-2">{shown ? data.code : '•••-•••-•••'}</code>
            : <p className="text-sm text-slate-700">Your code can&apos;t be shown on this server. Make a new one.</p>}
          {data.code && <button type="button" className="btn-secondary btn-sm" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>}
          <button type="button" className="btn-secondary btn-sm" disabled={make.isPending} onClick={replace}>Make a New Code</button>
        </div>
      )}
      <div className="text-sm text-slate-600 space-y-1">
        <p><strong className="font-medium text-slate-800">On a locked screen:</strong> click Teacher Override, type your code and press Return. It ends that one lock. If a teacher locks the student again, type it again.</p>
        {can('mac_setup_pause.edit') && (
          <p>
            <strong className="font-medium text-slate-800">On a Mac&apos;s setup screen:</strong> press Control-Option-Command-U, type
            your code and press Return. Setup is paused for an hour.
          </p>
        )}
        <p>A new code works in Chrome right away, and on Macs with the ClassGuard app within about a minute. If a student saw you type it, make a new one.</p>
      </div>
    </div>
  );
}

function Table({ title, note, columns, children }) {
  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4">
        <h2 className="font-semibold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-500">{note}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
              {columns.map(c => <th key={c} className="px-5 py-2 font-medium whitespace-nowrap">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

function Everyone() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canEdit = can('staff_codes.edit');
  const { data: people = [], error } = useQuery({ queryKey: ['override-codes'], queryFn: () => api.get('/staff-codes') });
  const change = useMutation({
    mutationFn: ({ id, is_on }) => (is_on === undefined ? api.post(`/staff-codes/${id}/replace`) : api.patch(`/staff-codes/${id}`, { is_on })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['override-codes'] });
      qc.invalidateQueries({ queryKey: ['my-override-code'] });
    },
  });
  const nameOf = p => p.full_name || p.email;
  const problem = error || change.error;

  return (
    <>
      {problem && <p className="text-sm text-red-600" role="alert">{problem.message}</p>}
      <Table
        title="Who Has a Code" columns={['Name', 'Status', 'Made', 'Last Used', ...(canEdit ? [''] : [])]}
        note={people.length ? 'Nobody can see another person\'s code. After you replace one, its owner finds the new code under My Override Code.'
          : 'Nobody yet. Staff make their own code under Classroom > My Override Code.'}
      >
        {people.map(p => (
          <tr key={p.id}>
            <td className="px-5 py-2"><div className="font-medium text-slate-800">{nameOf(p)}</div><div className="text-xs text-slate-500">{p.email}</div></td>
            <td className="px-5 py-2 whitespace-nowrap">
              {!p.is_active ? <span className="badge-slate">Account off</span> : p.is_on ? <span className="badge-green">On</span> : <span className="badge-slate">Off</span>}
            </td>
            <td className="px-5 py-2 whitespace-nowrap">{when(p.created_at)}</td>
            <td className="px-5 py-2 whitespace-nowrap">{p.last_used_at ? when(p.last_used_at) : '—'}</td>
            {canEdit && (
              <td className="px-5 py-2 whitespace-nowrap text-right space-x-3">
                <button type="button" className="text-blue-600 hover:underline" disabled={change.isPending} aria-label={`Replace the code of ${nameOf(p)}`}
                  onClick={() => window.confirm(`Replace the code of ${nameOf(p)}? The old one stops working within about a minute.`) && change.mutate({ id: p.id })}>
                  Replace
                </button>
                <button type="button" className="text-blue-600 hover:underline" disabled={change.isPending} aria-label={`Turn the code of ${nameOf(p)} ${p.is_on ? 'off' : 'on'}`}
                  onClick={() => change.mutate({ id: p.id, is_on: !p.is_on })}>
                  {p.is_on ? 'Turn Off' : 'Turn On'}
                </button>
              </td>
            )}
          </tr>
        ))}
      </Table>
    </>
  );
}

// Staff members' override codes for locked screens. `own`: only the person's own code.
export default function OverrideCodes({ own = false }) {
  const { can } = useAuth();
  const hasOwn = can('class_control.edit') || can('mac_setup_pause.edit');
  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">{own ? 'My Override Code' : 'Staff Override Codes'}</h1>
        <p className="text-slate-500 text-sm">For screens that a teacher locked, in Chrome on any device and in the ClassGuard app for Macs.</p>
      </div>
      {hasOwn && <MyCode />}
      {!own && can('staff_codes.view') && <Everyone />}
      {!own && can('lock_history.view') && <LockHistory />}
    </div>
  );
}
