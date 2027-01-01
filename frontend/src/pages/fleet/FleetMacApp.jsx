import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { downloadFile } from '../../lib/download';
import { LocationBadge } from '../admin/LostMacs';
import MacLocationMode from './MacLocationMode';
import MacAppUseMode from './MacAppUseMode';

const BASE = import.meta.env.VITE_API_URL || '';

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs}h ago` : `${Math.round(hrs / 24)}d ago`;
}

function SettingsCard({ info }) {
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
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">Macs pick up changes within about a minute.</p>
      </div>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.gate_enabled}
          onChange={e => set('gate_enabled', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Cover the screen until Screen Recording is on</span>
          <span className="block text-sm text-slate-500">
            Students see setup steps and can't use the Mac until they turn the permission on. Then it goes away by itself.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.gate_location}
          onChange={e => set('gate_location', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Cover the screen until Location is on</span>
          <span className="block text-sm text-slate-500">
            The same setup screen for the Location permission, so a Mac can already be found when it goes missing. Macs
            with Location Services turned off altogether aren't covered, because a student may not be able to turn it on.
          </span>
        </span>
      </label>

      <p className="text-sm text-slate-600">
        The setup screen never covers a Mac that your MDM or inventory assigns to a staff account or to someone in a
        Google OU set to never lock (Integrations &gt; Google Workspace &gt; Rules by OU), or one you mark
        "Never cover" in the list below.
      </p>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.gate_administrators}
          onChange={e => set('gate_administrators', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Also cover Macs while an administrator is signed in</span>
          <span className="block text-sm text-slate-500">
            Leave this off unless your students have administrator accounts on their Macs. Otherwise you could cover your own screen.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.chrome_only}
          onChange={e => set('chrome_only', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Close browsers other than Google Chrome</span>
          <span className="block text-sm text-slate-500">
            On Macs assigned to students. ClassGuard filters single pages in Chrome only, so Safari, Firefox and others
            get around that. Nothing is closed on a Mac without Chrome. Needs version 0.5.0 of the app.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.site_filter}
          onChange={e => set('site_filter', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Filter websites in every app</span>
          <span className="block text-sm text-slate-500">
            Blocks whole sites by name in Safari, Firefox and all other apps, on and off campus, on Macs assigned to
            students. It can't see single pages, so keep the Chrome extension. After turning this on, download the
            profile again and push it with your MDM. Needs version 0.5.0 of the app.
          </span>
        </span>
      </label>

      <label className="flex items-start gap-3">
        <input
          type="checkbox" className="mt-1" checked={form.auto_update}
          onChange={e => set('auto_update', e.target.checked)}
        />
        <span>
          <span className="block text-sm font-medium text-slate-800">Keep the app up to date</span>
          <span className="block text-sm text-slate-500">
            After you update this server, each Mac installs the matching app by itself, usually within an hour of being online.
          </span>
        </span>
      </label>

      <p className="text-sm text-slate-600">
        Staff get past a locked Mac with their own code. See <Link className="text-blue-600 hover:underline" to="/fleet/override-codes">Staff Override Codes</Link>.
      </p>

      <div className="grid sm:grid-cols-2 gap-4">
        <div>
          <label className="label" htmlFor="mac-org">School name</label>
          <input
            id="mac-org" className="input w-full" value={form.organization_name} placeholder={info.organization_name}
            onChange={e => set('organization_name', e.target.value)}
          />
        </div>
        <div>
          <label className="label" htmlFor="mac-server">Server address</label>
          <input
            id="mac-server" className="input w-full" value={form.server_url}
            placeholder={info.server_url || 'https://classguard.example.org'}
            onChange={e => set('server_url', e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-slate-500">
        Leave these blank to use the school name from Settings and the domain from your TLS certificate. With two
        servers, use the name that points to the shared (VRRP) address. An IP address won't work, because Macs only
        connect to a trusted certificate.
      </p>

      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        {save.isSuccess && <span className="text-sm text-green-700" role="status">Saved</span>}
      </div>
    </form>
  );
}

function ProfileStatus({ profile }) {
  const date = profile.downloaded_at && new Date(profile.downloaded_at).toLocaleDateString();
  if (profile.status === 'current') {
    return <p className="mt-2">Nothing has changed since it was last downloaded ({date}), as <span className="font-mono break-all">{profile.file}</span>.</p>;
  }
  return (
    <p className="mt-2 rounded bg-amber-50 border border-amber-200 text-amber-900 px-3 py-2">
      {profile.status === 'changed'
        ? `The profile has changed since it was last downloaded (${date}). Download it again and push it with your MDM.`
        : "This profile hasn't been downloaded since ClassGuard started keeping track. If your Macs have an older one, download it again and push it with your MDM."}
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
      <div className="card p-5">
        <h2 className="font-semibold text-slate-900 mb-1">Install on Macs</h2>
        <p className="text-sm text-slate-600">
          {info.version
            ? 'Set the server address first. The downloads carry it, so each Mac knows where to connect.'
            : "This version of ClassGuard doesn't include the Mac app yet. It will appear here after an update."}
        </p>
      </div>
    );
  }

  return (
    <div className="card p-5 space-y-5">
      <div>
        <h2 className="font-semibold text-slate-900">Install on Macs</h2>
        <p className="text-sm text-slate-500">
          Version {info.version}. Macs will connect to <span className="font-mono">{info.server_url}</span>.
        </p>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800 mb-2">With Mosyle or another MDM</h3>
        <ol className="list-decimal pl-5 space-y-3 text-sm text-slate-600">
          <li>
            <p className="mb-2">Add this as a custom profile. It connects the Mac to your server and lets students turn on the permission themselves.</p>
            <button className="btn-secondary btn-sm" onClick={() => get('profile', info.profile.file)}>Download profile</button>
            <ProfileStatus profile={info.profile} />
          </li>
          <li>
            <p className="mb-2">Then add the app package. If your MDM installs from a link, use the link instead.</p>
            <div className="flex flex-wrap gap-2">
              <a className="btn-secondary btn-sm" href={`${BASE}/api/v1/mac-app/ClassGuard.pkg`}>Download app</a>
              <button
                className="btn-secondary btn-sm"
                onClick={() => navigator.clipboard.writeText(info.package_url)
                  .then(() => setCopied(true), () => setError(`Copy this link: ${info.package_url}`))}
              >
                {copied ? 'Copied' : 'Copy app link'}
              </button>
            </div>
          </li>
        </ol>
      </div>

      <div>
        <h3 className="text-sm font-semibold text-slate-800 mb-2">By hand</h3>
        <p className="text-sm text-slate-600 mb-2">
          Download the installer on the Mac, then run this in Terminal from an administrator account. Without the
          profile, macOS also asks for an administrator to turn on the permission.
        </p>
        <pre className="bg-slate-100 rounded px-3 py-2 text-xs overflow-x-auto mb-2">sudo bash ~/Downloads/install-classguard.sh</pre>
        <button className="btn-secondary btn-sm" onClick={() => get('install-script', 'install-classguard.sh')}>Download installer</button>
      </div>

      <p className="text-xs text-slate-500">Keep the profile and installer private. They contain the key your Macs use to connect.</p>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}

function PermissionBadge({ value }) {
  if (value === true)  return <span className="badge-green">On</span>;
  if (value === false) return <span className="badge-red">Off</span>;
  return <span className="badge-slate">Unknown</span>;
}

const isOlder = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

// How "Update now" went on this Mac. null when nobody asked for the latest version.
function updateState(d, latest) {
  if (!latest || d.update_version !== latest) return null;
  if (!d.can_update_now) return 'done';
  if (d.update_error) return 'failed';
  return d.online ? 'updating' : 'offline';
}
const UPDATE_BADGES = {
  updating: ['badge-blue', 'Updating now'],
  offline:  ['badge-yellow', 'Updates when online'],
};

function VersionCell({ device, latest, autoUpdate }) {
  const [style, label] = UPDATE_BADGES[updateState(device, latest)] || [];
  const behind = latest && device.app_version && isOlder(device.app_version, latest);
  // 0.3.0 was the first version that could update itself.
  const canUpdate = behind && autoUpdate && !isOlder(device.app_version, '0.3.0');
  return (
    <>
      {device.app_version || '—'}
      {behind && !device.update_error && (
        <span className={`${style || 'badge-yellow'} ml-2`}>{label || (canUpdate ? 'Updates within an hour' : 'Update available')}</span>
      )}
      {behind && device.update_error && (
        <>
          <span className="badge-red ml-2">Update failed</span>
          <div className="text-xs text-slate-500 whitespace-normal max-w-56 mt-1">{device.update_error}</div>
        </>
      )}
    </>
  );
}

function SetupScreenCell({ device }) {
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: never_cover => api.patch(`/mac-app/devices/${encodeURIComponent(device.serial_number)}`, { never_cover }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mac-app-devices'] }),
  });
  if (device.never_locked) return <span title="Assigned to staff, or to someone in a Google OU set to never lock">Never (by account)</span>;
  const name = device.computer_name || device.serial_number;
  return (
    <>
      {device.never_cover ? 'Never' : 'When needed'}
      <button
        className="block text-xs text-blue-600 hover:underline" disabled={change.isPending}
        aria-label={device.never_cover ? `Cover ${name} when needed` : `Never cover ${name}`}
        onClick={() => change.mutate(!device.never_cover)}
      >
        {device.never_cover ? 'Cover when needed' : 'Never cover'}
      </button>
      {change.isError && <div className="text-xs text-red-600" role="alert">{change.error.message}</div>}
    </>
  );
}

// Time since the last restart. Sleep counts, so it can be longer than the Mac was in use.
function UptimeCell({ device }) {
  if (!device.booted_at) return '—';
  const restarted = new Date(device.booted_at);
  const label = restarted.toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
  if (!device.online) return <span className="text-slate-500" title={label}>Restarted {restarted.toLocaleDateString()}</span>;
  const mins = Math.max(0, Math.floor((Date.now() - restarted.getTime()) / 60000));
  const [days, hours] = [Math.floor(mins / 1440), Math.floor((mins % 1440) / 60)];
  return <span title={`Restarted ${label}`}>{days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins % 60}m` : `${mins}m`}</span>;
}

