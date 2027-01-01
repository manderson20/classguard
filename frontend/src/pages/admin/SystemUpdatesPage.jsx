import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import ReactMarkdown from 'react-markdown';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { useUpdateRun } from '../../lib/updateRun';
import { UpdateServers } from '../../components/UpdateProgress';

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
// Checks the installed version against the chosen update channel, and lets an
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

  const run = useUpdateRun();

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
          ? 'Starting within about a minute. You can keep using ClassGuard: the progress shows at the top of every page, also while the site restarts.'
          : `Scheduled on ${data.scheduled.length} ${data.scheduled.length === 1 ? 'server' : 'servers'}.`,
      });
      qc.invalidateQueries({ queryKey: ['ha-update-progress'] });
    },
    onError: err => setResult({ ok: false, message: err.message || 'Failed to schedule update' }),
  });

  const cancelUpdate = useMutation({
    mutationFn: nodeId => api.delete(`/ha/schedule-update/${nodeId}`),
    onSuccess: () => {
      setResult(null);
      qc.invalidateQueries({ queryKey: ['ha-update-progress'] });
      qc.invalidateQueries({ queryKey: ['ha-update-history'] });
    },
    onError: err => setResult({ ok: false, message: err.message || 'Failed to cancel' }),
  });

  const several = check?.server_count > 1;
  const activeSchedule = run.nodes.filter(s => s.status === 'pending' || s.status === 'in_progress');
  const hasActive = activeSchedule.length > 0;

  // Once an update finishes or is cancelled, check the version again so the
  // page doesn't keep offering the update that was just installed, and list it
  // in the history.
  const hadActive = useRef(false);
  useEffect(() => {
    if (hadActive.current && !hasActive) {
      refetch();
      qc.invalidateQueries({ queryKey: ['ha-update-history'] });
    }
    hadActive.current = hasActive;
  }, [hasActive, refetch, qc]);

  return (
    <div className="p-6 max-w-5xl mx-auto">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 mb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">System Updates</h1>
          <p className="text-slate-500 text-sm mt-0.5">Check for a new ClassGuard version and schedule when to install it</p>
        </div>
        <UpdateChannel locked={hasActive} />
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
              Latest {CHANNELS[check.channel].label}: <strong>{check.latest_version}</strong>
            </p>
            {check.installed_is_newer ? (
              <p className="text-amber-700 text-xs mt-1">
                The installed version is newer than the latest {CHANNELS[check.channel].label} version. It stays as it
                is until {CHANNELS[check.channel].label} has a newer one.
              </p>
            ) : !check.update_available && (
              <p className="text-green-600 text-xs mt-1">Up to date.</p>
            )}
          </div>
        )}

        {check?.update_available && (
          <div className="bg-blue-50 border border-blue-200 rounded-lg p-4 mb-4">
            <p className="text-sm font-medium text-blue-900 mb-2">
              Update available: {check.current_version} → {check.latest_version}
            </p>
            {check.changes?.length > 0 && <ReleaseNotes changes={check.changes} />}
            {hasActive ? (
              <p className="text-sm text-blue-900 bg-white border border-blue-100 rounded p-2">
                {!run.running
                  ? `Scheduled for ${new Date(activeSchedule[0].scheduled_at).toLocaleString()} — see each server below. Cancel it there first if you want to pick a different time.`
                  : 'Update in progress — see each server below.'}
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
                  {several
                    ? 'The servers update one after the other, so the others keep answering DNS. If one fails, the rest stay as they are. '
                    : 'DNS and this site stop responding for a short time while the server restarts. '}
                  A restore point is made first, so you can go back
                  under <Link to="/admin/backup" className="underline">Backup &amp; Restore</Link>.
                </p>
              </>
            )}
            {!run.running && (
              <div className="mt-4 pt-4 border-t border-blue-200">
                {!confirmingNow ? (
                  <button onClick={() => { setResult(null); setConfirmingNow(true); }} className="btn-secondary text-sm">
                    Update now
                  </button>
                ) : (
                  <>
                    <p className="text-sm text-blue-900 mb-3">
                      Install {check.latest_version} now? {several
                        ? 'The servers update one after the other, the primary first. This site stops responding for a short time.'
                        : 'The server restarts, so DNS and this site stop responding for a short time.'}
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

        {check?.behind.length > 0 && !hasActive && (
          <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 mb-4 text-sm text-amber-900">
            <p className="mb-3">
              {check.behind.map(s => `${s.hostname} still has ${s.version}`).join(', ')}. If its last update failed, the reason is under Update history.
            </p>
            <button onClick={() => { setResult(null); scheduleUpdate.mutate({ now: true }); }} disabled={scheduleUpdate.isPending}
              className="btn-secondary text-sm">
              {scheduleUpdate.isPending ? 'Starting…' : `Update ${check.behind.length === 1 ? check.behind[0].hostname : 'these servers'} now`}
            </button>
          </div>
        )}

        {result && (hasActive || !result.ok) && (
          <p className={`text-sm mb-3 ${result.ok ? 'text-green-600' : 'text-red-600'}`}>{result.message}</p>
        )}

        <UpdateServers run={run} onCancel={nodeId => cancelUpdate.mutate(nodeId)} cancelling={cancelUpdate.isPending} />

        <UpdateHistory />
      </div>
    </div>
  );
}

const NOTES_MARKDOWN = {
  h3: ({ node: _, ...p }) => <h4 className="font-semibold text-slate-800 mt-3 mb-1" {...p} />,
  p:  ({ node: _, ...p }) => <p className="my-1.5" {...p} />,
  ul: ({ node: _, ...p }) => <ul className="list-disc pl-5 space-y-1" {...p} />,
  ol: ({ node: _, ...p }) => <ol className="list-decimal pl-5 space-y-1" {...p} />,
  a:  ({ node: _, ...p }) => <a className="text-primary-600 hover:underline" target="_blank" rel="noreferrer" {...p} />,
  code: ({ node: _, ...p }) => <code className="bg-slate-100 rounded px-1 font-mono" {...p} />,
};

// Every version the update brings, newest first. An update can bring dozens,
// so each is one line that opens.
function ReleaseNotes({ changes }) {
  const [allOpen, setAllOpen] = useState(false);
  return (
    <div className="mb-3">
      {changes.length > 1 && (
        <div className="flex items-center justify-between text-xs mb-1.5">
          <span className="text-blue-900">{changes.length} new versions, newest first</span>
          <button onClick={() => setAllOpen(open => !open)} className="text-blue-600 hover:underline">
            {allOpen ? 'Close All' : 'Open All'}
          </button>
        </div>
      )}
      <div className="bg-white border border-blue-100 rounded max-h-80 overflow-y-auto divide-y divide-slate-100">
        {changes.map(({ version, date, summary, notes }) => (
          <details key={`${version}-${allOpen}`} open={allOpen || changes.length === 1} className="group text-xs text-slate-700">
            <summary className="flex items-baseline gap-2 px-3 py-2 cursor-pointer hover:bg-slate-50 list-none [&::-webkit-details-marker]:hidden">
              <span aria-hidden="true" className="text-slate-400 transition-transform group-open:rotate-90">›</span>
              <strong className="text-slate-900">{version}</strong>
              {date && <span className="text-slate-500 whitespace-nowrap">{new Date(`${date}T00:00`).toLocaleDateString()}</span>}
              <span className="truncate group-open:invisible">{summary}</span>
            </summary>
            <div className="pl-7 pr-3 pb-3">
              <ReactMarkdown components={NOTES_MARKDOWN}>{notes}</ReactMarkdown>
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

const CHANNELS = {
  stable:      { label: 'Stable', text: 'Versions that were tried on a development server first. Use this for servers your school depends on.' },
  development: { label: 'Development', text: 'Every new version as soon as it exists. Use this for a test server, because things can break.' },
};

function UpdateChannel({ locked }) {
  const qc = useQueryClient();
  const { user } = useAuth();
  const [choice, setChoice] = useState(null);
  const { data } = useQuery({ queryKey: ['ha-update-channel'], queryFn: () => api.get('/ha/update-channel') });

  const save = useMutation({
    mutationFn: () => api.put('/ha/update-channel', { channel: choice }),
    onSuccess: saved => {
      setChoice(null);
      qc.setQueryData(['ha-update-channel'], saved);
      qc.invalidateQueries({ queryKey: ['ha-check-update'] });
    },
  });

  if (!data) return null;
  const selected = choice ?? data.channel;
  const canChange = user?.role === 'superadmin';

  return (
    <>
      <fieldset disabled={!canChange || locked || save.isPending}>
        <legend className="text-xs font-medium text-slate-600 mb-1">Versions this server gets</legend>
        <div className="inline-flex border border-slate-300 rounded-lg bg-white p-0.5">
          {Object.entries(CHANNELS).map(([key, { label, text }]) => (
            <label key={key} title={text}
              className={`rounded-md px-3 py-1 text-xs font-medium focus-within:ring-2 focus-within:ring-primary-500 ${
                selected === key ? 'bg-primary-600 text-white' : 'text-slate-600'} ${
                !canChange || locked ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
              <input type="radio" name="update-channel" className="sr-only" checked={selected === key}
                onChange={() => { save.reset(); setChoice(key === data.channel ? null : key); }} />
              {label}
            </label>
          ))}
        </div>
        {(!canChange || locked) && (
          <p className="text-xs text-slate-500 mt-1">
            {canChange ? 'You can change it when no update is scheduled or running.' : 'Only a super admin can change it.'}
          </p>
        )}
      </fieldset>
      {choice && (
        <div className="basis-full bg-white border border-slate-200 rounded-xl p-4 shadow-sm">
          <p className="text-sm text-slate-800">
            <strong>{CHANNELS[choice].label}:</strong> {CHANNELS[choice].text} The same for every server in the cluster.
          </p>
          <p className="text-sm text-slate-600 mt-1 mb-3">
            {choice === 'development'
              ? 'You can switch back later, but the servers then keep the version they have until Stable has a newer one.'
              : 'Nothing is installed right away. If these servers already have a newer version than Stable, they keep it until Stable has a newer one.'}
          </p>
          <div className="flex items-center gap-3">
            <button onClick={() => save.mutate()} disabled={locked || save.isPending} className="btn-primary text-sm">
              {save.isPending ? 'Saving…' : `Switch to ${CHANNELS[choice].label}`}
            </button>
            <button onClick={() => { save.reset(); setChoice(null); }} className="text-sm text-slate-500 hover:underline">Cancel</button>
          </div>
          {save.error && <p className="text-sm text-red-600 mt-2">{save.error.message}</p>}
        </div>
      )}
    </>
  );
}

function UpdateHistory() {
  const [page, setPage] = useState(1);
  const { data } = useQuery({
    queryKey: ['ha-update-history', page],
    queryFn:  () => api.get(`/ha/update-history?page=${page}`),
    placeholderData: keepPreviousData,
    staleTime: 0,
  });
  if (!data?.total) return null;
  const pageCount = Math.ceil(data.total / data.page_size);

  return (
    <>
      <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Update history</h3>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
            <th className="py-1.5">Node</th>
            <th>Version</th>
            <th>Scheduled</th>
            <th>Finished</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {data.rows.map(s => (
            <tr key={s.id} className="border-b border-slate-100">
              <td className="py-1.5">{s.hostname}</td>
              <td>{s.target_version}</td>
              <td>{new Date(s.scheduled_at).toLocaleString()}</td>
              <td>{s.completed_at ? new Date(s.completed_at).toLocaleString() : '—'}</td>
              <td className={s.cancelled ? 'text-slate-500' : s.status === 'completed' ? 'text-green-600' : 'text-red-600'}>
                {s.cancelled ? 'cancelled' : s.restored ? 'restored' : s.status}
                {s.error && <span className="block text-xs text-slate-500">{s.error}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {pageCount > 1 && (
        <div className="flex items-center justify-between mt-4 text-sm">
          <span className="text-slate-400">Page {page} of {pageCount.toLocaleString()}</span>
          <div className="flex gap-2">
            <button className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40" disabled={page <= 1}
              onClick={() => setPage(p => p - 1)}>
              ← Previous
            </button>
            <button className="btn-secondary text-xs px-3 py-1.5 disabled:opacity-40" disabled={page >= pageCount}
              onClick={() => setPage(p => p + 1)}>
              Next →
            </button>
          </div>
        </div>
      )}
    </>
  );
}
