import { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { can } from '../../lib/access';
import { ask } from '../../lib/ask';
import api from '../../lib/api';
import PageHeader from '../../components/page/PageHeader';
import RowMenu from '../../components/page/RowMenu';
import Tabs from '../../components/page/Tabs';
import RestorePoints from '../../components/RestorePoints';
import TimeZone from '../../components/TimeZone';
import ScreenshotRestore from '../../components/ScreenshotRestore';
import { BackupKeys, RestoreFinish } from '../../components/RestoreKeys';
import SftpBackup from '../../components/SftpBackup';
import InstructionsLink from '../../components/InstructionsLink';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function fmtSize(bytes) {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${bytes} B`;
}

function ScheduledSection() {
  const [data, setData]   = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy]   = useState(false);
  const [saved, setSaved] = useState(false);

  // Editable schedule form state
  const [schedule, setSchedule]   = useState('off');
  const [time, setTime]           = useState('02:30');
  const [day, setDay]             = useState(0);
  const [retention, setRetention] = useState(14);
  const [passphrase, setPassphrase] = useState('');

  const token = localStorage.getItem('cg_token');
  const authed = useCallback((path, opts = {}) =>
    fetch(`/api/v1${path}`, { ...opts, headers: { Authorization: `Bearer ${token}`, ...opts.headers } }), [token]);

  const load = useCallback(async () => {
    try {
      const res  = await authed('/backup/scheduled');
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load');
      setData(json);
      setSchedule(json.schedule.schedule);
      setTime(json.schedule.time);
      setDay(json.schedule.day);
      setRetention(json.schedule.retention);
    } catch (e) {
      setError(e.message);
    }
  }, [authed]);

  useEffect(() => { load(); }, [load]);

  async function saveConfig() {
    setBusy(true); setError(''); setSaved(false);
    try {
      const body = {
        backup_schedule: schedule,
        backup_schedule_time: time,
        backup_schedule_day: String(day),
        backup_retention_count: String(retention),
      };
      // Blank means "keep the stored passphrase" — never overwrite with ''.
      if (passphrase) body.backup_passphrase = passphrase;
      const res = await authed('/settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to save');
      setPassphrase('');
      setSaved(true);
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function includeVideos(on) {
    setBusy(true); setError('');
    try {
      await api.put('/settings', { backup_classpulse_videos: String(on) });
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    setBusy(true); setError('');
    try {
      const res  = await authed('/backup/scheduled/run', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Backup failed');
      await load();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function download(name) {
    setError('');
    try {
      const res = await authed(`/backup/scheduled/${name}`);
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Download failed (${res.status})`);
      }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e.message);
    }
  }

  async function remove(name) {
    if (!await ask({ title: `Delete ${name}?`, text: 'This cannot be undone.' })) return;
    setError('');
    try {
      const res = await authed(`/backup/scheduled/${name}`, { method: 'DELETE' });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Delete failed');
      }
      await load();
    } catch (e) {
      setError(e.message);
    }
  }

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-1">Scheduled Backups</h2>
      <p className="text-sm text-slate-500 mb-4">
        Encrypted backups, saved on the primary server. Download copies or send them to an SFTP server, and keep
        them somewhere else. Super admins only. <InstructionsLink to="backup-restore" />
      </p>

      {data && !data.passphraseSet && schedule !== 'off' && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 mb-4">No backup passphrase is set. Scheduled backups are skipped until you set one below.</div>
      )}

      {schedule !== 'off' && <TimeZone />}

      <div className="grid grid-cols-2 gap-3 max-w-lg mb-3">
        <div>
          <label className="label">Schedule</label>
          <select className="input" value={schedule} onChange={e => setSchedule(e.target.value)}>
            <option value="off">Off</option>
            <option value="daily">Daily</option>
            <option value="weekly">Weekly</option>
          </select>
        </div>
        <div>
          <label className="label">Time</label>
          <input type="time" className="input" value={time} onChange={e => setTime(e.target.value)} />
        </div>
        {schedule === 'weekly' && (
          <div>
            <label className="label">Day</label>
            <select className="input" value={day} onChange={e => setDay(Number(e.target.value))}>
              {DAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
            </select>
          </div>
        )}
        <div>
          <label className="label">Keep Most Recent</label>
          <input
            type="number" min="1" max="365" className="input"
            value={retention}
            onChange={e => setRetention(Math.max(1, parseInt(e.target.value, 10) || 1))}
          />
        </div>
        <div className="col-span-2">
          <label className="label">Backup Passphrase</label>
          <input
            type="password" className="input"
            placeholder={data?.passphraseSet ? "Set, leave blank to keep" : 'Required for scheduled backups'}
            value={passphrase}
            onChange={e => setPassphrase(e.target.value)}
          />
          {passphrase.length > 0 && passphrase.length < 8 && (
            <p className="text-xs text-red-600 mt-1">At least 8 characters</p>
          )}
        </div>
      </div>

      <div className="flex gap-2 mb-4">
        <button
          className="btn-primary"
          onClick={saveConfig}
          disabled={busy || (passphrase.length > 0 && passphrase.length < 8)}
        >
          Save Schedule
        </button>
        <button
          className="btn-secondary"
          onClick={runNow}
          disabled={busy || !data?.passphraseSet}
          title={data?.passphraseSet ? '' : 'Set a passphrase first'}
        >
          {busy ? 'Working…' : 'Back Up Now'}
        </button>
        {saved && <span className="text-xs text-green-600 self-center">Saved.</span>}
      </div>

      {error && <p className="text-xs text-red-600 mb-3">{error}</p>}

      {data?.files?.length > 0 ? (
        <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th>File</th>
              <th>Created</th>
              <th>Size</th>
              <th>Version</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {data.files.map(f => (
              <tr key={f.name}>
                <td className="font-mono">{f.name}</td>
                <td data-label="Created">{f.createdAt ? new Date(f.createdAt).toLocaleString() : '—'}</td>
                <td data-label="Size">{fmtSize(f.size)}</td>
                <td data-label="Version">{f.classguardVersion || '—'}</td>
                <td className="text-right whitespace-nowrap">
                  <RowMenu label={f.name} items={[
                    { label: 'Download', onClick: () => download(f.name) },
                    { label: 'Delete', danger: true, onClick: () => remove(f.name) },
                  ]} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : (
        data && <p className="text-xs text-slate-500">No scheduled backups yet.</p>
      )}

      <h3 className="font-semibold text-slate-900 mt-6 mb-1">Screenshots and Lesson Files</h3>
      <p className="text-xs text-slate-500 mb-2">
        Made together with each backup, with the same passphrase. Only the newest two are kept, because each one holds
        all of them. Pictures of blocked pages that nobody started to review are left out.
      </p>
      {data?.lessonFiles && (
        <div className="text-sm text-slate-700 mb-3 space-y-1">
          <p>Slide pictures of ClassPulse lessons: {data.lessonFiles.pictures.count.toLocaleString()}, {fmtSize(data.lessonFiles.pictures.bytes)}. Always included.</p>
          <p>Uploaded lesson videos: {data.lessonFiles.videos.count.toLocaleString()}, {fmtSize(data.lessonFiles.videos.bytes)}. {data.lessonFiles.videos.included ? 'Included.' : 'Not included.'}</p>
          <label className="inline-flex items-center gap-2 pointer-coarse:min-h-11">
            <input type="checkbox" className="w-4 h-4 accent-primary-600" checked={data.lessonFiles.videos.included} disabled={busy} onChange={e => includeVideos(e.target.checked)} />
            Include Lesson Videos
          </label>
        </div>
      )}
      {data?.screenshotsProblem && (
        <p role="alert" className="text-xs text-red-700 mb-2">The last one failed: {data.screenshotsProblem}</p>
      )}
      {data?.screenshotFiles?.map(f => (
        <div key={f.name} className="flex flex-wrap items-center gap-x-4 text-sm text-slate-600 py-2 border-b border-slate-100">
          <span className="font-mono text-xs">{f.name}</span>
          <span>{new Date(f.createdAt).toLocaleString()}</span>
          <span>{fmtSize(f.size)}</span>
          <span className="ml-auto">
            <RowMenu label={f.name} items={[
              { label: 'Download', onClick: () => download(f.name) },
              { label: 'Delete', danger: true, onClick: () => remove(f.name) },
            ]} />
          </span>
        </div>
      ))}
      {data && !data.screenshotFiles?.length && <p className="text-xs text-slate-500">Nothing backed up yet.</p>}

      {data && <SftpBackup scheduleOn={data.schedule.schedule !== 'off'} />}
    </div>
  );
}

function ExportSection() {
  const [passphrase, setPassphrase] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  const mismatch = confirm.length > 0 && confirm !== passphrase;
  const canExport = passphrase.length >= 8 && confirm === passphrase && !busy;

  async function doExport() {
    setBusy(true);
    setError('');
    setDone(false);
    try {
      const token = localStorage.getItem('cg_token');
      const res = await fetch('/api/v1/backup/export', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ passphrase }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || `Export failed (${res.status})`);
      }
      const blob = await res.blob();
      const url  = URL.createObjectURL(blob);
      const a    = document.createElement('a');
      a.href = url;
      a.download = `classguard-backup-${new Date().toISOString().slice(0, 10)}.cgbk`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setDone(true);
      setPassphrase('');
      setConfirm('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-1">Export Backup</h2>
      <p className="text-sm text-slate-500 mb-4">Downloads the configuration as an encrypted file. Activity history isn't included. The file can't be opened without its passphrase. <InstructionsLink to="backup-restore" /></p>
      <div className="space-y-3 max-w-sm">
        <div>
          <label className="label">Passphrase</label>
          <input
            type="password"
            className="input"
            placeholder="At least 8 characters"
            value={passphrase}
            onChange={e => setPassphrase(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Confirm Passphrase</label>
          <input
            type="password"
            className="input"
            value={confirm}
            onChange={e => setConfirm(e.target.value)}
          />
          {mismatch && <p className="text-xs text-red-600 mt-1">Passphrases don't match</p>}
        </div>
        <button className="btn-primary" onClick={doExport} disabled={!canExport}>
          {busy ? 'Building Backup…' : 'Download Backup'}
        </button>
        {done && <p className="text-xs text-green-600">Downloaded. Store it somewhere safe.</p>}
        {error && <p className="text-xs text-red-600">{error}</p>}
      </div>
    </div>
  );
}

function RestoreSection() {
  const [file, setFile]   = useState(null);
  const [preview, setPreview] = useState(null);
  const [confirmText, setConfirmText] = useState('');
  const [passphrase, setPassphrase]   = useState('');
  const [replaceExtension, setReplaceExtension] = useState(false);
  const [busy, setBusy]   = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);

  function reset() {
    setFile(null); setPreview(null); setConfirmText(''); setPassphrase('');
    setError(''); setResult(null); setReplaceExtension(false);
  }

  async function handleFile(f) {
    reset();
    setFile(f);
    setBusy(true);
    try {
      const token = localStorage.getItem('cg_token');
      const form  = new FormData();
      form.append('file', f);
      const res = await fetch('/api/v1/backup/preview', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Could not read this file');
      setPreview(data);
    } catch (e) {
      setError(e.message);
      setFile(null);
    } finally {
      setBusy(false);
    }
  }

  async function doRestore() {
    setBusy(true);
    setError('');
    try {
      const token = localStorage.getItem('cg_token');
      const form  = new FormData();
      form.append('file', file);
      form.append('passphrase', passphrase);
      form.append('replace_extension_key', replaceExtension);
      const res = await fetch('/api/v1/backup/restore', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: form,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Restore failed');
      setResult(data);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  }

  const totalRows = preview ? Object.values(preview.rowCounts || {}).reduce((a, b) => a + b, 0) : 0;
  const canRestore = preview && confirmText === 'RESTORE' && passphrase.length > 0 && !busy;

  return (
    <div className="card p-5">
      <h2 className="font-semibold text-slate-900 mb-1">Restore an Encrypted Backup</h2>
      <p className="text-sm text-slate-500 mb-4">For a new, empty server. Restoring deletes what those tables hold now. To go back on this server, use a restore point. <InstructionsLink to="backup-restore" /></p>

      {!result && (
        <div className="max-w-md">
          <input
            type="file"
            accept=".cgbk"
            className="text-sm max-w-full"
            onChange={e => e.target.files[0] && handleFile(e.target.files[0])}
          />

          {busy && !preview && <p className="text-xs text-slate-500 mt-2">Reading file…</p>}

          {preview && (
            <div className="mt-4 space-y-3">
              <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-xs text-amber-800 space-y-1">
                <p><strong>Created:</strong> {new Date(preview.createdAt).toLocaleString()}</p>
                <p><strong>From ClassGuard version:</strong> {preview.classguardVersion} (server {preview.nodeId})</p>
                <p><strong>Tables:</strong> {preview.tables.length} · <strong>Total rows:</strong> {totalRows.toLocaleString()}</p>
                {preview.files?.length > 0 && (
                  <p><strong>Files:</strong> {preview.files.join(', ')}</p>
                )}
              </div>
              <BackupKeys preview={preview} replaceExtension={replaceExtension} onReplaceExtension={setReplaceExtension} />

              <div>
                <label className="label">Type RESTORE to confirm you want to overwrite this server's configuration</label>
                <input
                  className="input font-mono"
                  value={confirmText}
                  onChange={e => setConfirmText(e.target.value)}
                  placeholder="RESTORE"
                />
              </div>
              <div>
                <label className="label">Backup Passphrase</label>
                <input
                  type="password"
                  className="input"
                  value={passphrase}
                  onChange={e => setPassphrase(e.target.value)}
                />
              </div>
              <div className="flex gap-2">
                <button className="btn-danger" onClick={doRestore} disabled={!canRestore}>
                  {busy ? 'Restoring…' : 'Restore from This File'}
                </button>
                <button className="btn-secondary" onClick={reset} disabled={busy}>Cancel</button>
              </div>
            </div>
          )}

          {error && <p className="text-xs text-red-600 mt-2">{error}</p>}
        </div>
      )}

      {result && (
        <div className="max-w-md">
          <p className="text-sm text-green-700 font-medium mb-2">
            Restored {result.restoredTables.length} tables successfully.
          </p>
          {result.skippedTables.length > 0 && (
            <p className="text-xs text-slate-500 mb-2">
              Skipped (don't exist on this server's current schema): {result.skippedTables.join(', ')}
            </p>
          )}
          {result.restoredFiles?.length > 0 && (
            <p className="text-xs text-slate-500 mb-2">
              Restored files: {result.restoredFiles.join(', ')}
            </p>
          )}
          <RestoreFinish keys={result.keys} />
          <p className="text-xs text-slate-500 mb-3">
            If this server has another address than the one in the backup, update DNS, and issue a new certificate under
            Settings &gt; TLS if there isn't one yet. Then run the Google, roster and device syncs, and add any second
            server again under High Availability. Synced data and the old pairing aren't in a backup.
          </p>
          <button className="btn-secondary" onClick={reset}>Restore Another File</button>
        </div>
      )}
    </div>
  );
}

export default function BackupPage() {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'superadmin';

  const mayExport = can(user, 'backup_export.edit');
  const tabs = [
    can(user, 'restore_points.view') && 'Restore Points',
    (mayExport || isSuperAdmin) && 'Backup File',
    isSuperAdmin && 'Schedule',
  ].filter(Boolean);
  const [tab, setTab] = useState(tabs[0]);

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="Backup & Restore">
        Go back to how ClassGuard was before an update, or keep an encrypted copy of the configuration for new hardware.
      </PageHeader>

      {tabs.length > 1 && <Tabs tabs={tabs} value={tab} onChange={setTab} />}

      {tab === 'Restore Points' && <div className="space-y-5"><RestorePoints /></div>}
      {tab === 'Backup File' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          {mayExport && <ExportSection />}
          {isSuperAdmin ? (
            <>
              <RestoreSection />
              <ScreenshotRestore />
            </>
          ) : (
            <div className="card p-5 text-sm text-slate-500">Only a super admin can restore a backup on this server.</div>
          )}
        </div>
      )}
      {tab === 'Schedule' && <ScheduledSection />}
    </div>
  );
}
