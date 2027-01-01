import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { can } from '../lib/access';
import { useAuth } from '../contexts/AuthContext';
import { duration } from '../lib/updateRun';

// Reported by infrastructure/restore-points/restore-points.sh.
const STEPS = {
  backup: 'Saving a copy of the current state',
  delete: 'Deleting',
  build:  'Step 2 of 4: Building the earlier version (usually the longest step)',
  load:   'Step 3 of 4: Loading the saved database',
  swap:   'Step 4 of 4: Switching over. ClassGuard restarts and stops answering for a minute or two',
};
const LATE_START_SECONDS = 180; // the server checks for work once a minute

const isActive = (task) => task?.status === 'pending' || task?.status === 'in_progress';
const fmtSize = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`);

const beforePassiveMode = (version) => {
  const [major, minor] = version.split('.').map(Number);
  return major === 0 && minor < 42;
};

function madeFor(p) {
  if (p.reason === 'update')  return `Before the update to ${p.to_version}`;
  if (p.reason === 'restore') return p.note || 'Before going back';
  return p.note || 'Made by hand';
}

function TaskStatus({ task, unreachable }) {
  if (!task) return null;
  const restoring = task.kind === 'restore';
  if (isActive(task)) {
    const late = task.status === 'pending' && task.elapsed_seconds > LATE_START_SECONDS;
    return (
      <div role="status" className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900 mb-4">
        <p className="font-medium">
          {restoring ? `Going back to version ${task.version}` : task.kind === 'delete' ? 'Deleting a restore point' : 'Making a restore point'}
          <span className="font-normal text-blue-700"> · {duration(task.elapsed_seconds)}</span>
        </p>
        <p className="text-xs mt-1">
          {unreachable
            ? 'ClassGuard is restarting. This is normal, and the page reconnects by itself.'
            : task.status === 'pending' ? 'Starting within about a minute.'
              : restoring && task.step === 'backup' ? `Step 1 of 4: ${STEPS.backup}` : STEPS[task.step]}
        </p>
        {late && !unreachable && (
          <p className="text-xs text-amber-800 mt-1">
            It hasn&apos;t started yet, which is longer than usual. Check the update watcher on the primary server:
            {' '}<code>systemctl status classguard-update-watcher.timer</code>
          </p>
        )}
      </div>
    );
  }
  if (task.status === 'failed') {
    return (
      <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-800 mb-4">
        <p className="font-medium">{restoring ? `Couldn't go back to version ${task.version}` : 'That didn\'t work'}</p>
        <p className="text-xs mt-1">{task.error}</p>
      </div>
    );
  }
  if (task.kind === 'delete') return null;
  return (
    <div role="status" className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800 mb-4 flex items-center gap-3">
      <span>{restoring ? `ClassGuard is back on version ${task.version}. A standby server follows within a few minutes.` : 'Restore point saved.'}</span>
      {restoring && <button className="btn-secondary text-xs ml-auto" onClick={() => window.location.reload()}>Reload this page</button>}
    </div>
  );
}

