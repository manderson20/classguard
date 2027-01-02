import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import { LocationBadge } from '../admin/LostMacs';
import EmptyRow from '../../components/page/EmptyRow';
import { isOlder, timeAgo } from './computerApp';

// How "Update now" went on this Mac. null when nobody asked for the latest version.
function updateState(d, latest) {
  if (!latest || d.update_version !== latest) return null;
  if (!d.can_update_now) return 'done';
  if (d.update_error) return 'failed';
  return d.online ? 'updating' : 'offline';
}

function VersionCell({ device, latest, autoUpdate }) {
  const behind = latest && device.app_version && isOlder(device.app_version, latest);
  // 0.3.0 was the first version that could update itself.
  const canUpdate = behind && autoUpdate && !isOlder(device.app_version, '0.3.0');
  const state = updateState(device, latest);
  let status = null;
  if (behind && device.update_error) status = <Status kind="bad">Update Failed</Status>;
  else if (behind && state === 'updating') status = <Status kind="wait">Updating Now</Status>;
  else if (behind && state === 'offline') status = <Status kind="wait">Updates When Online</Status>;
  else if (behind) status = canUpdate ? <Status kind="wait">Updates Within an Hour</Status> : <Status kind="warn">Update Available</Status>;
  return (
    <>
      <span className="text-slate-900">{device.app_version || '—'}</span>
      {status && <div>{status}</div>}
      {behind && device.update_error && <div className="text-xs text-slate-500 max-w-56">{device.update_error}</div>}
      {!device.has_profile && <div><Status kind="warn">No Profile</Status></div>}
    </>
  );
}

// Time since the last restart. Sleep counts, so it can be longer than the Mac was in use.
function uptime(device) {
  const restarted = new Date(device.booted_at);
  if (!device.online) return `Restarted ${restarted.toLocaleDateString()}`;
  const mins = Math.max(0, Math.floor((Date.now() - restarted.getTime()) / 60000));
  const [days, hours] = [Math.floor(mins / 1440), Math.floor((mins % 1440) / 60)];
  return `Uptime ${days ? `${days}d ${hours}h` : hours ? `${hours}h ${mins % 60}m` : `${mins}m`}`;
}

function SiteFilterCell({ device }) {
  if (device.filter_update) {
    const since = new Date(device.filter_update_since).toLocaleDateString([], { month: 'short', day: 'numeric' });
    const [label, why] = device.filter_update === 'restart'
      ? ['Waiting for a Restart', 'The next restart finishes it.']
      : ['New Version Waiting', 'Goes in after school hours.'];
    return <><Status kind="wait">{label}</Status><div className="text-xs text-slate-500">Since {since}. {why}</div></>;
  }
  if (device.site_filter_on) return <Status kind="good">On</Status>;
  return (
    <>
      <Status kind="off">Off</Status>
      {device.site_filter_error && <div className="text-xs text-slate-500 max-w-56">{device.site_filter_error}</div>}
    </>
  );
}

const PERMISSION = { true: ['good', 'On'], false: ['bad', 'Off'] };

