import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Icon as MdiIcon } from '@mdi/react';
import {
  mdiSync,
  mdiPencil,
  mdiEyeOutline,
  mdiCheckCircleOutline,
  mdiAlertCircleOutline,
  mdiAlertOutline,
  mdiInformationOutline,
} from '@mdi/js';
import api from '../../lib/api';

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString();
}

const SOURCE_LABEL = { google_admin: 'Google', mosyle: 'Mosyle', snipeit: 'Snipe-IT' };

// ---------------------------------------------------------------------------
// Health banner — the reasons the nightly job could be doing nothing
// ---------------------------------------------------------------------------
function HealthBanner({ items }) {
  if (!items?.length) return null;
  const style = {
    error: { box: 'bg-red-50 border-red-200 text-red-800', icon: mdiAlertCircleOutline },
    warn:  { box: 'bg-amber-50 border-amber-200 text-amber-800', icon: mdiAlertOutline },
    info:  { box: 'bg-slate-50 border-slate-200 text-slate-600', icon: mdiInformationOutline },
  };
  const order = { error: 0, warn: 1, info: 2 };
  return (
    <div className="space-y-2 mb-6">
      {[...items].sort((a, b) => order[a.level] - order[b.level]).map((h, i) => {
        const s = style[h.level] || style.info;
        return (
          <div key={`${h.code}-${i}`} className={`flex items-start gap-2 p-3 border rounded-lg text-sm ${s.box}`}>
            <MdiIcon path={s.icon} size="1em" className="mt-0.5 flex-shrink-0" />
            <span>{h.message}</span>
          </div>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings modal
// ---------------------------------------------------------------------------
function SettingsModal({ current, onClose }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    defaultStatusId:    current?.defaultStatusId ?? '',
    activeWindowDays:   current?.activeWindowDays ?? 60,
    aupFieldName:       current?.aupFieldName ?? 'Google AUP End Date',
    maxCreatesPerRun:   current?.maxCreatesPerRun ?? 25,
    autoCreate:         current?.autoCreate ?? true,
    aupWriteback:       current?.aupWriteback ?? true,
    googleTagOverwrite: current?.googleTagOverwrite ?? true,
  });
  const set = (k, v) => setForm(f => ({ ...f, [k]: v }));

  const { data: statuses = [] } = useQuery({
    queryKey: ['fleet-snipeit-statuses'],
    queryFn:  () => api.get('/fleet/cross-sync/snipeit-statuses'),
    staleTime: 60_000,
  });

  const saveMutation = useMutation({
    mutationFn: (body) => api.post('/fleet/cross-sync/settings', body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-settings'] });
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-gaps'] });
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-health'] });
      onClose();
    },
  });

  const handleSave = () => {
    saveMutation.mutate({
      ...form,
      defaultStatusId:  form.defaultStatusId === '' ? null : Number(form.defaultStatusId),
      activeWindowDays: Number(form.activeWindowDays),
      maxCreatesPerRun: Number(form.maxCreatesPerRun),
    });
  };

  const toggle = (k, label, hint) => (
    <label className="flex items-start gap-2 text-sm text-slate-700 cursor-pointer">
      <input type="checkbox" className="mt-1" checked={!!form[k]} onChange={e => set(k, e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-xs text-slate-400">{hint}</span>}
      </span>
    </label>
  );

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-200">
          <h2 className="font-bold text-slate-900">Cross-Sync Settings</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-700 text-xl">×</button>
        </div>
        <div className="px-6 py-4 space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Status for new Snipe-IT assets</label>
            <select className="input w-full" value={form.defaultStatusId ?? ''} onChange={e => set('defaultStatusId', e.target.value)}>
              <option value="">Not set (status id 1)</option>
              {statuses.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <p className="text-xs text-slate-400 mt-1">
              The model is matched from existing assets with the same MDM model (majority), then by exact model name.
              Devices whose model can't be matched are reported, not created.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Active window (days)</label>
              <input type="number" min="1" className="input w-full" value={form.activeWindowDays}
                onChange={e => set('activeWindowDays', e.target.value)} />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Maximum new assets per run</label>
              <input type="number" min="0" className="input w-full" value={form.maxCreatesPerRun}
                onChange={e => set('maxCreatesPerRun', e.target.value)} />
            </div>
          </div>
          <p className="text-xs text-slate-400 -mt-2">
            Only devices ACTIVE in Google (or enrolled in Mosyle) that checked in within the window are created.
            If more qualify than the cap, none are created and the run is flagged (0 = no cap).
          </p>
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Snipe-IT AUP field (name or database column)</label>
            <input type="text" className="input w-full" value={form.aupFieldName}
              onChange={e => set('aupFieldName', e.target.value)} />
          </div>
          <div className="space-y-2">
            {toggle('autoCreate', 'Create missing devices in Snipe-IT')}
            {toggle('aupWriteback', 'Fill and correct the AUP field from Google Admin',
              'Written as "Month YYYY"; compared by month and year. Includes archived assets.')}
            {toggle('googleTagOverwrite', "Snipe-IT asset tag overwrites Google's asset ID",
              'Off: only blank asset IDs are filled; differences are listed for review.')}
          </div>
          {saveMutation.isError && <p className="text-sm text-red-600">{saveMutation.error.message}</p>}
        </div>
        <div className="px-6 py-4 border-t border-slate-100 flex gap-3">
          <button className="btn btn-secondary flex-1" onClick={onClose} disabled={saveMutation.isPending}>Cancel</button>
          <button className="btn btn-primary flex-1" onClick={handleSave} disabled={saveMutation.isPending}>
            {saveMutation.isPending ? 'Saving…' : 'Save Settings'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Generic tabbed tables
// ---------------------------------------------------------------------------
function Tabs({ tabs, active, onChange }) {
  return (
    <div className="flex flex-wrap gap-1 border-b border-slate-200 mb-3">
      {tabs.map(t => (
        <button
          key={t.key}
          onClick={() => onChange(t.key)}
          className={`px-3 py-1.5 text-xs font-medium rounded-t ${active === t.key
            ? 'bg-primary-50 text-primary-700 border-b-2 border-primary-600'
            : 'text-slate-500 hover:text-slate-800'}`}
        >
          {t.label} <span className="text-slate-400">({t.count})</span>
        </button>
      ))}
    </div>
  );
}

function Table({ columns, rows, empty = 'Nothing here.', note }) {
  if (!rows?.length) return <p className="text-sm text-slate-400 text-center py-6">{empty}</p>;
  return (
    <div className="overflow-x-auto max-h-[28rem] overflow-y-auto">
      <table className="w-full text-sm">
        <thead className="sticky top-0">
          <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wide">
            {columns.map(c => <th key={c.label} className="px-3 py-2 text-left">{c.label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.map((r, i) => (
            <tr key={`${r.serial || ''}-${i}`} className="hover:bg-slate-50">
              {columns.map(c => (
                <td key={c.label} className={`px-3 py-2 ${c.mono ? 'font-mono text-xs text-slate-600' : 'text-slate-700'}`}>
                  {c.render ? c.render(r) : (r[c.key] ?? '—')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {note && <p className="text-xs text-slate-400 mt-2">{note}</p>}
    </div>
  );
}

const reasonText = (reasons, r) => (reasons?.[r.reason] || r.reason) + (r.detail ? ` — ${r.detail}` : '');
const truncNote = (truncated, key) => truncated?.[key] ? `Showing the first rows of ${truncated[key]}.` : null;

// ---------------------------------------------------------------------------
// One run's report
// ---------------------------------------------------------------------------
function RunReport({ run, reasons }) {
  const [tab, setTab] = useState('created');
  const rep = run?.report;
  if (!run) return null;
  if (!rep) {
    return <p className="text-sm text-slate-400">This run is from before reports were kept.</p>;
  }
  const c = rep.counts || {};
  const verb = rep.dryRun ? 'Would ' : '';
  const tiles = [
    { label: `${verb}create`, value: c.created, color: 'text-green-700' },
    { label: 'AUP filled', value: c.aupFilled, color: 'text-blue-700' },
    { label: 'AUP corrected', value: c.aupCorrected, color: 'text-blue-700' },
    { label: 'Google IDs', value: c.googleTagsWritten, color: 'text-indigo-700' },
    { label: 'Mosyle tags', value: c.mosyleTagsWritten, color: 'text-purple-700' },
    { label: 'Needs review', value: c.needsReview, color: 'text-amber-700' },
    { label: 'Errors', value: c.errors, color: c.errors ? 'text-red-700' : 'text-slate-400' },
  ];
  const problems = (rep.health || []).filter(h => h.level === 'error');

  const tabs = [
    { key: 'created', label: rep.dryRun ? 'Would create' : 'Created', count: c.created || 0 },
    { key: 'review', label: 'Needs review', count: c.needsReview || 0 },
    { key: 'aup', label: 'AUP', count: (c.aupFilled || 0) + (c.aupCorrected || 0) },
    { key: 'google', label: 'Google IDs', count: c.googleTagsWritten || 0 },
    { key: 'mosyle', label: 'Mosyle tags', count: c.mosyleTagsWritten || 0 },
    { key: 'skipped', label: 'Not created', count: c.skipped || 0 },
    { key: 'errors', label: 'Errors', count: c.errors || 0 },
  ];

  return (
    <div>
      <p className="text-xs text-slate-500 mb-3">
        {rep.dryRun ? 'Preview (dry run): nothing was changed. ' : ''}
        {run.run_trigger === 'nightly' ? 'Nightly run' : `Run by ${run.triggered_by_name || 'an admin'}`}, {fmtDate(run.run_at)}
      </p>
      <div className="grid grid-cols-3 sm:grid-cols-7 gap-2 mb-4">
        {tiles.map(t => (
          <div key={t.label} className="text-center p-2 bg-slate-50 rounded-lg">
            <div className={`text-xl font-bold ${t.color}`}>{t.value ?? 0}</div>
            <div className="text-[11px] text-slate-500">{t.label}</div>
          </div>
        ))}
      </div>
      {problems.length > 0 && (
        <div className="mb-4 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-800 space-y-1">
          {problems.map((h, i) => <p key={i}>{h.message}</p>)}
        </div>
      )}
      <Tabs tabs={tabs} active={tab} onChange={setTab} />
      {tab === 'created' && (
        <Table rows={rep.created} note={truncNote(rep.truncated, 'created')} columns={[
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Asset tag', render: r => r.assetTag || (rep.dryRun ? 'auto' : '—') },
          { label: 'Snipe-IT model', render: r => `${r.modelName} (${r.modelVia})` },
          { label: 'MDM model', key: 'mdmModel' },
          { label: 'Source', render: r => SOURCE_LABEL[r.source] || r.source },
          { label: 'AUP', render: r => r.aupSet || '—' },
        ]} />
      )}
      {tab === 'review' && (
        <Table rows={rep.needsReview} note={truncNote(rep.truncated, 'needsReview')} columns={[
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Asset tag', key: 'assetTag' },
          { label: 'Model', key: 'deviceModel' },
          { label: 'Why', render: r => reasonText(reasons, r) },
        ]} />
      )}
      {tab === 'aup' && (
        <Table rows={rep.aupChanges} note={truncNote(rep.truncated, 'aupChanges')} columns={[
          { label: 'Asset tag', key: 'assetTag' },
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Was', render: r => r.from || 'blank' },
          { label: 'Now', key: 'to' },
          { label: '', render: r => r.archived ? 'archived' : '' },
        ]} />
      )}
      {tab === 'google' && (
        <Table rows={rep.googleTagWrites} note={truncNote(rep.truncated, 'googleTagWrites')} columns={[
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Was', render: r => r.from || 'blank' },
          { label: 'Now', key: 'to' },
        ]} />
      )}
      {tab === 'mosyle' && (
        <Table rows={rep.mosyleTagWrites} columns={[
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Asset tag', key: 'to' },
        ]} />
      )}
      {tab === 'skipped' && (
        <Table rows={rep.skipped} note={truncNote(rep.truncated, 'skipped')} columns={[
          { label: 'Serial', key: 'serial', mono: true },
          { label: 'Model', key: 'deviceModel' },
          { label: 'Last check-in', render: r => r.lastSeen ? new Date(r.lastSeen).toLocaleDateString() : '—' },
          { label: 'Why', render: r => reasonText(reasons, r) },
        ]} />
      )}
      {tab === 'errors' && (
        <Table rows={(rep.errors || []).map(e => ({ e }))} columns={[{ label: 'Error', key: 'e' }]} />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main page
// ---------------------------------------------------------------------------
export default function FleetCrossSync() {
  const [showSettings,  setShowSettings]  = useState(false);
  const [syncing,       setSyncing]       = useState(null); // null | 'run' | 'preview'
  const [syncStartedAt, setSyncStartedAt] = useState(null);
  const [startError,    setStartError]    = useState(null);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [gapTab,        setGapTab]        = useState('creates');
  const qc = useQueryClient();

  const { data: settings } = useQuery({
    queryKey: ['fleet-cross-sync-settings'],
    queryFn:  () => api.get('/fleet/cross-sync/settings'),
    staleTime: 60_000,
  });

  const { data: health = [] } = useQuery({
    queryKey: ['fleet-cross-sync-health'],
    queryFn:  () => api.get('/fleet/cross-sync/health'),
    staleTime: 60_000,
  });

  const { data: gaps, isLoading: gapsLoading } = useQuery({
    queryKey: ['fleet-cross-sync-gaps'],
    queryFn:  () => api.get('/fleet/cross-sync/gaps'),
    staleTime: 30_000,
  });

  const { data: history = [], isLoading: histLoading } = useQuery({
    queryKey: ['fleet-cross-sync-history'],
    queryFn:  () => api.get('/fleet/cross-sync/history'),
    staleTime: 30_000,
    refetchInterval: syncing ? 5000 : false,
  });

  const runId = selectedRunId ?? history[0]?.id ?? null;
  const { data: run } = useQuery({
    queryKey: ['fleet-cross-sync-run', runId],
    queryFn:  () => api.get(`/fleet/cross-sync/runs/${runId}`),
    enabled:  !!runId,
    staleTime: Infinity,
  });

  // A background run is done when a newer history row shows up.
  useEffect(() => {
    if (!syncing || !syncStartedAt || !history.length) return;
    const latest = history[0];
    if (latest && new Date(latest.run_at) > syncStartedAt) {
      setSyncing(null);
      setSyncStartedAt(null);
      setSelectedRunId(latest.id);
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-gaps'] });
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-health'] });
      qc.invalidateQueries({ queryKey: ['fleet-summary'] });
    }
  }, [history, syncing, syncStartedAt, qc]);

  const start = async (dryRun) => {
    if (!dryRun && !window.confirm(
      'Refresh Google, Mosyle and Snipe-IT, then create missing devices and write asset tags and AUP dates? ' +
      'Use Preview first to see what would change.'
    )) return;
    setStartError(null);
    setSyncing(dryRun ? 'preview' : 'run');
    setSyncStartedAt(new Date(Date.now() - 2000));
    try {
      await api.post('/fleet/cross-sync/run', { dryRun });
    } catch (err) {
      setSyncing(null);
      setSyncStartedAt(null);
      setStartError(err.message || 'Could not start the sync.');
    }
  };

  const gc = gaps?.counts || {};
  const reasons = gaps?.reasons;
  const gapTabs = [
    { key: 'creates', label: 'Would create', count: gc.wouldCreate || 0 },
    { key: 'review', label: 'Needs review', count: gc.needsReview || 0 },
    { key: 'skipped', label: 'Not created', count: gc.skipped || 0 },
    { key: 'aup', label: 'AUP pending', count: gc.aupWrites || 0 },
    { key: 'google', label: 'Google IDs pending', count: gc.googleTagWrites || 0 },
    { key: 'mosyle', label: 'Mosyle tags pending', count: gc.mosyleTagWrites || 0 },
  ];

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <MdiIcon path={mdiSync} size="1.2em" className="text-primary-600" />
          Cross-System Sync
        </h1>
        <p className="text-slate-500 text-sm mt-0.5">
          Keeps Snipe-IT complete from Google Admin (Chromebooks) and Mosyle (Apple). Runs nightly at 2:30am.
        </p>
      </div>

      <HealthBanner items={health} />

      {/* Settings + actions */}
      <div className="card p-4 mb-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex flex-wrap gap-6 text-sm text-slate-600">
            {settings ? (
              <>
                <div><span className="text-xs text-slate-400 block">New asset status</span><span className="font-medium">{settings.defaultStatusName || (settings.defaultStatusId ? `#${settings.defaultStatusId}` : 'not set')}</span></div>
                <div><span className="text-xs text-slate-400 block">Active window</span><span className="font-medium">{settings.activeWindowDays} days</span></div>
                <div><span className="text-xs text-slate-400 block">Cap per run</span><span className="font-medium">{settings.maxCreatesPerRun || 'none'}</span></div>
                <div><span className="text-xs text-slate-400 block">AUP field</span><span className="font-medium">{settings.aupWriteback ? settings.aupFieldName : 'off'}</span></div>
                <div><span className="text-xs text-slate-400 block">Auto-create</span><span className="font-medium">{settings.autoCreate ? 'on' : 'off'}</span></div>
                <div><span className="text-xs text-slate-400 block">Google asset ID</span><span className="font-medium">{settings.googleTagOverwrite ? 'Snipe-IT wins' : 'fill blanks only'}</span></div>
              </>
            ) : <div className="animate-pulse h-8 bg-slate-100 rounded w-64" />}
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button className="btn btn-secondary btn-sm flex items-center gap-1.5" onClick={() => setShowSettings(true)}>
              <MdiIcon path={mdiPencil} size="0.9em" /> Settings
            </button>
            <button className="btn btn-secondary btn-sm flex items-center gap-1.5" onClick={() => start(true)} disabled={!!syncing}>
              {syncing === 'preview'
                ? <div className="w-4 h-4 border-2 border-slate-400 border-t-transparent rounded-full animate-spin" />
                : <MdiIcon path={mdiEyeOutline} size="0.9em" />}
              Preview
            </button>
            <button className="btn btn-primary btn-sm flex items-center gap-1.5" onClick={() => start(false)} disabled={!!syncing}>
              {syncing === 'run'
                ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                : <MdiIcon path={mdiSync} size="0.9em" />}
              Run now
            </button>
          </div>
        </div>
        {syncing && (
          <p className="text-xs text-slate-500 mt-3">
            Refreshing Google, Mosyle and Snipe-IT, then {syncing === 'preview' ? 'previewing' : 'syncing'}… this can take several minutes
            (Snipe-IT is limited to 120 requests a minute).
          </p>
        )}
        {startError && (
          <div className="mt-3 p-3 bg-red-50 border border-red-200 rounded-lg flex items-center gap-2 text-red-700 text-sm">
            <MdiIcon path={mdiAlertCircleOutline} size="1em" /> {startError}
          </div>
        )}
      </div>

      {/* Selected run report */}
      <div className="card p-4 mb-6">
        <h2 className="text-sm font-semibold text-slate-700 mb-3">
          {run?.dry_run ? 'Preview' : 'Run'} report
        </h2>
        {!runId ? <p className="text-sm text-slate-400">No runs yet.</p>
          : !run ? <div className="animate-pulse h-24 bg-slate-100 rounded" />
          : <RunReport key={run.id} run={run} reasons={reasons} />}
      </div>

      {/* Current state from last synced data */}
      <div className="card p-4 mb-6">
        <h2 className="text-sm font-semibold text-slate-700">Current gaps</h2>
        <p className="text-xs text-slate-400 mt-0.5 mb-3">
          From the last synced data{gaps?.stats ? ` (${gaps.stats.serials} MDM devices, ${gaps.stats.inSnipe} in Snipe-IT, ${gaps.stats.archivedInSnipe} of them archived)` : ''}.
          The model shown for new devices is from the vote; name matching happens during a run.
        </p>
        {gapsLoading ? (
          <div className="space-y-2">{[...Array(4)].map((_, i) => <div key={i} className="animate-pulse h-8 bg-slate-100 rounded" />)}</div>
        ) : (
          <>
            <Tabs tabs={gapTabs} active={gapTab} onChange={setGapTab} />
            {gapTab === 'creates' && (
              <Table rows={gaps?.creates} empty="Every in-use MDM device is in Snipe-IT." columns={[
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'MDM model', key: 'mdmModel' },
                { label: 'Snipe-IT model', key: 'snipeModel' },
                { label: 'Source', render: r => SOURCE_LABEL[r.source] || r.source },
                { label: 'Last check-in', render: r => r.lastSeen ? new Date(r.lastSeen).toLocaleDateString() : '—' },
              ]} />
            )}
            {gapTab === 'review' && (
              <Table rows={gaps?.needsReview} columns={[
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'Asset tag', key: 'assetTag' },
                { label: 'Model', key: 'deviceModel' },
                { label: 'Why', render: r => reasonText(reasons, r) },
              ]} />
            )}
            {gapTab === 'skipped' && (
              <Table rows={gaps?.skipped} columns={[
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'Model', key: 'deviceModel' },
                { label: 'In', render: r => (r.sources || []).map(s => SOURCE_LABEL[s] || s).join(', ') },
                { label: 'Last check-in', render: r => r.lastSeen ? new Date(r.lastSeen).toLocaleDateString() : '—' },
                { label: 'Why', render: r => reasonText(reasons, r) },
              ]} />
            )}
            {gapTab === 'aup' && (
              <Table rows={gaps?.aupWrites} columns={[
                { label: 'Asset tag', key: 'assetTag' },
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'Snipe-IT has', render: r => r.from || 'blank' },
                { label: 'Google says', key: 'to' },
                { label: '', render: r => r.archived ? 'archived' : '' },
              ]} />
            )}
            {gapTab === 'google' && (
              <Table rows={gaps?.googleTagWrites} columns={[
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'Google has', render: r => r.from || 'blank' },
                { label: 'Snipe-IT tag', key: 'to' },
              ]} />
            )}
            {gapTab === 'mosyle' && (
              <Table rows={gaps?.mosyleTagWrites} columns={[
                { label: 'Serial', key: 'serial', mono: true },
                { label: 'Snipe-IT tag', key: 'to' },
              ]} />
            )}
          </>
        )}
      </div>

      {/* History */}
      <div className="card p-4">
        <h2 className="text-sm font-semibold text-slate-700 mb-4">History</h2>
        {histLoading ? (
          <div className="space-y-2">{[...Array(4)].map((_, i) => <div key={i} className="animate-pulse h-8 bg-slate-100 rounded" />)}</div>
        ) : history.length === 0 ? (
          <p className="text-sm text-slate-400 text-center py-4">No sync runs yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wide">
                  <th className="px-3 py-2 text-left">When</th>
                  <th className="px-3 py-2 text-left">Type</th>
                  <th className="px-3 py-2 text-left">Created</th>
                  <th className="px-3 py-2 text-left">AUP</th>
                  <th className="px-3 py-2 text-left">Google</th>
                  <th className="px-3 py-2 text-left">Mosyle</th>
                  <th className="px-3 py-2 text-left">Review</th>
                  <th className="px-3 py-2 text-left">Problems</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {history.map(h => {
                  const bad = (h.errors?.length || 0) + (h.health_errors || 0);
                  return (
                    <tr key={h.id} onClick={() => setSelectedRunId(h.id)}
                      className={`cursor-pointer hover:bg-slate-50 ${h.id === runId ? 'bg-primary-50' : ''}`}>
                      <td className="px-3 py-2 text-xs text-slate-600">{fmtDate(h.run_at)}</td>
                      <td className="px-3 py-2 text-xs text-slate-600">
                        {h.dry_run ? 'Preview' : h.run_trigger === 'nightly' ? 'Nightly' : `Manual${h.triggered_by_name ? ` (${h.triggered_by_name})` : ''}`}
                      </td>
                      <td className="px-3 py-2 text-slate-700 font-medium">{h.created_in_snipeit}</td>
                      <td className="px-3 py-2 text-slate-700">{(h.aup_filled || 0) + (h.aup_corrected || 0)}</td>
                      <td className="px-3 py-2 text-slate-700">{h.wrote_back_to_google}</td>
                      <td className="px-3 py-2 text-slate-700">{h.wrote_back_to_mosyle}</td>
                      <td className="px-3 py-2 text-slate-700">{h.needs_review || 0}</td>
                      <td className="px-3 py-2">
                        {bad > 0
                          ? <span className="text-xs text-red-600 font-medium">{bad}</span>
                          : <span className="text-xs text-green-600 flex items-center gap-1"><MdiIcon path={mdiCheckCircleOutline} size="0.9em" />None</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showSettings && <SettingsModal current={settings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