function ConfirmRestore({ point, onConfirm, onCancel, busy }) {
  const [text, setText] = useState('');
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900 mb-4">
      <p className="font-medium mb-2">
        Go back to version {point.version}, as it was on {new Date(point.created_at).toLocaleString()}?
      </p>
      <ul className="list-disc pl-5 text-xs space-y-1 mb-3">
        <li>Everything since then goes back too: settings, policies, people, passwords and secrets, and activity such as browsing history and alerts.</li>
        <li>The current state is saved as a new restore point first, so you can undo this.</li>
        <li>It takes several minutes. The site stops answering for a minute or two near the end. If something goes wrong, ClassGuard puts back what you have now.</li>
        <li>Scheduled updates are cancelled. DHCP leases, screenshots and chat files stay as they are.</li>
        {beforePassiveMode(point.version)
          ? <li className="font-semibold">Version {point.version} has no Passive Mode. If it&apos;s on now, blocking starts for everyone.</li>
          : <li>Passive Mode and Dry Run Mode stay as they are now.</li>}
      </ul>
      <label className="label" htmlFor="confirm-restore">Type RESTORE to confirm</label>
      <div className="flex gap-2">
        <input id="confirm-restore" className="input text-sm font-mono max-w-[10rem]" value={text}
          onChange={e => setText(e.target.value)} placeholder="RESTORE" autoFocus />
        <button className="btn-danger text-sm" disabled={text !== 'RESTORE' || busy} onClick={onConfirm}>Go back to {point.version}</button>
        <button className="btn-secondary text-sm" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

const holds = (server, id) => server.points.some(p => p.id === id);
const time = (date) => new Date(date).toLocaleString();

// Where else one restore point is.
function OtherServers({ point, copies }) {
  return copies.map(s => {
    const copying = s.state === 'copying' && !s.stale && s.point_id === point.id;
    return (
      <span key={s.node_id} className="block whitespace-nowrap">
        {holds(s, point.id) ? s.name : (
          <span className="text-slate-400">
            {copying ? `${s.name}: copying, ${Math.floor((s.copied_bytes / point.size) * 100)}%` : `${s.name}: not yet`}
          </span>
        )}
      </span>
    );
  });
}

function CopyStatus({ server, points }) {
  const missing = points.filter(p => !holds(server, p.id)).length;
  let text;
  let problem = true;
  if (!server.state) text = 'hasn\'t reported any copies yet. This is normal until every server has this version.';
  else if (server.stale) text = `last checked on ${time(server.updated_at)}. If the server is off, it catches up by itself when it's back.`;
  else if (server.state === 'failed') text = `couldn't copy the last one. ${server.error}`;
  else {
    problem = false;
    if (missing) text = `is copying ${missing === 1 ? 'the last one' : `${missing} restore points`}.`;
    else text = `has a checked copy of all of them. Last checked on ${time(server.updated_at)}.`;
  }
  return <li className={problem ? 'text-amber-800' : 'text-slate-500'}><strong>{server.name}</strong> {text}</li>;
}

// On a standby whose primary doesn't answer: what there is to go back to.
function HeldHere() {
  const { data } = useQuery({
    queryKey: ['restore-points-local'],
    queryFn:  () => api.get('/backup/restore-points/local'),
    networkMode: 'always',
    retry: false,
  });
  if (data?.role !== 'standby') return null;
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 text-sm text-amber-900 mb-4">
      <p className="font-medium">The primary server isn&apos;t answering</p>
      {data.points.length > 0 ? (
        <>
          <p className="text-xs mt-1 mb-2">
            This server ({data.server}) has its own copies of the restore points below. If the primary is lost for good,
            make this server the primary under High Availability. A few minutes later you can go back to one of them here.
            This server also has the current data, so you may not need to go back at all.
          </p>
          <ul className="list-disc pl-5 text-xs space-y-0.5">
            {data.points.map(p => <li key={p.id}>{time(p.created_at)}: version {p.version}, {madeFor(p)}</li>)}
          </ul>
        </>
      ) : (
        <p className="text-xs mt-1">This server ({data.server}) has no copies of its restore points.</p>
      )}
    </div>
  );
}

