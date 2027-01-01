import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../../lib/api';
import { ask } from '../../../lib/ask';
import { SectionHeader } from '../../../components/page/PageHeader';
import { Field } from './parts';

// Used on the new server, with the invite made with Add Server on the primary.
// The server does the rest itself, see infrastructure/cluster-join.
const JOIN_STEPS = {
  waiting:    'Starting. This takes up to a minute.',
  connecting: 'Connecting to the primary\'s database.',
  copying:    'Copying the primary\'s database. With a lot of history this can take a while.',
  switching:  'Restarting as a standby.',
};

export default function JoinCluster() {
  const qc = useQueryClient();
  const [primaryUrl, setPrimaryUrl] = useState('');
  const [token, setToken]           = useState('');

  // Fails while this server restarts. After that its sign-ins are the primary's.
  const { data: status, isError } = useQuery({
    queryKey: ['ha-join-status'],
    queryFn:  () => api.get('/ha/join-status'),
    refetchInterval: q => (q.state.data?.state === 'joining' ? 3000 : false),
    retry: false,
  });

  const join = useMutation({
    mutationFn: () => api.post('/ha/join-cluster', { primary_url: primaryUrl.trim(), token: token.trim() }),
    onSuccess:  () => { setToken(''); qc.invalidateQueries({ queryKey: ['ha-join-status'] }); },
  });

  const start = async () => {
    join.reset();
    if (await ask({
      title: 'Delete everything on this server and join?',
      text: 'This replaces its accounts, settings and history with a copy from the primary. Only do this on a new server, or on an old primary that another server replaced.',
      action: 'Delete and Join',
    })) join.mutate();
  };

  const joining = status?.state === 'joining';
  return (
    <div className="flex flex-col gap-4">
      <SectionHeader title="Join a Cluster">Makes this new server a standby of another one.</SectionHeader>
      <div className="card p-5 max-w-3xl">
      {joining ? (
        <div role="status" className="text-sm text-slate-700 space-y-2">
          <p className="font-medium">{isError ? JOIN_STEPS.switching : JOIN_STEPS[status.step]}</p>
          <p className="text-slate-500">
            You don't have to do anything. When it's done, this page asks you to sign in again. Use your account from
            the primary. If something goes wrong, this server goes back to how it was.
          </p>
        </div>
      ) : (
        <>
          <p className="text-sm text-slate-600 mb-4">
            On the primary, click <strong>Add Server</strong> and enter the two values it shows. Everything stored on
            this server is replaced with a copy from the primary.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
            <Field label="Primary URL">
              <input className="input" placeholder="https://classguard.yourdomain.org"
                value={primaryUrl} onChange={e => setPrimaryUrl(e.target.value)} />
            </Field>
            <Field label="Invite Token">
              <input className="input" placeholder="Paste the token from the primary"
                value={token} onChange={e => setToken(e.target.value)} />
            </Field>
          </div>

          {status?.state === 'failed' && !join.isPending && (
            <p role="alert" className="text-sm mb-3 text-red-700">Joining didn't work. {status.error} To try again, make a new invite.</p>
          )}
          {join.error && <p role="alert" className="text-sm mb-3 text-red-700">{join.error.message}</p>}

          <button type="button" onClick={start} disabled={join.isPending || !primaryUrl.trim() || !token.trim()} className="btn-primary">
            {join.isPending ? 'Joining…' : 'Join Cluster'}
          </button>
        </>
      )}
      </div>
    </div>
  );
}
