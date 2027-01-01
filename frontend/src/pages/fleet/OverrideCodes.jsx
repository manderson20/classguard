import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import LockHistory from '../../components/LockHistory';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import { ask } from '../../lib/ask';
import EmptyRow from '../../components/page/EmptyRow';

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
  const replace = async () => {
    if (await ask({ title: 'Make a new code?', text: 'Your old one stops working within about a minute.', action: 'Make a New Code', danger: false })) make.mutate();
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
          {data.code && <button type="button" className="btn-secondary" onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>}
          <button type="button" className="btn-secondary" disabled={make.isPending} onClick={replace}>Make a New Code</button>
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

function Everyone() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const canEdit = can('staff_codes.edit');
  const { data: people = [], error, isLoading } = useQuery({ queryKey: ['override-codes'], queryFn: () => api.get('/staff-codes') });
  const change = useMutation({
    mutationFn: ({ id, is_on }) => (is_on === undefined ? api.post(`/staff-codes/${id}/replace`) : api.patch(`/staff-codes/${id}`, { is_on })),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['override-codes'] });
      qc.invalidateQueries({ queryKey: ['my-override-code'] });
    },
  });
  const nameOf = p => p.full_name || p.email;
  const problem = error || change.error;

  const replace = async p => {
    if (await ask({ title: `Replace the code of ${nameOf(p)}?`, text: 'The old one stops working within about a minute.', action: 'Replace' })) change.mutate({ id: p.id });
  };

  return (
    <section>
      <SectionHeader title="Who Has a Code">
        {people.length ? 'Nobody can see another person\'s code. After you replace one, its owner finds the new code under My Override Code.'
          : 'Nobody yet. Staff make their own code under Classroom > My Override Code.'}
      </SectionHeader>
      {problem && <p className="text-sm text-red-600 mb-3" role="alert">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Name</th><th>Status</th><th>Made</th><th>Last Used</th>{canEdit && <th />}</tr></thead>
          <tbody>
            {people.length === 0 && !error && <EmptyRow columns={5} loading={isLoading}>Nobody has a code yet.</EmptyRow>}
            {people.map(p => (
              <tr key={p.id} className="relative">
                <td className="max-md:pr-12!"><span className="font-semibold text-slate-900">{nameOf(p)}</span><span className="block text-xs text-slate-500 break-all">{p.email}</span></td>
                <td>{!p.is_active ? <Status kind="off">Account Off</Status> : p.is_on ? <Status kind="good">On</Status> : <Status kind="off">Off</Status>}</td>
                <td data-label="Made">{when(p.created_at)}</td>
                <td data-label="Last Used">{p.last_used_at ? when(p.last_used_at) : '—'}</td>
                {canEdit && (
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    <RowMenu label={nameOf(p)} items={[
                      { label: 'Replace Code', onClick: () => replace(p), disabled: change.isPending },
                      { label: p.is_on ? 'Turn Off' : 'Turn On', onClick: () => change.mutate({ id: p.id, is_on: !p.is_on }), disabled: change.isPending },
                    ]} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// Staff members' override codes for locked screens. `own`: only the person's own code.
export default function OverrideCodes({ own = false }) {
  const { can } = useAuth();
  const hasOwn = can('class_control.edit') || can('mac_setup_pause.edit');
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title={own ? 'My Override Code' : 'Staff Override Codes'}>
        For screens that a teacher locked, in Chrome on any device and in the ClassGuard app for Macs, Windows and Linux.
      </PageHeader>
      <div className="space-y-8">
        {hasOwn && <MyCode />}
        {!own && can('staff_codes.view') && <Everyone />}
        {!own && can('lock_history.view') && <LockHistory />}
      </div>
    </div>
  );
}
