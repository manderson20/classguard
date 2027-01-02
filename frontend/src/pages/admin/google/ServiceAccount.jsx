import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheckCircleOutline, mdiContentCopy } from '@mdi/js';
import api from '../../../lib/api';
import { useAuth } from '../../../contexts/AuthContext';
import PageTitle from './PageTitle';

const SCOPES = [
  'admin.directory.user.readonly',
  'admin.directory.group.readonly',
  'admin.directory.orgunit.readonly',
  'admin.directory.device.chromeos.readonly',
  'presentations.readonly',
  'drive.readonly',
  'drive.file',
  'chrome.management.policy.readonly',
].map(s => `https://www.googleapis.com/auth/${s}`);

function Field({ label, children }) {
  return <label className="block text-sm font-medium text-slate-700"><span className="block mb-1">{label}</span>{children}</label>;
}

export default function ServiceAccount({ status }) {
  const { can } = useAuth();
  const mayEdit = can('settings.edit');
  const qc = useQueryClient();
  const [form, setForm]     = useState({ google_service_account_json: '', google_superadmin_email: '', google_customer_id: '' });
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState(null);
  const [copied, setCopied] = useState(false);

  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn:  () => api.get('/settings').catch(() => ({})),
  });
  useEffect(() => {
    if (!appSettings) return;
    setForm({
      google_service_account_json: '', // never filled in with the saved key
      google_superadmin_email:     appSettings.google_superadmin_email || '',
      google_customer_id:          appSettings.google_customer_id      || '',
    });
  }, [appSettings]);
  const keySaved = !!appSettings?.google_service_account_json || !!status.google?.configured;
  const input = (key, placeholder) => ({
    value: form[key], placeholder, disabled: !mayEdit,
    onChange: e => setForm(f => ({ ...f, [key]: e.target.value })),
  });

  const save = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const body = { ...form };
      if (!body.google_service_account_json) delete body.google_service_account_json; // blank keeps the saved key
      await api.put('/settings', body);
      qc.invalidateQueries({ queryKey: ['app-settings'] });
      qc.invalidateQueries({ queryKey: ['integrations-status'] });
      setMessage({ ok: true, text: 'Saved' });
    } catch (e) {
      setMessage({ text: e.message || 'This could not be saved.' });
    } finally {
      setSaving(false);
    }
  };
  const copy = async () => {
    // Google Admin takes them all at once, separated by commas.
    await navigator.clipboard.writeText(SCOPES.join(','));
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  return (
    <div>
      <PageTitle title="Service Account" guide>Lets ClassGuard read users, groups, Chromebooks, bookmarks and Google Slides.</PageTitle>
      <div className="card p-5 flex flex-col gap-4">
        {keySaved && <div className="text-sm text-green-700 font-medium inline-flex items-center gap-1.5"><Icon path={mdiCheckCircleOutline} size={0.7}/>Key Saved</div>}
        <Field label="Service Account Key">
          <textarea rows={4} className="input font-mono text-xs" {...input('google_service_account_json', keySaved ? 'Leave blank to keep the saved key' : 'Paste the whole key file')}/>
        </Field>
        <div className="grid md:grid-cols-2 gap-4">
          <Field label="Super Admin Email"><input type="email" className="input" {...input('google_superadmin_email', 'admin@school.org')}/></Field>
          <Field label="Customer ID (Optional)"><input className="input" {...input('google_customer_id', 'Leave blank for your own domain')}/></Field>
        </div>
        {mayEdit && (
          <div className="flex items-center gap-3">
            <button onClick={save} disabled={saving} className="btn-primary text-sm">{saving ? 'Saving…' : 'Save'}</button>
            {message && <span className={`text-sm font-medium ${message.ok ? 'text-green-700' : 'text-red-600'}`}>{message.text}</span>}
          </div>
        )}
      </div>

      <div className="card p-5 mt-4">
        <div className="flex items-start justify-between gap-4 mb-3">
          <div>
            <h3 className="font-semibold text-slate-900">Google Permissions</h3>
            <p className="text-sm text-slate-500 mt-0.5">Paste these into Domain-Wide Delegation in Google Admin.</p>
          </div>
          <button onClick={copy} className="btn-secondary text-sm inline-flex items-center gap-1.5 whitespace-nowrap">
            <Icon path={mdiContentCopy} size={0.6}/>{copied ? 'Copied' : 'Copy All'}
          </button>
        </div>
        <pre className="bg-slate-800 text-green-300 text-xs rounded-lg p-3 leading-5 overflow-auto">{SCOPES.join('\n')}</pre>
      </div>
    </div>
  );
}
