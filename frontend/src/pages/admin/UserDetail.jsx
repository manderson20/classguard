import { useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiChevronLeft } from '@mdi/js';
import { useParams, Link, useNavigate, useSearchParams } from 'react-router';
import EditRolesModal from '../../components/admin/EditRolesModal';
import { coversOf } from '../../lib/places';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { levelKind } from '../../components/policy/levels';
import Avatar from '../../components/Avatar';
import { accountTypeLabel } from '../../lib/accountTypes';
import { useAuth } from '../../contexts/AuthContext';
import AccountOff from '../../components/admin/AccountOff';
import ExportHistory from '../../components/admin/ExportHistory';
import LiveViewModal from '../../components/LiveViewModal';
import LockHistory from '../../components/LockHistory';
import Modal from '../../components/Modal';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Status from '../../components/page/Status';
import { ask, tell } from '../../lib/ask';

// One line of the last day: DNS lookups or pages in Chrome.
function Activity({ title, link, more, rows, empty }) {
  return (
    <div className="table-card self-start overflow-hidden">
      <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-200">
        <h2 className="font-semibold text-slate-900">{title} <span className="font-normal text-slate-500 text-sm">Last 24 Hours</span></h2>
        <Link to={more} className="text-sm font-medium text-primary-700 hover:underline whitespace-nowrap pointer-coarse:py-2.5">{link}</Link>
      </div>
      {rows.length === 0 ? <p className="text-slate-500 text-sm px-4 py-6 text-center">{empty}</p> : (
        <ul className="max-h-96 overflow-y-auto divide-y divide-slate-100 text-sm">
          {rows.map((row, i) => (
            <li key={i} className="flex items-center gap-3 px-4 py-2">
              <span className="text-slate-500 whitespace-nowrap tabular-nums">{new Date(row.at).toLocaleTimeString([], { timeStyle: 'short' })}</span>
              <span className="min-w-0 flex-1 truncate text-slate-800" title={row.full}>{row.text}</span>
              {row.action === 'blocked' ? <Status kind="bad">Blocked</Status> : row.action === 'allowed' ? <Status kind="good">Allowed</Status> : <span className="text-slate-500">{row.action || '—'}</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// What replaces or limits the policy for the moment.
const NOW = { lesson: 'In a class that allows only some websites.', penalty_box: 'In the Penalty Box.', lockdown: 'In a locked test.' };

export default function UserDetail() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams(); // ?roles=1 opens Edit Roles
  const { user: viewer, can, canHere, startImpersonation } = useAuth();
  const [liveViewOpen, setLiveViewOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);
  const canLiveView    = canHere('live_view.view');
  const isSuperAdmin   = viewer?.role === 'superadmin';
  const canImpersonate = can('impersonate_users.edit');
  const canEditSchools = can('users.edit');

  const impersonate = useMutation({
    mutationFn: () => startImpersonation(userId),
    onSuccess:  () => navigate('/classes'),
    onError:    (err) => tell('This didn’t work', err.message),
  });
  const viewAs = async () => {
    const yes = await ask({
      title: `View as ${user.full_name || user.email}?`, action: 'View as This Teacher', danger: false,
      text: 'You see ClassHawk as they do for 30 minutes. This is recorded in Impersonation Audit.',
    });
    if (yes) impersonate.mutate();
  };

  // Parent report — screen time + flagged safety events only (no raw
  // browsing history, no screenshot images), see services/parentReport.js.
  // Binary PDF response, so it goes through a raw fetch + blob download
  // rather than the JSON-only `api` helper.
  const [reportOpen, setReportOpen] = useState(false);
  const [reportFrom, setReportFrom] = useState(() => new Date(Date.now() - 30 * 86400_000).toISOString().slice(0, 10));
  const [reportTo, setReportTo]     = useState(() => new Date().toISOString().slice(0, 10));
  const [reportError, setReportError] = useState(null);
  const [reportLoading, setReportLoading] = useState(false);

  const downloadParentReport = async () => {
    setReportError(null);
    setReportLoading(true);
    try {
      const token = localStorage.getItem('cg_token');
      const params = new URLSearchParams({ from: reportFrom, to: reportTo });
      const res = await fetch(`/api/v1/parent-report/${userId}?${params}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `Failed to generate report (${res.status})`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `parent-filter-report-${(user?.full_name || 'student').replace(/\s+/g, '-')}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setReportOpen(false);
      setReportError(null);
    } catch (err) {
      setReportError(err.message);
    } finally {
      setReportLoading(false);
    }
  };

  // Local-password fallback (not just for accounts created locally — this
  // also works on a Google-synced account, so there's always a way in if
  // Google SSO itself is ever the thing that's broken).
  const [resetOpen, setResetOpen] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [resetResult, setResetResult] = useState(null);
  const resetPassword = useMutation({
    mutationFn: () => api.put(`/users/${userId}/password`, { password: newPassword }),
    onSuccess:  (saved) => { if (saved.token) localStorage.setItem('cg_token', saved.token); setResetResult({ ok: true, msg: 'Password updated. Other devices are signed out.' }); setNewPassword(''); },
    onError:    (err) => setResetResult({ ok: false, msg: err.message }),
  });

  const { data: user, isLoading: uLoading } = useQuery({
    queryKey: ['user', userId],
    queryFn:  () => api.get(`/users/${userId}`),
  });

  const { data: policy } = useQuery({
    queryKey: ['user-policy', userId],
    queryFn:  () => api.get(`/users/${userId}/effective-policy`), enabled: user?.role === 'student',
  });

  const { data: logs = [] } = useQuery({
    queryKey: ['user-dns-logs', userId],
    queryFn:  () => {
      const from = new Date(Date.now() - 86400_000).toISOString();
      return api.get(`/dns/logs?student_id=${userId}&from=${from}&limit=50`).then(r => r.results || []);
    },
    enabled:  can('dns_logs.view'),
  });

  const { data: history = [] } = useQuery({
    queryKey: ['user-browser-history', userId],
    queryFn:  () => {
      const from = new Date(Date.now() - 86400_000).toISOString();
      return api.get(`/extension/browser-history?student_id=${userId}&from=${from}&limit=50`).then(r => r.results || []);
    },
    enabled:  canHere('browser_history.view'),
  });

  const { data: infosecData } = useQuery({
    queryKey: ['user-infoseciq', user?.email],
    queryFn:  () => api.get(`/infoseciq/learners/by-email/${encodeURIComponent(user.email)}`),
    enabled:  !!user?.email && can('infoseciq.view'),
    retry:    false,
  });

  if (uLoading) {
    return <div className="p-6 text-slate-400 text-sm">Loading…</div>;
  }
  if (!user) {
    return <div className="p-6 text-red-600 text-sm">User not found</div>;
  }

  const name = user.full_name || user.email;
  const student = user.role === 'student';
  const closePassword = () => { setResetOpen(false); setNewPassword(''); setResetResult(null); };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <Link to="/admin/users" className="inline-flex items-center gap-1 text-sm font-medium text-primary-700 hover:underline mb-2 pointer-coarse:min-h-11">
        <Icon path={mdiChevronLeft} size={0.7} />Users
      </Link>
      <PageHeader title={name} actions={<>
        <RowMenu text="More Actions" items={[
          student && (can('reports.view') || viewer?.limited?.includes('class_reports.view')) && { label: 'Generate Parent Filter Report', onClick: () => { setReportOpen(true); setReportError(null); } },
          student && canHere('history_export.view') && { label: 'Export History', onClick: () => setExportOpen(true) },
          canImpersonate && user.role === 'teacher' && user.id !== viewer?.id && { label: 'View as This Teacher', onClick: viewAs, disabled: impersonate.isPending },
          isSuperAdmin && user.id !== viewer?.id && { label: 'Edit Roles', onClick: () => setSearchParams({ roles: 1 }) },
          isSuperAdmin && { label: 'Set / Reset Local Password', onClick: () => { setResetResult(null); setResetOpen(true); } },
        ]} />
        {canLiveView && student && <button className="btn-primary" onClick={() => setLiveViewOpen(true)}>View Browser</button>}
      </>}>
        {user.full_name && user.email}
      </PageHeader>
      {isSuperAdmin && searchParams.has('roles') && user.id !== viewer?.id && <EditRolesModal user={user} onClose={() => setSearchParams({}, { replace: true })} />}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Profile */}
        <div className="card p-5 space-y-3">
          <Avatar photoUrl={user.photo_url} name={user.full_name} email={user.email} className="w-14 h-14 text-xl" />

          <AccountOff user={user} />

          <div className="space-y-2.5 text-sm">
            <Row label="Account Type" value={accountTypeLabel(user)} />
            {!student && user.role !== 'superadmin' && user.extra_roles?.length > 0 && <Row label="Roles" value={user.extra_roles.map(r => r.name).join(', ')} />}
            {user.role_limits && !student && coversOf(user).length > 0 && <Row label="Covers" value={coversOf(user).join('; ')} />}
            <Row label="Google OU" value={<span className="break-words">{user.google_ou || '—'}</span>} />
            <Row label="School" value={<UserSchools user={user} canEdit={canEditSchools} />} />
            <Row label="Joined" value={new Date(user.created_at).toLocaleDateString()} />
          </div>
        </div>

        {user.role === 'student' && (
          <div className="card p-5 lg:col-span-2">
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-slate-900">Policy</h2>
              {can('policies.view') && <Link to={`/admin/policy-map?tab=check&student=${user.id}`} className="btn-secondary btn-sm">Check a Website</Link>}
            </div>
            {policy && (<>
              {NOW[policy.mode] && <p className="mb-3 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 text-sm text-amber-900">{NOW[policy.mode]}</p>}
              <ol className="space-y-2 text-sm">
                {(policy.levels || []).map((l, i) => <Row key={i} label={levelKind(l)} value={can('policies.view') ? <Link to={`/admin/policies/${l.id}`} className="text-primary-600 hover:underline">{l.name}</Link> : l.name} />)}
              </ol>
              {!policy.levels?.length && <p className="text-sm text-slate-600">No Policy</p>}
            </>)}
          </div>
        )}
      </div>

      {user.role === 'student' && canHere('lock_history.view') && <div className="mt-6"><LockHistory studentId={user.id} /></div>}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 mt-4 sm:mt-6">
        {canHere('browser_history.view') && (
          <Activity title="Extension Activity" link="Full History" more={`/admin/browser-history?student_id=${userId}`} empty="No extension activity in the last 24 hours."
            rows={history.map(r => ({ at: r.visited_at, text: r.title || r.url, full: r.url, action: r.action }))} />
        )}
        {can('dns_logs.view') && (
          <Activity title="DNS Activity" link="Full Logs" more={`/admin/dns/logs?student_id=${userId}`} empty="No DNS activity in the last 24 hours."
            rows={logs.map(r => ({ at: r.queried_at, text: r.domain, full: r.domain, action: r.action }))} />
        )}
        {/* Infosec IQ grade card — only shown for users who are Infosec IQ learners */}
        {infosecData && (
          <div className="card p-5 lg:col-span-2">
            <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
              <h2 className="text-sm font-semibold text-slate-700">Security Awareness: Infosec IQ</h2>
              <div className="flex gap-2 items-center">
                <button
                  onClick={async () => {
                    const token = localStorage.getItem('cg_token');
                    const res = await fetch(`/api/v1/infoseciq/exit-ticket/${encodeURIComponent(user.email)}`, {
                      headers: { Authorization: `Bearer ${token}` },
                    });
                    if (!res.ok) {
                      const body = await res.json().catch(() => ({}));
                      tell('The exit ticket couldn’t be made', body.error || `The server answered ${res.status}.`);
                      return;
                    }
                    const blob = await res.blob();
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `exit-ticket-${(user.full_name || user.email).replace(/\s+/g, '-')}.pdf`;
                    a.click();
                    URL.revokeObjectURL(url);
                  }}
                  className="btn-secondary btn-sm"
                >
                  Exit Ticket PDF
                </button>
                <Link to="/admin/infoseciq/grade-cards" className="text-sm font-medium text-primary-700 hover:underline pointer-coarse:py-2.5">View All</Link>
              </div>
            </div>

            <div className="flex gap-6 flex-wrap items-start">
              {/* Grade badge */}
              <div className="flex flex-col items-center gap-1 flex-shrink-0">
                <div className={`w-16 h-16 rounded-xl flex items-center justify-center text-3xl font-bold border-2 ${
                  infosecData.letter_grade === 'A' ? 'bg-green-50  border-green-300  text-green-700' :
                  infosecData.letter_grade === 'B' ? 'bg-blue-50   border-blue-300   text-blue-700'  :
                  infosecData.letter_grade === 'C' ? 'bg-yellow-50 border-yellow-300 text-yellow-700':
                  infosecData.letter_grade === 'D' ? 'bg-orange-50 border-orange-300 text-orange-700':
                  infosecData.letter_grade === 'F' ? 'bg-red-50    border-red-300    text-red-700'   :
                  'bg-slate-50 border-slate-200 text-slate-400'
                }`}>
                  {infosecData.letter_grade || '—'}
                </div>
                <span className="text-xs text-slate-400">Grade</span>
              </div>

              {/* Stats grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 flex-1">
                {[
                  { label: 'Grade Score',      value: infosecData.grade_score ? `${infosecData.grade_score}/100` : '—' },
                  { label: 'Training Complete', value: `${Math.round(infosecData.training_completion_pct || 0)}%` },
                  { label: 'Times Phished',    value: infosecData.phished_count ?? 0,
                    cls: (infosecData.phished_count > 2) ? 'text-red-600' : (infosecData.phished_count > 0) ? 'text-orange-600' : 'text-green-600' },
                  { label: 'Data Entry Events',value: infosecData.data_entry_count ?? 0,
                    cls: (infosecData.data_entry_count > 0) ? 'text-red-600' : '' },
                  { label: 'Modules Assigned', value: infosecData.modules_enrolled ?? infosecData.courses_assigned ?? 0 },
                  { label: 'Modules Completed',value: infosecData.modules_completed ?? infosecData.courses_completed ?? 0 },
                  { label: 'Time Trained',     value: infosecData.training_time_minutes ? `${infosecData.training_time_minutes} min` : '—' },
                  { label: 'Last Activity',    value: infosecData.last_activity_at ? new Date(infosecData.last_activity_at).toLocaleDateString() : '—' },
                ].map(s => (
                  <div key={s.label} className="bg-slate-50 rounded-lg px-3 py-2">
                    <div className="text-xs text-slate-400 uppercase tracking-wide">{s.label}</div>
                    <div className={`font-semibold text-sm mt-0.5 ${s.cls || 'text-slate-800'}`}>{s.value}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Training completion bar */}
            <div className="mt-4">
              <div className="flex justify-between text-xs text-slate-500 mb-1">
                <span>Training Completion</span>
                <span>{infosecData.modules_completed ?? 0} / {infosecData.modules_enrolled ?? 0} modules</span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full ${
                    (infosecData.training_completion_pct || 0) >= 80 ? 'bg-green-500' :
                    (infosecData.training_completion_pct || 0) >= 50 ? 'bg-yellow-400' : 'bg-red-400'
                  }`}
                  style={{ width: `${Math.min(100, infosecData.training_completion_pct || 0)}%` }}
                />
              </div>
            </div>

            {/* Phishing history */}
            {infosecData.phishing_history?.length > 0 && (
              <div className="mt-4 border-t border-slate-100 pt-4">
                <h3 className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">Recent Phishing Campaigns</h3>
                <div className="space-y-1">
                  {infosecData.phishing_history.slice(0, 5).map((h, i) => (
                    <div key={i} className="flex items-center gap-3 text-xs py-1 border-b border-slate-50 last:border-0">
                      <span className="flex-1 font-medium text-slate-700 truncate">{h.campaign_name}</span>
                      <div className="flex gap-1.5 flex-shrink-0">
                        {h.clicked_at  && <span className="px-1.5 py-0.5 rounded bg-red-100    text-red-700    font-medium">Clicked</span>}
                        {h.opened_at && !h.clicked_at && <span className="px-1.5 py-0.5 rounded bg-yellow-100 text-yellow-700 font-medium">Opened</span>}
                        {h.reported_at && <span className="px-1.5 py-0.5 rounded bg-green-100  text-green-700  font-medium">Reported</span>}
                        {!h.clicked_at && !h.opened_at && !h.reported_at && <span className="text-slate-400">No action</span>}
                      </div>
                      <span className="text-slate-400 w-20 text-right flex-shrink-0">
                        {h.sent_at ? new Date(h.sent_at).toLocaleDateString() : '—'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {liveViewOpen && (
        <LiveViewModal student={user} onClose={() => setLiveViewOpen(false)} />
      )}

      {exportOpen && <ExportHistory student={user} onClose={() => setExportOpen(false)} />}

      {reportOpen && (
        <Modal title="Parent Filter Report" onClose={() => setReportOpen(false)} footer={<>
          <button className="btn-secondary" onClick={() => setReportOpen(false)} disabled={reportLoading}>Cancel</button>
          <button className="btn-primary" disabled={reportLoading || !reportFrom || !reportTo} onClick={downloadParentReport}>{reportLoading ? 'Generating…' : 'Download PDF'}</button>
        </>}>
          <p className="text-sm text-slate-600 mb-4">
            A PDF for the parents of {name}, with screen time and flagged safety events. Browsing history and screenshots aren&rsquo;t
            included.
          </p>
          <div className="grid grid-cols-2 gap-3 text-sm font-medium text-slate-700">
            <label>Start Date
              <input type="date" className="input text-sm mt-1" value={reportFrom} max={reportTo} onChange={e => setReportFrom(e.target.value)} />
            </label>
            <label>End Date
              <input type="date" className="input text-sm mt-1" value={reportTo} min={reportFrom} max={new Date().toISOString().slice(0, 10)} onChange={e => setReportTo(e.target.value)} />
            </label>
          </div>
          {reportError && <p role="alert" className="text-sm text-red-600 mt-3">{reportError}</p>}
        </Modal>
      )}

      {resetOpen && (
        <Modal title="Set / Reset Local Password" onClose={closePassword} footer={<>
          <button className="btn-secondary" onClick={closePassword}>{resetResult?.ok ? 'Close' : 'Cancel'}</button>
          <button className="btn-primary" disabled={newPassword.length < 10 || resetPassword.isPending} onClick={() => resetPassword.mutate()}>{resetPassword.isPending ? 'Saving…' : 'Save Password'}</button>
        </>}>
          <label className="block text-sm text-slate-600">
            {name} can then sign in with this password too, also if they normally use Google.
            <input type="password" className="input text-sm mt-3" autoComplete="new-password" placeholder="New password (10 or more characters)"
              value={newPassword} onChange={e => setNewPassword(e.target.value)} />
          </label>
          {resetResult && <p role="status" className={`text-sm mt-3 ${resetResult.ok ? 'text-green-700' : 'text-red-600'}`}>{resetResult.msg}</p>}
        </Modal>
      )}
    </div>
  );
}

const SOURCE_LABEL = { ou: 'Google OU', oneroster: 'OneRoster', manual: 'added by an admin' };

// The user's schools, with where each membership comes from. Admins can add
// or remove schools by hand (e.g. staff who serve several buildings); OU and
// OneRoster memberships follow the Roster Sync page's school settings.
function UserSchools({ user, canEdit }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [picked, setPicked]   = useState([]);
  const [error, setError]     = useState(null);
  const schools = user.schools || [];

  const { data: allSchools = [] } = useQuery({
    queryKey: ['schools'],
    queryFn:  () => api.get('/schools'),
    enabled:  editing,
  });

  const save = useMutation({
    mutationFn: () => api.put(`/users/${user.id}/schools`, { school_ids: picked }),
    onSuccess:  () => { setEditing(false); qc.invalidateQueries({ queryKey: ['user', user.id] }); },
    onError:    (err) => setError(err.message),
  });

  const startEdit = () => {
    setPicked(schools.filter(s => s.sources.includes('manual')).map(s => s.id));
    setError(null);
    setEditing(true);
  };

  if (editing) {
    const automatic = new Set(schools.filter(s => s.sources.some(src => src !== 'manual')).map(s => s.id));
    return (
      <div className="space-y-1 text-xs">
        {allSchools.map(s => (
          <label key={s.id} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={automatic.has(s.id) || picked.includes(s.id)}
              disabled={automatic.has(s.id)}
              onChange={e => setPicked(prev => e.target.checked ? [...prev, s.id] : prev.filter(id => id !== s.id))}
            />
            <span>{s.name}</span>
            {automatic.has(s.id) && <span className="text-slate-400">(automatic)</span>}
          </label>
        ))}
        {allSchools.length === 0 && <div className="text-slate-400">No schools set up yet (Roster Sync › Schools).</div>}
        {error && <div className="text-red-600">{error}</div>}
        <div className="flex gap-2 pt-1">
          <button className="btn-primary btn-sm" onClick={() => save.mutate()} disabled={save.isPending}>Save</button>
          <button className="btn-secondary btn-sm" onClick={() => setEditing(false)}>Cancel</button>
        </div>
      </div>
    );
  }

  return (
    <div className="text-right">
      {schools.length === 0 ? <span className="text-slate-400">—</span> : schools.map(s => (
        <div key={s.id} title={s.sources.map(src => SOURCE_LABEL[src] || src).join(', ')}>
          {s.name}{' '}
          <span className="text-xs text-slate-500">{s.sources.map(src => SOURCE_LABEL[src] || src).join(', ')}</span>
        </div>
      ))}
      {canEdit && <button className="ml-2 text-sm font-medium text-primary-700 hover:underline pointer-coarse:py-2.5 pointer-coarse:pl-6" onClick={startEdit}>Edit</button>}
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="text-slate-500 flex-shrink-0">{label}</span>
      <span className="text-right text-slate-800">{value}</span>
    </div>
  );
}