export default function MacAppDevices({ version, autoUpdate, siteFilter }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayUpdate = can('mac_app_update.edit');
  const mayEdit = can('mac_app.edit');
  const refresh = () => qc.invalidateQueries({ queryKey: ['mac-app-devices'] });
  const { data: devices = [], isLoading, error } = useQuery({
    queryKey: ['mac-app-devices'],
    queryFn: () => api.get('/mac-app/devices'),
    refetchInterval: 30_000,
  });
  const path = d => `/mac-app/devices/${encodeURIComponent(d.serial_number)}`;
  const remove = useMutation({ mutationFn: d => api.delete(path(d)), onSuccess: refresh });
  const cover  = useMutation({ mutationFn: d => api.patch(path(d), { never_cover: !d.never_cover }), onSuccess: refresh });
  const newKey = useMutation({ mutationFn: d => api.post(`${path(d)}/reset-key`), onSuccess: refresh });
  const [ticked, setTicked] = useState([]);
  const updateNow = useMutation({
    mutationFn: serial_numbers => api.post('/mac-app/devices/update', { serial_numbers }),
    onSuccess: () => { setTicked([]); refresh(); },
  });

  const [onlyRestart, setOnlyRestart] = useState(false);
  const restart = devices.filter(d => d.filter_update === 'restart');
  const shown = onlyRestart && restart.length > 0 ? restart : devices;
  const missing = devices.filter(d => d.screen_recording === false).length;
  const updatable = devices.filter(d => d.can_update_now);
  const chosen = updatable.filter(d => ticked.includes(d.serial_number)).map(d => d.serial_number);
  const nameOf = d => d.computer_name || d.serial_number;

  const askUpdate = async () => {
    const who = chosen.length ? `${chosen.length} Mac${chosen.length === 1 ? '' : 's'}`
      : updatable.length === 1 ? 'the Mac that needs it' : `all ${updatable.length} Macs that need it`;
    if (await ask({
      title: `Update ${who} to version ${version} now?`, action: 'Update Now', danger: false,
      text: 'Only ClassGuard restarts. Other apps stay open, and nothing unsaved is lost.'
        + (siteFilter ? ' If the website filter changes too, internet connections can drop for a moment.' : ''),
    })) updateNow.mutate(chosen.length ? chosen : undefined);
  };
  const askRemove = async d => {
    if (await ask({ title: `Remove ${nameOf(d)} from the list?`, text: 'It comes back by itself if ClassGuard is still installed on it.', action: 'Remove' })) remove.mutate(d);
  };

  const states = devices.map(d => updateState(d, version));
  const progress = ['done', 'updating', 'offline', 'failed'].map(state => [states.filter(s => s === state).length, state])
    .filter(([n]) => n > 0).map(([n, label]) => `${n} ${label}`).join(', ');
  const problem = error || [remove, cover, newKey, updateNow].find(m => m.isError)?.error;
  const columns = (mayUpdate ? 1 : 0) + (siteFilter ? 1 : 0) + 7;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="text-sm text-slate-600">
          {devices.length > 0 && <p>{devices.length} {devices.length === 1 ? 'Mac' : 'Macs'} with ClassGuard, {missing} with Screen Recording off.</p>}
          {progress && <p role="status">Update now, version {version}: {progress}.</p>}
          {restart.length > 0 && (
            <p>
              {restart.length} {restart.length === 1 ? 'Mac is' : 'Macs are'} waiting for a restart to finish updating the website filter.{' '}
              <button type="button" className="tap text-primary-700 hover:underline" aria-pressed={onlyRestart} onClick={() => setOnlyRestart(!onlyRestart)}>
                {onlyRestart ? 'Show All Macs' : 'Show Only These'}
              </button>
            </p>
          )}
        </div>
        {mayUpdate && updatable.length > 0 && (
          <button type="button" className="btn-primary" disabled={updateNow.isPending} onClick={askUpdate}>
            {chosen.length ? `Update ${chosen.length} Selected Now` : `Update All Now (${updatable.length})`}
          </button>
        )}
      </div>

      {problem && <p className="text-sm text-red-600 mb-3" role="alert">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              {mayUpdate && <th><span className="sr-only">Select</span></th>}
              <th>Mac</th><th>App</th><th>Signed In</th><th>Permissions</th>{siteFilter && <th>Site Filter</th>}<th>Setup Screen</th><th>Last Seen</th><th />
            </tr>
          </thead>
          <tbody className="align-top">
            {devices.length === 0 && !error && (
              <EmptyRow columns={columns} loading={isLoading}>None yet. A Mac appears here about a minute after ClassGuard is installed on it.</EmptyRow>
            )}
            {shown.map(d => {
              const [kind, text] = PERMISSION[d.screen_recording] || ['off', 'Unknown'];
              return (
                <tr key={d.serial_number} className="relative">
                  {mayUpdate && (
                    <td>
                      {d.can_update_now && (
                        <label className="inline-flex items-center gap-2 max-md:pb-2">
                          <input type="checkbox" aria-label={`Select ${nameOf(d)}`} checked={ticked.includes(d.serial_number)}
                            onChange={e => setTicked(e.target.checked ? [...ticked, d.serial_number] : ticked.filter(s => s !== d.serial_number))} />
                          <span className="md:hidden">Select to Update</span>
                        </label>
                      )}
                    </td>
                  )}
                  <td className="max-md:pr-12!">
                    <div className="font-semibold text-slate-900">{nameOf(d)}</div>
                    <div className="text-xs text-slate-500">{[d.serial_number, d.assigned_user].filter(Boolean).join(' · ')}</div>
                    {d.os_version && <div className="text-xs text-slate-500">macOS {d.os_version}</div>}
                    {d.key_conflict_at && (
                      <div className="text-xs text-slate-600 max-w-64 mt-1">
                        <span className="text-sm"><Status kind="warn">Key Doesn&apos;t Match</Status></span>
                        <p>
                          Something reported as this Mac without its key ({timeAgo(d.key_conflict_at)}). If this Mac was just erased
                          or reinstalled, allow its new key.
                        </p>
                        {mayEdit && <button type="button" className="btn-secondary btn-sm my-2!" disabled={newKey.isPending} onClick={() => newKey.mutate(d)}>Allow New Key</button>}
                      </div>
                    )}
                  </td>
                  <td data-label="App"><VersionCell device={d} latest={version} autoUpdate={autoUpdate} /></td>
                  <td data-label="Signed In">{d.console_user || '—'}</td>
                  <td>
                    <div><span className="text-xs text-slate-500 md:block">Screen Recording </span><Status kind={kind}>{text}</Status></div>
                    <div className="md:mt-1"><span className="text-xs text-slate-500 md:block">Location </span><LocationBadge value={d.location_status} /></div>
                  </td>
                  {siteFilter && <td data-label="Site Filter" className="md:min-w-44"><SiteFilterCell device={d} /></td>}
                  <td data-label="Setup Screen">
                    {d.never_locked ? <span title="Assigned to staff, or to someone in a Google OU set to never lock">Never (by account)</span> : d.never_cover ? 'Never' : 'When needed'}
                  </td>
                  <td className="md:whitespace-nowrap">
                    {d.online ? <Status kind="good">Online</Status> : <Status kind="off">{timeAgo(d.last_seen_at)}</Status>}
                    {d.booted_at && <div className="text-xs text-slate-500" title={`Restarted ${new Date(d.booted_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`}>{uptime(d)}</div>}
                    <div className="text-xs text-slate-500">{d.last_ip?.replace('::ffff:', '')}</div>
                  </td>
                  <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                    <RowMenu label={nameOf(d)} items={[
                      mayEdit && !d.never_locked && { label: d.never_cover ? 'Cover When Needed' : 'Never Cover', onClick: () => cover.mutate(d), disabled: cover.isPending },
                      !d.online && can('mac_app.delete') && { label: 'Remove', danger: true, onClick: () => askRemove(d) },
                    ]} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
