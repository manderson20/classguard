import InstructionsLink from '../../../components/InstructionsLink';
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../../lib/api';
import { SectionHeader } from '../../../components/page/PageHeader';
import { Field, Form, daysUntil } from './parts';

export default function Certificate({ may }) {
  const qc = useQueryClient();
  const [form, setForm]   = useState(null);
  const [manualRecord, setManualRecord] = useState(null);
  const [actionError, setActionError]   = useState('');

  const { data: tls = {} } = useQuery({
    queryKey: ['tls-config'],
    queryFn:  () => api.get('/tls'),
    refetchInterval: 30_000,
  });

  const cfg = form || tls;
  const set = (k, v) => setForm(p => ({ ...(p || tls), [k]: v }));

  const save = useMutation({
    mutationFn: () => api.put('/tls', form || tls),
    onMutate:   () => setActionError(''),
    onSuccess:  async () => { await qc.invalidateQueries({ queryKey: ['tls-config'] }); setForm(null); },
    onError:    err => setActionError(err.message),
  });

  const issue = useMutation({
    // Issuing reads the persisted DB config, not whatever's selected in the
    // form locally — save any pending edits first so "change provider, hit
    // Issue" in one motion issues against what's actually on screen, instead
    // of silently re-issuing with whatever provider was last saved.
    mutationFn: async () => {
      if (form) await api.put('/tls', form);
      return api.post('/tls/issue');
    },
    onMutate:   () => setActionError(''),
    onSuccess:  () => { setForm(null); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const manualStart = useMutation({
    mutationFn: async () => {
      if (form) await api.put('/tls', form);
      return api.post('/tls/manual/start');
    },
    onMutate:   () => setActionError(''),
    onSuccess:  (data) => { setForm(null); setManualRecord(data); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const manualConfirm = useMutation({
    mutationFn: () => api.post('/tls/manual/confirm'),
    onMutate:   () => setActionError(''),
    onSuccess:  () => { setManualRecord(null); qc.invalidateQueries({ queryKey: ['tls-config'] }); },
    onError:    err => setActionError(err.message),
  });

  const pendingManual = manualRecord || tls.manual_challenge;
  const daysLeft = daysUntil(tls.cert_expires_at);
  const manual = (cfg.provider || 'manual') === 'manual';
  const inUse = !!(tls.domain && tls.cert_pem_set);
  const automatic = ['cloudflare', 'route53', 'http01'].includes(cfg.provider);

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader title="TLS Certificate">A free certificate from Let&apos;s Encrypt, used by every server.</SectionHeader>
      {actionError && <p role="alert" className="text-sm px-4 py-3 rounded-xl border bg-red-50 border-red-200 text-red-800">{actionError}</p>}
      {tls.cert_pem_set && (
        <div className={`text-sm px-4 py-3 rounded-xl border ${daysLeft != null && daysLeft < 14 ? 'bg-amber-50 border-amber-200 text-amber-800' : 'bg-green-50 border-green-200 text-green-800'}`}>
          Certificate active, expires {tls.cert_expires_at ? new Date(tls.cert_expires_at).toLocaleDateString() : '—'}
          {daysLeft != null && ` (${daysLeft} days)`}
        </div>
      )}
      {tls.last_error && (
        <div className="text-sm px-4 py-3 rounded-xl border bg-red-50 border-red-200 text-red-800">{tls.last_error}</div>
      )}

      <Form may={may}>
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="Domain" hint={inUse ? <>In use. Change it under <Link to="/admin/ha/site-address" className="text-primary-700 underline">Site Address</Link>, so that devices keep working.</> : 'The public name of the shared address'}>
            <input className="input" disabled={inUse} value={cfg.domain || ''} onChange={e => set('domain', e.target.value)} placeholder="classguard.district.org" />
          </Field>
          <Field label="Contact Email" hint="Where Let's Encrypt sends expiry notices">
            <input className="input" value={cfg.acme_email || ''} onChange={e => set('acme_email', e.target.value)} placeholder="it@district.org" />
          </Field>
          <Field label="Validation Method">
            <select className="input" value={cfg.provider || 'manual'} onChange={e => set('provider', e.target.value)}>
              <option value="manual">Manual DNS Record</option>
              <option value="cloudflare">Cloudflare DNS</option>
              <option value="route53">AWS Route 53 DNS</option>
              <option value="http01">Port 80 and 443, Without DNS Provider</option>
            </select>
          </Field>
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-800 cursor-pointer">
          <input type="checkbox" className="w-4 h-4 rounded" checked={cfg.enabled === true} onChange={e => set('enabled', e.target.checked)} />
          Serve HTTPS With This Certificate
        </label>

        {cfg.provider === 'cloudflare' && (
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Cloudflare API Token" hint={tls.cloudflare_api_token_set ? 'Set. Leave it blank to keep it.' : 'Needs the Zone:DNS:Edit permission'}>
              <input type="password" className="input" value={cfg.cloudflare_api_token || ''} onChange={e => set('cloudflare_api_token', e.target.value)} placeholder={tls.cloudflare_api_token_set ? '••••••••' : ''} />
            </Field>
            <Field label="Zone ID" hint="Optional, found from the domain">
              <input className="input" value={cfg.cloudflare_zone_id || ''} onChange={e => set('cloudflare_zone_id', e.target.value)} />
            </Field>
          </div>
        )}

        {cfg.provider === 'route53' && (
          <div className="grid md:grid-cols-2 gap-4">
            <Field label="Access Key ID">
              <input className="input" value={cfg.route53_access_key_id || ''} onChange={e => set('route53_access_key_id', e.target.value)} />
            </Field>
            <Field label="Secret Access Key" hint={tls.route53_secret_access_key_set ? 'Set. Leave it blank to keep it.' : undefined}>
              <input type="password" className="input" value={cfg.route53_secret_access_key || ''} onChange={e => set('route53_secret_access_key', e.target.value)} placeholder={tls.route53_secret_access_key_set ? '••••••••' : ''} />
            </Field>
            <Field label="Hosted Zone ID" hint="Optional, found from the domain">
              <input className="input" value={cfg.route53_hosted_zone_id || ''} onChange={e => set('route53_hosted_zone_id', e.target.value)} />
            </Field>
          </div>
        )}

        {cfg.provider === 'http01' && (
          <div>
            <p className="text-sm text-slate-600">
              Let's Encrypt connects to <strong>this server on port 80</strong>. Forward ports 80 and 443 to it, and
              point the domain at your public address. <InstructionsLink to="ha-cluster" />
            </p>
          </div>
        )}

        {manual && pendingManual && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
            <p className="text-sm text-blue-900 font-medium mb-2">{pendingManual.records.length === 1 ? 'Add This TXT Record to Your DNS Zone:' : pendingManual.records.length ? 'Add These TXT Records to Your DNS Zone:' : 'No DNS Record Is Needed This Time.'}</p>
            {pendingManual.records.map(r => (
              <div key={r.recordName} className="bg-white border border-blue-200 rounded p-3 font-mono text-xs space-y-1 mb-3">
                <div><span className="text-slate-400">Name:</span> {r.recordName}</div>
                <div className="break-all"><span className="text-slate-400">Value:</span> {r.recordValue}</div>
              </div>
            ))}
            {may && <button type="button" onClick={() => manualConfirm.mutate()} disabled={manualConfirm.isPending} className="btn-primary">{manualConfirm.isPending ? 'Verifying…' : 'Verify and Issue'}</button>}
          </div>
        )}

        {may && (
          <div className="flex flex-wrap items-center gap-3">
            {automatic && (
              <button type="button" onClick={() => issue.mutate()} disabled={issue.isPending || !cfg.domain} className="btn-primary">
                {issue.isPending ? 'Issuing…' : tls.cert_pem_set ? 'Renew Certificate' : 'Issue Certificate'}
              </button>
            )}
            {manual && !pendingManual && (
              <button type="button" onClick={() => manualStart.mutate()} disabled={manualStart.isPending || !cfg.domain} className="btn-primary">
                {manualStart.isPending ? 'Requesting…' : 'Get DNS Record'}
              </button>
            )}
            <button type="button" onClick={() => save.mutate()} disabled={save.isPending} className="btn-secondary">{save.isPending ? 'Saving…' : 'Save Settings'}</button>
            {save.isSuccess && !form && <span role="status" className="text-sm font-medium text-green-700">Saved!</span>}
          </div>
        )}
      </Form>

      <p className="text-sm text-slate-500 max-w-3xl">
        With a DNS provider or by hand, Let&apos;s Encrypt checks a DNS record, so nothing has to be open to the internet.
      </p>
    </div>
  );
}