function KeyConflict({ device }) {
  const qc = useQueryClient();
  const reset = useMutation({
    mutationFn: () => api.post(`/mac-app/devices/${encodeURIComponent(device.serial_number)}/reset-key`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mac-app-devices'] }),
  });
  if (!device.key_conflict_at) return null;
  return (
    <div className="text-xs text-slate-600 whitespace-normal max-w-64 mt-1">
      <span className="badge-yellow">Key doesn't match</span>
      <p className="mt-1">
        Something reported as this Mac without its key ({timeAgo(device.key_conflict_at)}). If this Mac was just erased
        or reinstalled, allow its new key.
      </p>
      <button className="text-blue-600 hover:underline" disabled={reset.isPending} onClick={() => reset.mutate()}>Allow new key</button>
      {reset.isError && <p className="text-red-600" role="alert">{reset.error.message}</p>}
    </div>
  );
}

function SiteFilterCell({ device }) {
  if (device.filter_update) {
    const since = new Date(device.filter_update_since).toLocaleDateString([], { dateStyle: 'medium' });
    return (
      <>
        <span className="badge-yellow">{device.filter_update === 'restart' ? 'Waiting for a restart' : 'New version waiting'}</span>
        <div className="text-xs text-slate-500 whitespace-normal max-w-56 mt-1">
          Since {since}. {device.filter_update === 'restart'
            ? 'macOS finishes updating the filter when this Mac restarts.'
            : 'It goes in after school hours, when nobody is using this Mac.'}
        </div>
      </>
    );
  }
  if (device.site_filter_on) return <span className="badge-green">On</span>;
  return (
    <>
      <span className="badge-slate">Off</span>
      {device.site_filter_error && <div className="text-xs text-slate-500 whitespace-normal max-w-56 mt-1">{device.site_filter_error}</div>}
    </>
  );
}

function DevicesCard({ version, autoUpdate, siteFilter }) {
  const qc = useQueryClient();
  const { data: devices = [], isLoading, error } = useQuery({
    queryKey: ['mac-app-devices'],
    queryFn: () => api.get('/mac-app/devices'),
    refetchInterval: 30_000,
  });
  const remove = useMutation({
    mutationFn: serial => api.delete(`/mac-app/devices/${encodeURIComponent(serial)}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['mac-app-devices'] }),
  });
  const missing = devices.filter(d => d.screen_recording === false).length;
  const [onlyRestart, setOnlyRestart] = useState(false);
  const restart = devices.filter(d => d.filter_update === 'restart');
  const shown = onlyRestart && restart.length > 0 ? restart : devices;

  const { can } = useAuth();
  const mayUpdate = can('mac_app_update.edit');
  const [ticked, setTicked] = useState([]);
  const updatable = devices.filter(d => d.can_update_now);
  const chosen = updatable.filter(d => ticked.includes(d.serial_number)).map(d => d.serial_number);
  const updateNow = useMutation({
    mutationFn: serial_numbers => api.post('/mac-app/devices/update', { serial_numbers }),
    onSuccess: () => { setTicked([]); qc.invalidateQueries({ queryKey: ['mac-app-devices'] }); },
  });
  const askUpdate = (serials, who) => window.confirm(
    `Update ${who} to version ${version} now?\n\n`
    + 'Only ClassGuard restarts. Other apps stay open, and nothing unsaved is lost.'
    + (siteFilter ? ' If the website filter changes too, internet connections can drop for a moment.' : '')
  ) && updateNow.mutate(serials);
  const states = devices.map(d => updateState(d, version));
  const count = state => states.filter(s => s === state).length;
  const progress = [[count('done'), 'done'], [count('updating'), 'updating'], [count('offline'), 'offline'], [count('failed'), 'failed']]
    .filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(', ');

  return (
    <div className="card">
      <div className="p-5">
        <h2 className="font-semibold text-slate-900">Macs with ClassGuard</h2>
        <p className="text-sm text-slate-500">
          {isLoading ? 'Loading…'
            : error ? error.message
            : devices.length === 0 ? 'None yet. A Mac appears here about a minute after ClassGuard is installed on it.'
            : `${devices.length} total, ${missing} with Screen Recording off.`}
        </p>
        {restart.length > 0 && (
          <p className="text-sm text-amber-800 mt-1">
            {restart.length} {restart.length === 1 ? 'is' : 'are'} waiting for a restart to finish updating the website filter.{' '}
            <button className="text-blue-600 hover:underline" aria-pressed={onlyRestart} onClick={() => setOnlyRestart(!onlyRestart)}>
              {onlyRestart ? 'Show all Macs' : 'Show only these'}
            </button>
          </p>
        )}
        {remove.isError && <p className="text-sm text-red-600 mt-1" role="alert">{remove.error.message}</p>}
        {mayUpdate && updatable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button
              className="btn-primary" disabled={updateNow.isPending}
              onClick={() => (chosen.length
                ? askUpdate(chosen, chosen.length === 1 ? '1 Mac' : `${chosen.length} Macs`)
                : askUpdate(undefined, updatable.length === 1 ? 'the Mac that needs it' : `all ${updatable.length} Macs that need it`))}
            >
              {chosen.length ? `Update ${chosen.length} selected now` : `Update all now (${updatable.length})`}
            </button>
            <span className="text-xs text-slate-500">Or tick the Macs you want. Students can&apos;t put it off.</span>
          </div>
        )}
        {progress && <p className="text-sm text-slate-600 mt-2" role="status">Update now, version {version}: {progress}.</p>}
        {updateNow.isError && <p className="text-sm text-red-600 mt-1" role="alert">{updateNow.error.message}</p>}
      </div>
      {devices.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
                {mayUpdate && <th className="pl-4 py-2"><span className="sr-only">Select</span></th>}
                {['Mac', 'Signed in', 'Screen Recording', 'Location', ...(siteFilter ? ['Site filter'] : []), 'Setup screen', 'Profile', 'macOS', 'App', 'Uptime', 'Last seen', ''].map(h => (
                  <th key={h} className="px-4 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {shown.map(d => (
                <tr key={d.serial_number}>
                  {mayUpdate && (
                    <td className="pl-4 py-2">
                      {d.can_update_now && (
                        <input
                          type="checkbox" aria-label={`Select ${d.computer_name || d.serial_number}`}
                          checked={ticked.includes(d.serial_number)}
                          onChange={e => setTicked(e.target.checked ? [...ticked, d.serial_number] : ticked.filter(s => s !== d.serial_number))}
                        />
                      )}
                    </td>
                  )}
                  <td className="px-4 py-2">
                    <div className="font-medium text-slate-800">{d.computer_name || d.serial_number}</div>
                    <div className="text-xs text-slate-500">{d.serial_number}{d.assigned_user && ` · ${d.assigned_user}`}</div>
                    <KeyConflict device={d} />
                  </td>
                  <td className="px-4 py-2">{d.console_user || '—'}</td>
                  <td className="px-4 py-2"><PermissionBadge value={d.screen_recording} /></td>
                  <td className="px-4 py-2 whitespace-nowrap"><LocationBadge value={d.location_status} /></td>
                  {siteFilter && <td className="px-4 py-2"><SiteFilterCell device={d} /></td>}
                  <td className="px-4 py-2 whitespace-nowrap"><SetupScreenCell device={d} /></td>
                  <td className="px-4 py-2">{d.has_profile ? 'Yes' : 'No'}</td>
                  <td className="px-4 py-2">{d.os_version || '—'}</td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    <VersionCell device={d} latest={version} autoUpdate={autoUpdate} />
                  </td>
                  <td className="px-4 py-2 whitespace-nowrap"><UptimeCell device={d} /></td>
                  <td className="px-4 py-2 whitespace-nowrap">
                    {d.online ? <span className="badge-green">Online</span> : timeAgo(d.last_seen_at)}
                    <div className="text-xs text-slate-500">{d.last_ip?.replace('::ffff:', '')}</div>
                  </td>
                  <td className="px-4 py-2 text-right">
                    {!d.online && (
                      <button
                        className="text-xs text-slate-500 hover:text-red-600" disabled={remove.isPending}
                        aria-label={`Remove ${d.computer_name || d.serial_number} from the list`}
                        onClick={() => remove.mutate(d.serial_number)}
                      >
                        Remove
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function FleetMacApp() {
  const { data: info, error } = useQuery({ queryKey: ['mac-app'], queryFn: () => api.get('/mac-app') });

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Mac App</h1>
        <p className="text-slate-500 text-sm">
          ClassGuard for Mac runs on student Macs and is managed from here. It handles the Screen Recording and
          Location permissions, helps find lost Macs, reports which apps are used, and lets teachers lock a Mac, block
          apps and see the whole screen. It can also filter websites in every app.
        </p>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {info && (
        <>
          <SettingsCard info={info} />
          <MacLocationMode key={info.location_mode} info={info} />
          <MacAppUseMode key={`use-${info.app_use_mode}`} info={info} />
          <InstallCard info={info} />
          <DevicesCard version={info.version} autoUpdate={info.auto_update} siteFilter={info.site_filter} />
        </>
      )}
    </div>
  );
}
