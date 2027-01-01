import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { ask } from '../../lib/ask';
import { downloadFile } from '../../lib/download';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import { Check, SaveRow, isOlder, timeAgo } from './computerApp';
import EmptyRow from '../../components/page/EmptyRow';

const SYSTEMS = { windows: 'Windows', linux: 'Linux' };

function SettingsCard({ info, mayEdit }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ chrome_only: info.chrome_only, match_names: info.match_names, auto_update: info.auto_update });
  const save = useMutation({
    mutationFn: () => api.put('/pc-app', form),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['pc-app'] }),
  });
  const option = (key, title, text) => (
    <Check title={title} checked={form[key]} disabled={!mayEdit} onChange={e => { save.reset(); setForm({ ...form, [key]: e.target.checked }); }}>{text}</Check>
  );
  const signed = info.updates_itself.windows || info.updates_itself.linux;

  return (
    <form className="card p-5 space-y-5 max-w-3xl" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
      <div>
        <h2 className="font-semibold text-slate-900">Settings</h2>
        <p className="text-sm text-slate-500">Computers pick up changes within about a minute.</p>
      </div>
      <div className="divide-y divide-slate-100">
      {option('chrome_only', 'Close Browsers Other Than Google Chrome',
        'While a student is signed in. ClassGuard filters websites in Chrome, so Microsoft Edge, Firefox and others get around that. Nothing is closed on a computer without Chrome, or for a student in Passive Mode.')}
      {option('match_names', 'Also Recognize Students by Their Sign-In Name',
        'For computers where the sign-in has no email address, such as a school domain. The name has to be the same as the part before the @ in exactly one ClassGuard account.')}
      {option('auto_update', 'Keep the App Up to Date',
        'After you update this server, each computer installs the matching app by itself, usually within an hour of being online. It never restarts the computer.')}
      </div>
      {info.version && !signed && (
        <p className="text-sm text-amber-900 bg-amber-50 rounded px-3 py-2">
          The app in this version of ClassGuard isn&apos;t signed for updates, so computers don&apos;t update by themselves yet. Run the installer again instead.
        </p>
      )}
      <p className="text-sm text-slate-600">
        The server address and when app use is recorded are shared with the <Link className="text-primary-700 hover:underline" to="/fleet/mac-app">Mac App</Link> page.
        Staff unlock a computer with their own code. See <Link className="text-primary-700 hover:underline" to="/fleet/override-codes">Staff Override Codes</Link>.
      </p>
      {mayEdit && <SaveRow save={save} />}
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
        <h2 className="font-semibold text-slate-900 mb-1">Install on Computers</h2>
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
    <div className="card p-5 space-y-6">
      <div>
        <h2 className="font-semibold text-slate-900">Install on Computers</h2>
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
            Needs systemd and a desktop that uses X11. A Wayland session can&apos;t be locked or shown, and the list of computers says so.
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

function VersionCell({ pc, info }) {
  const behind = info.version && pc.app_version && isOlder(pc.app_version, info.version);
  const asked = pc.update_version === info.version;
  let status = null;
  if (behind && pc.update_error) status = ['bad', 'Update Failed'];
  else if (behind && asked && pc.can_update_now) status = ['wait', pc.online ? 'Updating Now' : 'Updates When Online'];
  else if (behind) status = info.auto_update && pc.can_update_now ? ['wait', 'Updates Within an Hour'] : ['warn', 'Install Again to Update'];
  return (
    <>
      <span className="text-slate-900">{pc.app_version || '—'}</span>
      {status && <div><Status kind={status[0]}>{status[1]}</Status></div>}
      {behind && pc.update_error && <div className="text-xs text-slate-500 max-w-56">{pc.update_error}</div>}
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
      <span className="text-slate-900">{pc.console_user}</span>
      <div className="text-xs text-slate-500">{who}</div>
      {pc.administrator && pc.person_role === 'student' && (
        <div className="text-xs text-amber-800 max-w-56">Has an administrator account, so teachers can&apos;t lock this computer.</div>
      )}
    </>
  );
}

function Devices({ info, mayEdit }) {
  const qc = useQueryClient();
  const { can } = useAuth();
  const refresh = () => qc.invalidateQueries({ queryKey: ['pc-app-devices'] });
  const { data: pcs = [], isLoading, error } = useQuery({
    queryKey: ['pc-app-devices'], queryFn: () => api.get('/pc-app/devices'), refetchInterval: 30_000,
  });
  const path = pc => `/pc-app/devices/${encodeURIComponent(pc.serial_number)}`;
  const remove = useMutation({ mutationFn: pc => api.delete(path(pc)), onSuccess: refresh });
  const lock   = useMutation({ mutationFn: pc => api.patch(path(pc), { never_cover: !pc.never_cover }), onSuccess: refresh });
  const newKey = useMutation({ mutationFn: pc => api.post(`${path(pc)}/reset-key`), onSuccess: refresh });
  const [ticked, setTicked] = useState([]);
  const mayUpdate = can('pc_app_update.edit');
  const updatable = pcs.filter(d => d.can_update_now);
  const chosen = updatable.filter(d => ticked.includes(d.serial_number)).map(d => d.serial_number);
  const update = useMutation({
    mutationFn: serial_numbers => api.post('/pc-app/devices/update', { serial_numbers }),
    onSuccess: () => { setTicked([]); refresh(); },
  });
  const nameOf = pc => pc.computer_name || pc.serial_number;
  const askUpdate = async () => {
    const n = chosen.length || updatable.length;
    if (await ask({
      title: `Update ${n} ${n === 1 ? 'computer' : 'computers'} to version ${info.version} now?`, action: 'Update Now', danger: false,
      text: 'Only ClassGuard restarts. Other apps stay open, and nothing unsaved is lost.',
    })) update.mutate(chosen.length ? chosen : undefined);
  };
  const askRemove = async pc => {
    if (await ask({ title: `Remove ${nameOf(pc)} from the list?`, text: 'It comes back by itself if ClassGuard is still installed on it.', action: 'Remove' })) remove.mutate(pc);
  };
  const problems = pcs.filter(d => d.problem).length;
  const problem = error || [remove, lock, newKey, update].find(m => m.isError)?.error;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p className="text-sm text-slate-600">
          {pcs.length > 0 && `${pcs.length} ${pcs.length === 1 ? 'computer' : 'computers'} with ClassGuard${problems ? `, ${problems} with a problem` : ''}.`}
        </p>
        {mayUpdate && updatable.length > 0 && (
          <button type="button" className="btn-primary" disabled={update.isPending} onClick={askUpdate}>
            {chosen.length ? `Update ${chosen.length} Selected Now` : `Update All Now (${updatable.length})`}
          </button>
        )}
      </div>

      {problem && <p className="text-sm text-red-600 mb-3" role="alert">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{mayUpdate && <th><span className="sr-only">Select</span></th>}<th>Computer</th><th>System</th><th>App</th><th>Signed In</th><th>Teachers Can Lock</th><th>Last Seen</th><th /></tr>
          </thead>
          <tbody className="align-top">
            {pcs.length === 0 && !error && (
              <EmptyRow columns={mayUpdate ? 8 : 7} loading={isLoading}>None yet. A computer appears here about a minute after ClassGuard is installed on it.</EmptyRow>
            )}
            {pcs.map(pc => (
              <tr key={pc.serial_number} className="relative">
                {mayUpdate && (
                  <td>
                    {pc.can_update_now && (
                      <label className="inline-flex items-center gap-2 max-md:pb-2">
                        <input type="checkbox" aria-label={`Select ${nameOf(pc)}`} checked={ticked.includes(pc.serial_number)}
                          onChange={e => setTicked(e.target.checked ? [...ticked, pc.serial_number] : ticked.filter(s => s !== pc.serial_number))} />
                        <span className="md:hidden">Select to Update</span>
                      </label>
                    )}
                  </td>
                )}
                <td className="max-md:pr-12!">
                  <div className="font-semibold text-slate-900">{nameOf(pc)}</div>
                  <div className="text-xs text-slate-500">{[pc.serial_number, pc.assigned_user].filter(Boolean).join(' · ')}</div>
                  {pc.problem && <div className="text-xs text-red-700 max-w-72 mt-1">{pc.problem}</div>}
                  {pc.key_conflict_at && (
                    <div className="text-xs text-slate-600 max-w-72 mt-1">
                      <span className="text-sm"><Status kind="warn">Key Doesn&apos;t Match</Status></span>
                      <p>
                        Something reported as this computer without its key ({timeAgo(pc.key_conflict_at)}). If it was just wiped, got
                        another system or is a second computer with the same serial number, check that first, then allow its new key.
                      </p>
                      {mayEdit && <button type="button" className="btn-secondary btn-sm my-2!" disabled={newKey.isPending} onClick={() => newKey.mutate(pc)}>Allow New Key</button>}
                    </div>
                  )}
                </td>
                <td>{SYSTEMS[pc.system]}<div className="text-xs text-slate-500">{pc.os_version}</div></td>
                <td data-label="App"><VersionCell pc={pc} info={info} /></td>
                <td data-label="Signed In"><PersonCell pc={pc} /></td>
                <td data-label="Teachers Can Lock">
                  {pc.never_locked ? <span title="Assigned to staff, or to someone in a Google OU set to never lock">Never (by account)</span> : pc.never_cover ? 'Never' : 'Students only'}
                </td>
                <td className="md:whitespace-nowrap">
                  {pc.online ? <Status kind="good">Online</Status> : <Status kind="off">{timeAgo(pc.last_seen_at)}</Status>}
                  <div className="text-xs text-slate-500">{pc.last_ip?.replace('::ffff:', '')}</div>
                </td>
                <td className="text-right max-md:absolute! max-md:right-2 max-md:top-2">
                  <RowMenu label={nameOf(pc)} items={[
                    mayEdit && !pc.never_locked && { label: pc.never_cover ? 'Let Teachers Lock It' : 'Never Lock', onClick: () => lock.mutate(pc), disabled: lock.isPending },
                    !pc.online && can('pc_app.delete') && { label: 'Remove', danger: true, onClick: () => askRemove(pc) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function FleetPcApp() {
  const { can } = useAuth();
  const mayEdit = can('pc_app.edit');
  const [tab, setTab] = useState('computers');
  const { data: info, error } = useQuery({ queryKey: ['pc-app'], queryFn: () => api.get('/pc-app') });
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Windows & Linux App">
        Teachers can lock the whole computer, block apps and see the screen, the same as on Macs, and it reports which apps are used.
      </PageHeader>
      <Tabs tabs={[['computers', 'Computers'], ['settings', 'Settings'], ['install', 'Install']]} value={tab} onChange={setTab} />
      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {info && tab === 'computers' && <Devices info={info} mayEdit={mayEdit} />}
      {info && tab === 'settings' && <SettingsCard info={info} mayEdit={mayEdit} />}
      {info && tab === 'install' && <InstallCard info={info} mayEdit={mayEdit} />}
    </div>
  );
}