export default function RestorePoints() {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const [choosing, setChoosing] = useState(null);

  // ClassGuard goes away for a while during a restore. The last answer stays on
  // screen and polling continues until it's back.
  const query = useQuery({
    queryKey: ['restore-points'],
    queryFn:  () => api.get('/backup/restore-points', { signal: AbortSignal.timeout(8000) }),
    refetchInterval: q => (isActive(q.state.data?.task) ? 4000 : 30_000),
    networkMode: 'always',
    retry: false,
    staleTime: 0,
  });
  const { points = [], copies = [], task } = query.data || {};
  const active = isActive(task);
  // Left on a standby only, such as from when it was the primary itself.
  const elsewhere = copies.flatMap(s => s.points.map(p => ({ ...p, server: s.name })))
    .filter((p, i, all) => !points.some(q => q.id === p.id) && all.findIndex(q => q.id === p.id) === i);
  const remove = (p) => window.confirm('Delete this restore point on every server? You can\'t go back to it afterwards.')
    && run.mutate({ call: () => api.delete(`/backup/restore-points/${p.id}`) });
  // Versions before 0.44 don't have this page's data at all.
  const wentBackFurther = query.error?.status === 404 && task?.kind === 'restore';

  const run = useMutation({
    mutationFn: ({ call }) => call(),
    onSuccess: () => { setNote(''); setChoosing(null); },
    onSettled: () => qc.invalidateQueries({ queryKey: ['restore-points'] }),
  });

  return (
    <div className="card p-5">
      <h2 className="text-sm font-semibold text-slate-700 mb-1">Restore Points</h2>
      <p className="text-xs text-slate-500 mb-4">
        A restore point is a full copy of ClassGuard: its version and everything in the database, activity history
        included. One is made automatically before every update, and the last three automatic ones are kept. They are
        made on the primary server and then copied to every other server, so they also survive
        losing the primary. In case you lose every server, download the encrypted backups below too.
      </p>

      {wentBackFurther ? (
        <div role="status" className="bg-green-50 border border-green-200 rounded-lg p-3 text-sm text-green-800 mb-4">
          ClassGuard is back on version {task.version}, from before restore points were added.{' '}
          <button className="underline" onClick={() => window.location.reload()}>Reload this page</button>
        </div>
      ) : (
        <TaskStatus task={task} unreachable={query.isError} />
      )}
      {query.isError && !active && !wentBackFurther && <HeldHere />}
      {!query.data && query.isError && <p className="text-xs text-red-600 mb-3">{query.error.message}</p>}

      {choosing && !active && (
        <ConfirmRestore
          key={choosing.id} point={choosing} busy={run.isPending} onCancel={() => setChoosing(null)}
          onConfirm={() => run.mutate({ call: () => api.post(`/backup/restore-points/${choosing.id}/restore`, { confirm: 'RESTORE' }) })}
        />
      )}
      {run.isError && <p role="alert" className="text-xs text-red-600 mb-3">{run.error.message}</p>}

      {can(user, 'restore_points.edit') && (
        <div className="flex gap-2 mb-4 max-w-lg">
          <input className="input text-sm" value={note} maxLength={200} aria-label="Note"
            placeholder="Note, such as: before the summer cleanup (optional)" onChange={e => setNote(e.target.value)} />
          <button className="btn-primary text-sm whitespace-nowrap" disabled={active || run.isPending || !query.data}
            onClick={() => run.mutate({ call: () => api.post('/backup/restore-points', { note }) })}>
            Make one now
          </button>
        </div>
      )}

      {points.length > 0 ? (
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-slate-500 border-b border-slate-200">
              <th className="py-1.5 pr-3">Made</th>
              <th className="py-1.5 pr-3">Version</th>
              <th className="py-1.5 pr-3">Why</th>
              <th className="py-1.5 pr-3">Size</th>
              {copies.length > 0 && <th className="py-1.5 pr-3">Copied to</th>}
              <th className="py-1.5"></th>
            </tr>
          </thead>
          <tbody>
            {points.map(p => (
              <tr key={p.id} className="border-b border-slate-100">
                <td className="py-2 pr-3 whitespace-nowrap">{new Date(p.created_at).toLocaleString()}</td>
                <td className="py-2 pr-3">{p.version}</td>
                <td className="py-2 pr-3">{madeFor(p)}</td>
                <td className="py-2 pr-3 whitespace-nowrap">{fmtSize(p.size)}</td>
                {copies.length > 0 && <td className="py-2 pr-3"><OtherServers point={p} copies={copies} /></td>}
                <td className="py-2 text-right whitespace-nowrap">
                  {user?.role === 'superadmin' && (p.restorable
                    ? <button className="text-blue-600 hover:underline disabled:opacity-40" disabled={active} onClick={() => setChoosing(p)}>Go back to this</button>
                    : <span className="text-slate-400" title="See section 8 of DEPLOYMENT.md">Only by hand</span>)}
                  {can(user, 'restore_points.delete') && (
                    <button className="text-red-600 hover:underline ml-3 disabled:opacity-40" disabled={active}
                      onClick={() => remove(p)}>
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        query.data && <p className="text-xs text-slate-400">None yet. The first one is made at the next update.</p>
      )}

      {points.length > 0 && copies.length > 0 && (
        <ul className="text-xs mt-3 space-y-1">
          {copies.map(s => <CopyStatus key={s.node_id} server={s} points={points} />)}
        </ul>
      )}
      {elsewhere.length > 0 && (
        <div className="text-xs text-slate-500 mt-3">
          <p>Not on the primary, only on another server:</p>
          <ul className="list-disc pl-5 mt-1 space-y-0.5">
            {elsewhere.map(p => (
              <li key={p.id}>
                {time(p.created_at)}: version {p.version}, {madeFor(p)}, on {p.server}
                {can(user, 'restore_points.delete') && (
                  <button className="text-red-600 hover:underline ml-3 disabled:opacity-40" disabled={active} onClick={() => remove(p)}>Delete</button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
