import { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';

const INPUT = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';

function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-xs font-medium text-slate-600">
      <span>{label}{hint && <span className="font-normal text-slate-400 ml-1">— {hint}</span>}</span>
      {children}
    </label>
  );
}

// ---------------------------------------------------------------------------
// Checks the installed version against GitHub's main branch, and lets an
// admin schedule a maintenance window instead of running anything by hand.
// The API lives under /ha because scheduling cascades to every registered node
// (see /schedule-update), each picking up its own row via its host-level
// update-watcher (installed by install.sh) once the scheduled time arrives.
// ---------------------------------------------------------------------------
export default function SystemUpdatesPage() {
  const qc = useQueryClient();
  const [scheduledAt, setScheduledAt] = useState('');
  const [confirmingNow, setConfirmingNow] = useState(false);
  const [result, setResult] = useState(null);
  const [githubToken, setGithubToken] = useState('');

  const { data: check, error: checkError, isLoading: checking, refetch } = useQuery({
    queryKey: ['ha-check-update'],
    queryFn:  () => api.get('/ha/check-update'),
    retry: false,
  });

  const saveToken = useMutation({
    mutationFn: () => api.put('/settings', { github_update_token: githubToken.trim() }),
    onSuccess: () => { setGithubToken(''); refetch(); },
  });

  const { data: schedule = [] } = useQuery({
    queryKey: ['ha-update-schedule'],
    queryFn:  () => api.get('/ha/update-schedule'),
    refetchInterval: 15_000,
  });

  const scheduleUpdate = useMutation({
    mutationFn: ({ now }) => api.post('/ha/schedule-update', {
      ...(now ? { now: true } : { scheduled_at: new Date(scheduledAt).toISOString() }),
      target_version: check.latest_version,
    }),
    onSuccess: (data, { now }) => {
      setConfirmingNow(false);
      setResult({
        ok: true,
        message: now
          ? 'Starting within about a minute. The site may stop responding for a bit while it restarts. When the status below says completed, reload this page.'
          : `Scheduled on ${data.scheduled.length} node(s).`,
      });
      qc.invalidateQueries({ queryKey: ['ha-update-schedule'] });
    },
    onError: err => setResult({ ok: false, message: err.message || 'Failed to schedule update' }),
  });

  const cancelUpdate = useMutation({
    mutationFn: nodeId => api.delete(`/ha/schedule-update/${nodeId}`),
    onSuccess: () => {
      setResult(null);
      qc.invalidateQueries({ queryKey: ['ha-update-schedule'] });
    },
  });

  const activeSchedule = schedule.filter(s => s.status === 'pending' || s.status === 'in_progress');
  const hasActive = activeSchedule.length > 0;
  const allPending = activeSchedule.every(s => s.status === 'pending');

  // Once an update finishes or is cancelled, check the version again so the
  // page doesn't keep offering the update that was just installed.
  const hadActive = useRef(false);
  useEffect(() => {
    if (hadActive.current && !hasActive) refetch();
    hadActive.current = hasActive;
  }, [hasActive, refetch]);

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="mb-5">
        <h1 className="text-2xl font-bold text-slate-900">System Updates</h1>
        <p className="text-slate-500 text-sm mt-0.5">Check for a new ClassGuard version and schedule when to install it</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-semibold text-slate-800">Version</h2>
          <button onClick={() => refetch()} className="text-xs text-blue-600 hover:underline" disabled={checking}>
            {checking ? 'Checking…' : 'Check for updates'}
          </button>
        </div>

        {checkError && (
          <div className="bg-red-50 border border-red-200 rounded-lg p-3 mb-3">
            <p className="text-sm text-red-700">{checkError.message}</p>
            {checkError.needs_token && (
              <div className="flex items-end gap-2 mt-3">
                <Field label="GitHub Token" hint="needs read access to manderson20/classguard">
                  <input type="password" className={INPUT} placeholder="ghp_… or github_pat_…"
                    value={githubToken} onChange={e => setGithubToken(e.target.value)} />
                </Field>
                <button onClick={() => saveToken.mutate()} disabled={!githubToken.trim() || saveToken.isPending}
                  className="btn-primary text-sm">
                  {saveToken.isPending ? 'Saving…' : 'Save & Recheck'}
                </button>
              </div>
            )}
          </div>
        )}

        {check && (
          <div className="text-sm mb-3">
            <p className="text-slate-600">
              Installed: <strong>{check.current_version}</strong> &nbsp;·&nbsp;
              Latest on GitHub: <strong>{check.latest_version}</strong>
            </p>
            {!check.update_available && (
              <p className="text-green-600 text-xs mt-1">Up to date.</p>
            )}
          </div>
        )}

        {check?.update_available && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
            <p className="text-sm font-medium text-blue-900 mb-2">
              Update available: {check.current_version} → {check.latest_version}
            </p>
            {check.changelog && (
              <pre className="text-xs text-blue-800 whitespace-pre-wrap bg-white border border-blue-100 rounded p-2 mb-3 max-h-48 overflow-y-auto">
                {check.changelog}
              </pre>
            )}
            {hasActive ? (
              <p className="text-sm text-blue-900 bg-white border border-blue-100 rounded p-2">
                {allPending
                  ? `Scheduled for ${new Date(activeSchedule[0].scheduled_at).toLocaleString()} — see status per node below. Cancel it there first if you want to pick a different time.`
                  : 'Update in progress — see status per node below.'}
              </p>
            ) : (
              <>
                <div className="flex items-end gap-3">
                  <Field label="Schedule for">
                    <input type="datetime-local" className={INPUT} value={scheduledAt}
                      onChange={e => setScheduledAt(e.target.value)} />
                  </Field>
                  <button
                    onClick={() => { setResult(null); scheduleUpdate.mutate({ now: false }); }}
                    disabled={!scheduledAt || scheduleUpdate.isPending}
                    className="btn-primary text-sm"
                  >
                    {scheduleUpdate.isPending ? 'Scheduling…' : 'Schedule Update'}
                  </button>
                </div>
                <p className="text-xs text-blue-700 mt-2">
                  Applies to every active node in the cluster at the time you pick — each node briefly restarts its
                  containers (DNS resolution is interrupted for a few seconds per node).
                </p>
              </>
            )}
            {allPending && (
              <div className="mt-4 pt-4 border-t border-blue-200">
                {!confirmingNow ? (
                  <button onClick={() => { setResult(null); setConfirmingNow(true); }} className="btn-secondary text-sm">
                    Update now
                  </button>
                ) : (
                  <>
                    <p className="text-sm text-blue-900 mb-3">
                      Install {check.latest_version} now? Every active node restarts, so DNS and this site stop
                      responding for a short time.
                    </p>
                    <div className="flex items-center gap-3">
                      <button onClick={() => scheduleUpdate.mutate({ now: true })} disabled={scheduleUpdate.isPending}
                        className="btn-primary text-sm">
                        {scheduleUpdate.isPending ? 'Starting…' : 'Yes, update now'}
                      </button>
                      <button onClick={() => setConfirmingNow(false)} className="text-sm text-slate-500 hover:underline">
                        Not now
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {result && (
          <p className={`text-sm mb-3 ${result.ok ? 'text-green-600' : 'text-red-600'}`}>{result.message}</p>
        )}

        {schedule.length > 0 && (
          <>
            <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Update history</h3>
            <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                <th className="py-1.5">Node</th>
                <th>Target</th>
                <th>Scheduled</th>
                <th>Status</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {schedule.map(s => (
                <tr key={s.id} className="border-b border-slate-100">
                  <td className="py-1.5">{s.hostname}</td>
                  <td>{s.target_version}</td>
                  <td>{new Date(s.scheduled_at).toLocaleString()}</td>
                  <td>
                    <span className={
                      s.status === 'completed' ? 'text-green-600' :
                      s.status === 'failed'    ? 'text-red-600'   :
                      s.status === 'in_progress' ? 'text-amber-600' : 'text-slate-500'
                    }>
                      {s.status}
                    </span>
                  </td>
                  <td className="text-right">
                    {(s.status === 'pending' || s.status === 'in_progress') && (
                      <button onClick={() => cancelUpdate.mutate(s.node_id)} className="text-xs text-red-600 hover:underline">
                        Cancel
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
            </table>
          </>
        )}
      </div>
    </div>
  );
}
