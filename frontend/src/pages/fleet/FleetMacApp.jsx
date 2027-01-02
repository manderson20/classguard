import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { downloadFile } from '../../lib/download';
import InstructionsLink from '../../components/InstructionsLink';
import PageHeader from '../../components/page/PageHeader';
import Tabs from '../../components/page/Tabs';
import MacLocationMode from './MacLocationMode';
import MacAppUseMode from './MacAppUseMode';
import MacAppDevices from './MacAppDevices';
import { Check, SaveRow } from './computerApp';

const BASE = import.meta.env.VITE_API_URL || '';

function SettingsCard({ info, mayEdit }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    server_url:        info.overrides.server_url || '',
    organization_name: info.overrides.organization_name || '',
    gate_enabled:      info.gate_enabled,
    gate_location:     info.gate_location,
    gate_administrators: info.gate_administrators,
    auto_update:       info.auto_update,
    chrome_only:       info.chrome_only,
    site_filter:       info.site_filter,
  });
  const set = (key, value) => { save.reset(); setForm(f => ({ ...f, [key]: value })); };

  const save = useMutation({
    mutationFn: () => api.put('/mac-app', form),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mac-app'] }),
  });

  return (
    <form className="card p-5 space-y-5" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">
          Macs pick up changes within about a minute. Macs assigned to staff, or to an OU set to never lock, are never covered. <InstructionsLink to="mac-app" />
        </p>
      </div>
      <div className="divide-y divide-slate-100">
        <Check title="Cover the Screen Until Screen Recording Is On" disabled={!mayEdit} checked={form.gate_enabled} onChange={e => set('gate_enabled', e.target.checked)}>
          Students see setup steps and can't use the Mac until they turn the permission on. Then it goes away by itself.
        </Check>
        <Check title="Cover the Screen Until Location Is On" disabled={!mayEdit} checked={form.gate_location} onChange={e => set('gate_location', e.target.checked)}>
          Also asks for the Location permission, so a Mac can be found when it goes missing.
        </Check>
        <Check title="Also Cover Macs While an Administrator Is Signed In" disabled={!mayEdit} checked={form.gate_administrators} onChange={e => set('gate_administrators', e.target.checked)}>
          Leave this off unless your students have administrator accounts on their Macs. Otherwise you could cover your own screen.
        </Check>
        <Check title="Close Browsers Other Than Google Chrome" disabled={!mayEdit} checked={form.chrome_only} onChange={e => set('chrome_only', e.target.checked)}>
          Closes Safari, Firefox and other browsers on student Macs that have Chrome. Needs version 0.5.0 of the app.
        </Check>
        <Check title="Filter Websites in Every App" disabled={!mayEdit} checked={form.site_filter} onChange={e => set('site_filter', e.target.checked)}>
          Blocks whole sites in every app on student Macs, on and off campus, and on the Macs of staff who have a{' '}
          <Link to="/help/staff-policies" className="text-primary-700 hover:underline">policy for staff</Link>. After turning it on, download the profile
          again and push it with your MDM.
        </Check>
        <Check title="Keep the App Up to Date" disabled={!mayEdit} checked={form.auto_update} onChange={e => set('auto_update', e.target.checked)}>
          After you update this server, each Mac installs the matching app by itself, usually within an hour of being online.
        </Check>
      </div>
      <div className="grid sm:grid-cols-2 gap-4">
        {[['organization_name', 'School Name', info.organization_name], ['server_url', 'Server Address', info.server_url || 'https://classguard.example.org']].map(([key, label, usual]) => (
          <label key={key} className="block">
            <span className="label">{label}</span>
            <input className="input" disabled={!mayEdit} value={form[key]} placeholder={usual} onChange={e => set(key, e.target.value)} />
          </label>
        ))}
        <p className="sm:col-span-2 text-xs text-slate-500 -mt-2">
          Leave blank to use your school&apos;s name and the domain of your TLS certificate. An IP address won&apos;t work.
        </p>
      </div>
      <p className="text-sm text-slate-600">
        Staff get past a locked Mac with their own code. See <Link className="text-primary-700 hover:underline" to="/fleet/override-codes">Staff Override Codes</Link>.
      </p>
      {mayEdit && <SaveRow save={save} />}
    </form>
  );
}

