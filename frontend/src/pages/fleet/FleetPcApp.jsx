import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { downloadFile } from '../../lib/download';

const SYSTEMS = { windows: 'Windows', linux: 'Linux' };

function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
}

function SettingsCard({ info, mayEdit }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ chrome_only: info.chrome_only, match_names: info.match_names, auto_update: info.auto_update });
  const save = useMutation({
    mutationFn: () => api.put('/pc-app', form),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pc-app'] }),
  });
  const option = (key, title, text) => (
    <label className="flex items-start gap-3">
      <input type="checkbox" className="mt-1" checked={form[key]} disabled={!mayEdit}
        onChange={e => { save.reset(); setForm({ ...form, [key]: e.target.checked }); }} />
      <span>
        <span className="block text-sm font-medium text-slate-800">{title}</span>
        <span className="block text-sm text-slate-500">{text}</span>
      </span>
    </label>
  );
  const signed = info.updates_itself.windows || info.updates_itself.linux;

  return (
    <form className="card p-5 space-y-4" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">Computers pick up changes within about a minute.</p>
      </div>
      {option('chrome_only', 'Close browsers other than Google Chrome',
        'While a student is signed in. ClassGuard filters websites in Chrome, so Microsoft Edge, Firefox and others get around that. Nothing is closed on a computer without Chrome, or for a student in Passive Mode.')}
      {option('match_names', 'Also recognize students by their sign-in name',
        'For computers where the sign-in has no email address, such as a school domain. The name has to be the same as the part before the @ in exactly one ClassGuard account.')}
      {option('auto_update', 'Keep the app up to date',
        'After you update this server, each computer installs the matching app by itself, usually within an hour of being online. It never restarts the computer.')}
      {info.version && !signed && (
        <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded px-3 py-2">
          The app in this version of ClassGuard isn&apos;t signed for updates, so computers don&apos;t update by themselves yet. Run the installer again instead.
        </p>
      )}
      <p className="text-sm text-slate-600">
        The server address and when app use is recorded are shared with the <Link className="text-blue-600 hover:underline" to="/fleet/mac-app">Mac App</Link> page.
        Staff unlock a computer with their own code. See <Link className="text-blue-600 hover:underline" to="/fleet/override-codes">Staff Override Codes</Link>.
      </p>
      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      {mayEdit && (
        <div className="flex items-center gap-3">
          <button className="btn-primary" disabled={save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
          {save.isSuccess && <span className="text-sm text-green-700" role="status">Saved</span>}
        </div>
      )}
    </form>
  );
}

