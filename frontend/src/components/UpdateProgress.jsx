import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useUpdateRun, connectionNote, duration } from '../lib/updateRun';
import { useAutoReload } from '../lib/autoReload';

// percent null: running, but how far isn't known.
function Bar({ percent, color, track, label }) {
  return (
    <div
      role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent ?? undefined}
      className={`h-1.5 rounded-full overflow-hidden ${track}`}
    >
      <div
        className={`h-full rounded-full transition-all duration-700 ${percent === null ? 'bg-slate-400/50 animate-pulse' : color}`}
        style={{ width: `${percent ?? 100}%` }}
      />
    </div>
  );
}

// ---------------------------------------------------------------------------
// UpdateStatusBar — across the top of every page while an update runs, so an
// admin can keep working. Once every server is done the page loads the new
// version by itself, and shows the outcome.
// ---------------------------------------------------------------------------
export function UpdateStatusBar() {
  const navigate = useNavigate();
  const { nodes, running, unreachableFor } = useUpdateRun();
  const [watched, setWatched] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  if (running && !watched) setWatched(true);
  if (running && dismissed) setDismissed(false);

  const finished = nodes.filter(n => ['completed', 'failed'].includes(n.status) && !n.cancelled);
  const updated = finished.find(n => n.status === 'completed');
  const { held, reloaded } = useAutoReload(!running && updated ? updated.target_version : null);

  const details = (
    <button className="text-white/80 hover:text-white text-xs underline pointer-coarse:py-2.5" onClick={() => navigate('/admin/system-updates')}>
      Details
    </button>
  );

  if (running) {
    const active = nodes.filter(n => n.running || n.status === 'completed');
    const known = active.every(n => n.percent !== null);
    const percent = known ? Math.round(active.reduce((sum, n) => sum + n.percent, 0) / active.length) : null;
    const done = active.filter(n => n.status === 'completed').length;
    const current = active.filter(n => n.running);
    const summary = active.length === 1
      ? active[0].text
      : `${done} of ${active.length} servers done. ${current.filter(n => !n.waiting_for).map(n => `${n.hostname}: ${n.text}`).join(' · ')}`;
    return (
      <div className="bg-blue-700 text-white px-4 py-2">
        <div className="flex items-center gap-3 mb-1.5">
          <span className="font-semibold text-sm whitespace-nowrap">Updating to {current[0].target_version}</span>
          <span className="text-sm text-white/90 truncate" title={summary}>{connectionNote(unreachableFor) || summary}</span>
          <span className="ml-auto text-xs text-white/80 tabular-nums whitespace-nowrap">
            {duration(Math.max(...current.map(n => n.elapsed)))}
          </span>
          {details}
        </div>
        <Bar percent={percent} color="bg-white" track="bg-white/25" label="Update Progress" />
      </div>
    );
  }

  if (dismissed || !finished.length || !(watched || reloaded || held)) return null;
  const failed = finished.filter(n => n.status === 'failed');
  return (
    <div className={`${failed.length ? 'bg-red-600' : 'bg-emerald-700'} text-white px-4 py-2 flex items-center gap-3 flex-wrap`}>
      <span className="font-semibold text-sm">
        {failed.length
          ? `The update failed on ${failed.map(n => n.hostname).join(', ')}`
          : `ClassGuard was updated to ${finished[0].target_version}`}
      </span>
      {held && <span className="text-sm text-white/90">The new version loads when you open another page, so nothing you're working on is lost.</span>}
      <div className="ml-auto flex items-center gap-3">
        {details}
        {updated && !reloaded && (
          <button
            className="bg-white text-slate-800 text-xs font-semibold px-3 py-1 rounded hover:bg-slate-100"
            onClick={() => window.location.reload()}
          >
            Reload Now
          </button>
        )}
        <button className="text-white/80 hover:text-white text-xs" onClick={() => setDismissed(true)}>Dismiss</button>
      </div>
    </div>
  );
}

const TEXT_COLOR = { completed: 'text-green-700', failed: 'text-red-600' };

// Every server's scheduled, running or just-finished update.
export function UpdateServers({ run, onCancel, cancelling }) {
  const { nodes, unreachableFor } = run;
  if (!nodes.length) return null;
  const note = connectionNote(unreachableFor);

  return (
    <div className="mb-5">
      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">
        {run.running ? 'Update in Progress' : 'Latest Update'}
      </h3>
      {note && (
        <p role="status" className="text-sm text-amber-900 bg-amber-50 border border-amber-200 rounded p-2 mb-2">{note}</p>
      )}
      <ul className="border border-slate-200 rounded-lg divide-y divide-slate-100">
        {nodes.map(n => (
          <li key={n.node_id} className="px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm mb-1.5">
              <span className="font-medium text-slate-900">{n.hostname}</span>
              <span className={n.cancelled ? 'text-slate-500' : TEXT_COLOR[n.status] || 'text-slate-600'}>{n.text}</span>
              <span className="ml-auto text-xs text-slate-400 tabular-nums whitespace-nowrap">
                {n.running && !n.waiting_for && duration(n.elapsed)}
                {n.status === 'completed' && `took ${duration(n.elapsed_seconds)}`}
              </span>
              {(n.status === 'pending' || n.quiet) && (
                <button onClick={() => onCancel(n.node_id)} disabled={cancelling} className="text-sm font-medium text-red-700 hover:underline pointer-coarse:py-2.5">
                  Cancel
                </button>
              )}
            </div>
            {(n.running || n.status === 'completed') && (
              <Bar
                percent={n.percent} label={`${n.hostname} Progress`} track="bg-slate-100"
                color={n.status === 'completed' ? 'bg-green-500' : 'bg-blue-600'}
              />
            )}
            {n.error && <p className="text-xs text-red-600 mt-1.5">{n.error}</p>}
            {n.quiet && <p className="text-xs text-amber-700 mt-1.5">{n.quiet}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}