function ProfileStatus({ profile }) {
  const date = profile.downloaded_at && new Date(profile.downloaded_at).toLocaleDateString();
  if (profile.status === 'current') {
    return <p className="mt-2">Nothing has changed since it was last downloaded ({date}), as <span className="font-mono break-all">{profile.file}</span>.</p>;
  }
  return (
    <p className="mt-2 rounded bg-amber-50 text-amber-900 px-3 py-2">
      {profile.status === 'changed'
        ? `The profile has changed since it was last downloaded (${date}). Download it again and push it with your MDM.`
        : "This profile hasn't been downloaded since ClassHawk started keeping track. If your Macs have an older one, download it again and push it with your MDM."}
    </p>
  );
}

function InstallCard({ info }) {
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);
  const qc = useQueryClient();
  const get = (path, name) => {
    setError(null);
    downloadFile(`/mac-app/${path}`, name)
      .then(() => qc.invalidateQueries({ queryKey: ['mac-app'] }), err => setError(err.message));
  };

  if (!info.version || !info.server_url) {
    return (
      <div className="card p-5 max-w-3xl">
        <h2 className="font-semibold text-slate-900 mb-1">Install on Macs</h2>
        <p className="text-sm text-slate-600">
          {info.version
            ? 'Set the server address under Settings first. The downloads carry it, so each Mac knows where to connect.'
            : "This version of ClassHawk doesn't include the Mac app yet. It will appear here after an update."}
        </p>
      </div>
    );
  }

  return (
    <div className="card p-5 space-y-6 max-w-3xl">
      <div>
        <h2 className="font-semibold text-slate-900">Install on Macs</h2>
        <p className="text-sm text-slate-500">
          Version {info.version}. Macs will connect to <span className="font-mono">{info.server_url}</span>.
        </p>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800 mb-2">With Mosyle or Another MDM</h3>
        <ol className="list-decimal pl-5 space-y-3 text-sm text-slate-600">
          <li>
            <p className="mb-2">Add this as a custom profile. It connects the Mac to your server and lets students turn on the permission themselves.</p>
            <button className="btn-secondary btn-sm" onClick={() => get('profile', info.profile.file)}>Download Profile</button>
            <ProfileStatus profile={info.profile} />
          </li>
          <li>
            <p className="mb-2">Then add the app package. If your MDM installs from a link, use the link instead.</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn-secondary btn-sm" href={`${BASE}/api/v1/mac-app/ClassGuard.pkg`}>Download App</a>
              <button
                className="btn-secondary btn-sm"
                onClick={() => navigator.clipboard.writeText(info.package_url)
                  .then(() => setCopied(true), () => setError(`Copy this link: ${info.package_url}`))}
              >
                {copied ? 'Copied' : 'Copy App Link'}
              </button>
            </div>
          </li>
        </ol>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800 mb-2">By Hand</h3>
        <p className="text-sm text-slate-600 mb-2">
          Download the installer on the Mac, then run this in Terminal from an administrator account.
        </p>
        <pre className="bg-slate-100 rounded px-3 py-2 text-xs overflow-x-auto mb-2">sudo bash ~/Downloads/install-classguard.sh</pre>
        <button className="btn-secondary btn-sm" onClick={() => get('install-script', 'install-classguard.sh')}>Download Installer</button>
      </div>

      <p className="text-xs text-slate-500">Keep the profile and installer private. They contain the key your Macs use to connect.</p>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}

export default function FleetMacApp() {
  const { can } = useAuth();
  const mayEdit = can('mac_app.edit');
  const [tab, setTab] = useState('macs');
  const { data: info, error } = useQuery({ queryKey: ['mac-app'], queryFn: () => api.get('/mac-app') });

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Mac App">
        Sets up permissions on student Macs, records app use, finds lost Macs, and lets teachers lock Macs, block apps and
        see the screen.
      </PageHeader>
      <Tabs tabs={[['macs', 'Macs'], ['settings', 'Settings'], ['install', 'Install']]} value={tab} onChange={setTab} />
      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {info && tab === 'macs' && <MacAppDevices version={info.version} autoUpdate={info.auto_update} siteFilter={info.site_filter} />}
      {info && tab === 'settings' && (
        <div className="grid lg:grid-cols-2 gap-4 items-start">
          <SettingsCard info={info} mayEdit={mayEdit} />
          <div className="space-y-4">
            <MacLocationMode key={info.location_mode} info={info} />
            <MacAppUseMode key={`use-${info.app_use_mode}`} info={info} mayEdit={mayEdit} />
          </div>
        </div>
      )}
      {info && tab === 'install' && <InstallCard info={info} />}
    </div>
  );
}