function InstallCard({ info, mayEdit }) {
  const [error, setError] = useState(null);
  const get = (system, name) => {
    setError(null);
    downloadFile(`/pc-app/installer/${system}`, name).catch(err => setError(err.message));
  };
  const windowsFile = `ClassGuard_Windows_App_v${info.version}.exe`;

  if (!info.version || !info.server_url) {
    return (
      <div className="card p-5">
        <h2 className="font-semibold text-slate-900 mb-1">Install on computers</h2>
        <p className="text-sm text-slate-600">
          {info.version
            ? 'Set the server address on the Mac App page first. The downloads carry it, so each computer knows where to connect.'
            : "This version of ClassGuard doesn't include the Windows and Linux app yet. It will appear here after an update."}
        </p>
      </div>
    );
  }
  const code = 'bg-slate-100 rounded px-3 py-2 text-xs overflow-x-auto mb-2';
  return (
    <div className="card p-5 space-y-5">
      <div>
        <h2 className="font-semibold text-slate-900">Install on computers</h2>
        <p className="text-sm text-slate-500">
          Version {info.version}. Computers will connect to <span className="font-mono">{info.server_url}</span>.
        </p>
      </div>
      <div className="grid lg:grid-cols-2 gap-6">
        <div>
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Windows 10 and 11</h3>
          <p className="text-sm text-slate-600 mb-2">
            Open the installer on the computer and allow it as an administrator. Windows may warn about an unknown
            publisher: choose More info, then Run anyway. To install on many computers without questions, run this as an administrator:
          </p>
          <pre className={code}>{windowsFile} /quiet</pre>
          {mayEdit && <button className="btn-secondary btn-sm" onClick={() => get('windows', windowsFile)}>Download for Windows</button>}
        </div>
        <div>
          <h3 className="text-sm font-semibold text-slate-800 mb-2">Linux</h3>
          <p className="text-sm text-slate-600 mb-2">
            Needs systemd and a desktop that uses X11. A Wayland session can&apos;t be locked or shown, and the list below says so.
            Run this in a terminal:
          </p>
          <pre className={code}>sudo sh ~/Downloads/install-classguard.sh</pre>
          {mayEdit && <button className="btn-secondary btn-sm" onClick={() => get('linux', 'install-classguard.sh')}>Download for Linux</button>}
        </div>
      </div>
      <p className="text-xs text-slate-500">Keep the installers private. They contain the key your computers use to connect.</p>
      {error && <p className="text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}

const isOlder = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

function VersionCell({ pc, info }) {
  const behind = info.version && pc.app_version && isOlder(pc.app_version, info.version);
  const asked = pc.update_version === info.version;
  let badge = null;
  if (behind && pc.update_error) badge = ['badge-red', 'Update failed'];
  else if (behind && asked && pc.can_update_now) badge = pc.online ? ['badge-blue', 'Updating now'] : ['badge-yellow', 'Updates when online'];
  else if (behind) badge = ['badge-yellow', info.auto_update && pc.can_update_now ? 'Updates within an hour' : 'Install again to update'];
  return (
    <>
      {pc.app_version || '—'}
      {badge && <span className={`${badge[0]} ml-2`}>{badge[1]}</span>}
      {behind && pc.update_error && <div className="text-xs text-slate-500 whitespace-normal max-w-56 mt-1">{pc.update_error}</div>}
    </>
  );
}

// Who is signed in, and whom ClassGuard takes them for.
function PersonCell({ pc }) {
  if (!pc.console_user) return <span className="text-slate-500">Nobody</span>;
  let who;
  if (pc.person) who = `${pc.person || pc.person_email}${pc.person_role === 'student' ? '' : ' (staff)'}`;
  else if (pc.signed_in_other) who = pc.administrator ? 'Administrator, not in ClassGuard' : 'Not in ClassGuard';
  else who = pc.assigned_user ? `Counted as ${pc.assigned_user}` : 'Not recognized';
  return (
    <>
      <div className="text-slate-800">{pc.console_user}</div>
      <div className="text-xs text-slate-500">{who}</div>
      {pc.administrator && pc.person_role === 'student' && (
        <div className="text-xs text-amber-800 whitespace-normal max-w-56">Has an administrator account, so teachers can&apos;t lock this computer.</div>
      )}
    </>
  );
}

function LockCell({ pc, mayEdit }) {
  const qc = useQueryClient();
  const change = useMutation({
    mutationFn: never_cover => api.patch(`/pc-app/devices/${encodeURIComponent(pc.serial_number)}`, { never_cover }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pc-app-devices'] }),
  });
  if (pc.never_locked) return <span title="Assigned to staff, or to someone in a Google OU set to never lock">Never (by account)</span>;
  const name = pc.computer_name || pc.serial_number;
  return (
    <>
      {pc.never_cover ? 'Never' : 'Students only'}
      {mayEdit && (
        <button className="block text-xs text-blue-600 hover:underline" disabled={change.isPending}
          aria-label={pc.never_cover ? `Let teachers lock ${name}` : `Never lock ${name}`} onClick={() => change.mutate(!pc.never_cover)}>
          {pc.never_cover ? 'Let teachers lock it' : 'Never lock'}
        </button>
      )}
      {change.isError && <div className="text-xs text-red-600" role="alert">{change.error.message}</div>}
    </>
  );
}

function KeyConflict({ pc, mayEdit }) {
  const qc = useQueryClient();
  const reset = useMutation({
    mutationFn: () => api.post(`/pc-app/devices/${encodeURIComponent(pc.serial_number)}/reset-key`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pc-app-devices'] }),
  });
  if (!pc.key_conflict_at) return null;
  return (
    <div className="text-xs text-slate-600 whitespace-normal max-w-64 mt-1">
      <span className="badge-yellow">Key doesn&apos;t match</span>
      <p className="mt-1">
        Something reported as this computer without its key ({timeAgo(pc.key_conflict_at)}). If it was just wiped, got
        another system or is a second computer with the same serial number, check that first, then allow its new key.
      </p>
      {mayEdit && <button className="text-blue-600 hover:underline" disabled={reset.isPending} onClick={() => reset.mutate()}>Allow new key</button>}
      {reset.isError && <p className="text-red-600" role="alert">{reset.error.message}</p>}
    </div>
  );
}

function DevicesCard({ info, mayEdit }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const refresh = () => qc.invalidateQueries({ queryKey: ['pc-app-devices'] });
  const { data: pcs = [], isLoading, error } = useQuery({
    queryKey: ['pc-app-devices'], queryFn: () => api.get('/pc-app/devices'), refetchInterval: 30_000,
  });
  const remove = useMutation({ mutationFn: serial => api.delete(`/pc-app/devices/${encodeURIComponent(serial)}`), onSuccess: refresh });
  const [ticked, setTicked] = useState([]);
  const mayUpdate = can('pc_app_update.edit');
  const updatable = pcs.filter(d => d.can_update_now);
  const chosen = updatable.filter(d => ticked.includes(d.serial_number)).map(d => d.serial_number);
  const update = useMutation({
    mutationFn: serial_numbers => api.post('/pc-app/devices/update', { serial_numbers }),
    onSuccess: () => { setTicked([]); refresh(); },
  });
  const askUpdate = () => {
    const n = chosen.length || updatable.length;
    if (window.confirm(`Update ${n} ${n === 1 ? 'computer' : 'computers'} to version ${info.version} now?\n\nOnly ClassGuard restarts. Other apps stay open, and nothing unsaved is lost.`)) {
      update.mutate(chosen.length ? chosen : undefined);
    }
  };
  const problems = pcs.filter(d => d.problem).length;

  return (
    <div className="card">
      <div className="p-5">
        <h2 className="font-semibold text-slate-900">Computers with ClassGuard</h2>
        <p className="text-sm text-slate-500">
          {isLoading ? 'Loading…'
            : error ? error.message
            : pcs.length === 0 ? 'None yet. A computer appears here about a minute after ClassGuard is installed on it.'
            : `${pcs.length} total${problems ? `, ${problems} with a problem` : ''}.`}
        </p>
        {mayUpdate && updatable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 mt-3">
            <button className="btn-primary" disabled={update.isPending} onClick={askUpdate}>
              {chosen.length ? `Update ${chosen.length} selected now` : `Update all now (${updatable.length})`}
            </button>
            <span className="text-xs text-slate-500">Or tick the computers you want.</span>
          </div>
        )}
        {[remove, update].map((m, i) => m.isError && <p key={i} className="text-sm text-red-600 mt-1" role="alert">{m.error.message}</p>)}
      </div>
      {pcs.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
                {mayUpdate && <th className="pl-4 py-2"><span className="sr-only">Select</span></th>}
                {['Computer', 'System', 'App', 'Signed in', 'Teachers can lock', 'Last seen', ''].map(h => (
                  <th key={h} className="px-4 py-2 font-medium whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {pcs.map(pc => {
                const name = pc.computer_name || pc.serial_number;
                return (
                  <tr key={pc.serial_number}>
                    {mayUpdate && (
                      <td className="pl-4 py-2">
                        {pc.can_update_now && (
                          <input type="checkbox" aria-label={`Select ${name}`} checked={ticked.includes(pc.serial_number)}
                            onChange={e => setTicked(e.target.checked ? [...ticked, pc.serial_number] : ticked.filter(s => s !== pc.serial_number))} />
                        )}
                      </td>
                    )}
                    <td className="px-4 py-2">
                      <div className="font-medium text-slate-800">{name}</div>
                      <div className="text-xs text-slate-500">{pc.serial_number}{pc.assigned_user && ` · ${pc.assigned_user}`}</div>
                      <KeyConflict pc={pc} mayEdit={mayEdit} />
                      {pc.problem && <div className="text-xs text-red-700 whitespace-normal max-w-72 mt-1">{pc.problem}</div>}
                    </td>
                    <td className="px-4 py-2">
                      <div>{SYSTEMS[pc.system]}</div>
                      <div className="text-xs text-slate-500">{pc.os_version}</div>
                    </td>
                    <td className="px-4 py-2 whitespace-nowrap"><VersionCell pc={pc} info={info} /></td>
                    <td className="px-4 py-2"><PersonCell pc={pc} /></td>
                    <td className="px-4 py-2 whitespace-nowrap"><LockCell pc={pc} mayEdit={mayEdit} /></td>
                    <td className="px-4 py-2 whitespace-nowrap">
                      {pc.online ? <span className="badge-green">Online</span> : timeAgo(pc.last_seen_at)}
                      <div className="text-xs text-slate-500">{pc.last_ip?.replace('::ffff:', '')}</div>
                    </td>
                    <td className="px-4 py-2 text-right">
                      {!pc.online && can('pc_app.delete') && (
                        <button className="text-xs text-slate-500 hover:text-red-600" disabled={remove.isPending}
                          aria-label={`Remove ${name} from the list`} onClick={() => remove.mutate(pc.serial_number)}>Remove</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default function FleetPcApp() {
  const { can } = useAuth();
  const mayEdit = can('pc_app.edit');
  const { data: info, error } = useQuery({ queryKey: ['pc-app'], queryFn: () => api.get('/pc-app') });
  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Windows &amp; Linux App</h1>
        <p className="text-slate-500 text-sm">
          ClassGuard for Windows and Linux runs on student computers and is managed from here. Teachers can lock the
          whole computer, block apps and see the screen, the same as on Macs, and it reports which apps are used.
        </p>
      </div>
      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {info && (
        <>
          <SettingsCard info={info} mayEdit={mayEdit} />
          <InstallCard info={info} mayEdit={mayEdit} />
          <DevicesCard info={info} mayEdit={mayEdit} />
        </>
      )}
    </div>
  );
}
