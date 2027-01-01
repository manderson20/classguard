import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../../lib/api';
import FailoverPriorityList from '../../../components/FailoverPriorityList';
import SharedAddressStatus from '../../../components/SharedAddressStatus';
import { SectionHeader } from '../../../components/page/PageHeader';
import { Failed, Field, Form } from './parts';

const TRACKED = [
  ['track_classguard_api', 'Fail Over If the ClassGuard API Stops Responding', 'Needed for the primary to take the address back by itself', v => v !== false],
  ['track_freeradius', 'Fail Over If FreeRADIUS Stops Responding', 'Only if you use Network Access (RADIUS)', v => v === true],
];

export default function SharedAddress({ may }) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState(null);
  const { data: vrrp } = useQuery({
    queryKey: ['ha-vrrp'],
    queryFn:  () => api.get('/ha/vrrp'),
  });
  const save = useMutation({
    mutationFn: () => api.put('/ha/vrrp', { ...vrrp, ...draft }),
    onSuccess:  async () => {
      await qc.invalidateQueries({ queryKey: ['ha-vrrp'] });
      qc.invalidateQueries({ queryKey: ['ha-vip-status'] });
      setDraft(null);
    },
  });
  const cfg = { ...vrrp, ...draft };
  const set = (key, value) => { save.reset(); setDraft(d => ({ ...d, [key]: value })); };

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="Shared Address">One address that moves to another server when the one holding it stops.</SectionHeader>
      <SharedAddressStatus />
      {vrrp && (
        <Form may={may}>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            <Field label="Shared IP Address (VIP)" hint="The same for all servers">
              <input className="input" value={cfg.vip_address || ''} onChange={e => set('vip_address', e.target.value)} placeholder="10.0.0.10" />
            </Field>
            <Field label="Subnet Prefix Length">
              <input type="number" className="input" value={cfg.vip_prefix_len || 24} onChange={e => set('vip_prefix_len', parseInt(e.target.value))} min={1} max={32} />
            </Field>
            <Field label="Network Interface" hint="On every server">
              <input className="input" value={cfg.vip_interface || 'eth0'} onChange={e => set('vip_interface', e.target.value)} />
            </Field>
            <Field label="VRRP Instance Name">
              <input className="input" value={cfg.vrrp_instance_name || 'CLASSGUARD_APPS'} onChange={e => set('vrrp_instance_name', e.target.value)} />
            </Field>
            <Field label="Virtual Router ID" hint="1 to 255, used only once on this network">
              <input type="number" className="input" value={cfg.vrrp_virtual_router_id || 51} onChange={e => set('vrrp_virtual_router_id', parseInt(e.target.value))} min={1} max={255} />
            </Field>
            <Field label="VRRP Password" hint={vrrp.vrrp_auth_password_set ? 'Set. Leave it blank to keep it.' : undefined}>
              <input type="password" autoComplete="new-password" className="input" value={cfg.vrrp_auth_password || ''} onChange={e => set('vrrp_auth_password', e.target.value)} placeholder={vrrp.vrrp_auth_password_set ? '••••••••' : ''} />
            </Field>
          </div>
          <div className="flex flex-col gap-3">
            {TRACKED.map(([key, label, hint, on]) => (
              <label key={key} className="flex items-start gap-2 text-sm text-slate-800 cursor-pointer">
                <input type="checkbox" className="w-4 h-4 mt-0.5 rounded" checked={on(cfg[key])} onChange={e => set(key, e.target.checked)} />
                <span>{label}<span className="block text-xs text-slate-500">{hint}</span></span>
              </label>
            ))}
          </div>
          {may && (
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className="btn-primary">{save.isPending ? 'Saving…' : 'Save Shared Address'}</button>
              {save.isSuccess && <span role="status" className="text-sm font-medium text-green-700">Saved. Every server sets itself up within a few minutes.</span>}
              <Failed error={save.error} />
            </div>
          )}
        </Form>
      )}
      <div className="card p-5"><FailoverPriorityList /></div>
    </div>
  );
}
