import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../../lib/api';
import { SectionHeader } from '../../../components/page/PageHeader';
import { Failed, Field, Form } from './parts';

// Off by default. A standby promotes itself once it has held the shared address
// and couldn't reach the primary for the whole waiting time. From three servers
// on, most of the others must agree (isPrimaryReachableByQuorum in ha.js). With
// two there is nobody to ask, and a standby that lost its own network looks the
// same as a primary that died.
export default function AutomaticPromotion({ may }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(null);
  const { data: saved } = useQuery({
    queryKey: ['ha-auto-promote-config'],
    queryFn:  () => api.get('/ha/auto-promote-config'),
  });
  const { data: nodes } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
  });
  const save = useMutation({
    mutationFn: () => api.put('/ha/auto-promote-config', draft),
    onSuccess:  async () => { await qc.invalidateQueries({ queryKey: ['ha-auto-promote-config'] }); setDraft(null); },
  });
  const cfg = { ...saved, ...draft };
  const set = value => { save.reset(); setDraft(d => ({ ...d, ...value })); };
  const others = Math.max(0, (nodes?.length || 1) - 1);
  const seconds = cfg.grace_seconds ?? 300;

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="Automatic Promotion">Lets a standby become the primary by itself when the primary stays away.</SectionHeader>
      {nodes && (others >= 2 ? (
        <p className="rounded-xl p-4 text-sm bg-blue-50 border border-blue-200 text-blue-900">
          This cluster has {others + 1} servers. A standby only promotes itself if most of the others can&apos;t reach the primary either.
        </p>
      ) : (
        <p className="rounded-xl p-4 text-sm bg-amber-50 border border-amber-300 text-amber-900">
          <span className="font-semibold">{others ? 'With only two servers, this can go wrong.' : 'There is no standby yet.'}</span>{' '}
          A standby on its own can&apos;t tell a dead primary from a broken network cable. If it promotes itself by mistake,
          both servers take changes, and you have to choose one and lose what the other saved. A third server prevents
          this, because the servers then have to agree.
        </p>
      ))}
      {saved && (
        <Form may={may}>
          <label className="flex items-center gap-2 text-sm font-medium text-slate-800 cursor-pointer">
            <input type="checkbox" className="w-4 h-4 rounded" checked={cfg.enabled === true} onChange={e => set({ enabled: e.target.checked })} />
            Turn On Automatic Promotion
          </label>
          <Field label="Waiting Time (Seconds)" hint="How long the primary must be away, without a break, before a standby takes over">
            <span className="flex items-center gap-2">
              <input type="number" min="60" className="input w-32" value={seconds} onChange={e => set({ grace_seconds: e.target.value })} />
              <span className="text-sm text-slate-500 font-normal">{Math.round(seconds / 60)} min</span>
            </span>
          </Field>
          {may && (
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => save.mutate()} disabled={!draft || save.isPending} className="btn-primary">{save.isPending ? 'Saving…' : 'Save'}</button>
              {save.isSuccess && <span role="status" className="text-sm font-medium text-green-700">Saved!</span>}
              <Failed error={save.error} />
            </div>
          )}
        </Form>
      )}
    </div>
  );
}
