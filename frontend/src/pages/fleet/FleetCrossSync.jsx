import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { ask } from '../../lib/ask';
import { useAuth } from '../../contexts/AuthContext';
import InstructionsLink from '../../components/InstructionsLink';
import Modal from '../../components/Modal';
import Choice from '../../components/page/Choice';
import PageHeader, { SectionHeader } from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import EmptyRow from '../../components/page/EmptyRow';
import { SOURCE_LABEL, fmtDate as fmtDay } from './parts';

function fmtDate(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
}

// Everything that could keep the nightly run from working, in one box.
const LEVELS = { error: [0, 'bad', 'Problem'], warn: [1, 'warn', 'Check'], info: [2, 'info', 'Note'] };
const levelOf = item => LEVELS[item.level] || LEVELS.info;

function Warnings({ items }) {
  if (!items.length) return null;
  return (
    <ul className="card divide-y divide-slate-100 text-sm mb-6">
      {[...items].sort((a, b) => levelOf(a)[0] - levelOf(b)[0]).map((item, i) => {
        const [, kind, word] = levelOf(item);
        return (
          <li key={`${item.code}-${i}`} className="flex flex-col sm:flex-row gap-x-4 gap-y-1 px-4 sm:px-5 py-3">
            <span className="sm:w-24 flex-shrink-0"><Status kind={kind}>{word}</Status></span>
            <span className="text-slate-700">{item.message}</span>
          </li>
        );
      })}
    </ul>
  );
}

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
        {hint && <span className="block text-xs text-slate-500">{hint}</span>}
      </span>
    </label>
  );

  return (
    <Modal title="Cross-Sync Settings" onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose} disabled={saveMutation.isPending}>Cancel</button>
        <button type="button" className="btn-primary" onClick={handleSave} disabled={saveMutation.isPending}>
          {saveMutation.isPending ? 'Saving…' : 'Save Settings'}
        </button>
      </>
    )}>
        <div className="space-y-4">
          <label className="block">
            <span className="label">Status for New Snipe-IT Assets</span>
            <select className="input" value={form.defaultStatusId ?? ''} onChange={e => set('defaultStatusId', e.target.value)}>
              <option value="">Not Set (Status ID 1)</option>
              {statuses.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <span className="block text-xs text-slate-500 mt-1">
              The model is matched from similar assets, then by name. Devices without a match are reported, not created. <InstructionsLink to="cross-system-sync" />
            </span>
          </label>
          <div className="grid sm:grid-cols-2 gap-3">
            <label className="block">
              <span className="label">Active Window (Days)</span>
              <input type="number" min="1" className="input" value={form.activeWindowDays}
                onChange={e => set('activeWindowDays', e.target.value)} />
            </label>
            <label className="block">
              <span className="label">Maximum New Assets per Run</span>
              <input type="number" min="0" className="input" value={form.maxCreatesPerRun}
                onChange={e => set('maxCreatesPerRun', e.target.value)} />
            </label>
          </div>
          <p className="text-xs text-slate-500 -mt-2">
            Creates only active devices that checked in within this window. Above the limit, none are created. 0 means no
            limit.
          </p>
          <label className="block">
            <span className="label">Snipe-IT AUP Field (Name or Database Column)</span>
            <input type="text" className="input" value={form.aupFieldName}
              onChange={e => set('aupFieldName', e.target.value)} />
          </label>
          <div className="space-y-2">
            {toggle('autoCreate', 'Create missing devices in Snipe-IT')}
            {toggle('aupWriteback', 'Fill and correct the AUP field from Google Admin',
              'Written as "Month YYYY"; compared by month and year. Includes archived assets.')}
            {toggle('googleTagOverwrite', "Snipe-IT asset tag overwrites Google's asset ID",
              'Off: only blank asset IDs are filled; differences are listed for review.')}
          </div>
          {saveMutation.isError && <p role="alert" className="text-sm text-red-600">{saveMutation.error.message}</p>}
        </div>
    </Modal>
  );
}

// A table behind a row of choices, each with its number of lines. Choices without
// lines can't be picked, except the one that is open.
function Lists({ label, lists, empty }) {
  const filled = lists.filter(l => l.count > 0);
  const [key, setKey] = useState((filled[0] || lists[0]).key);
  const open = lists.find(l => l.key === key);
  const rows = open.rows || [];
  if (!filled.length) return <p className="card p-8 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <>
      <div className="mb-4">
        <Choice label={label} options={filled.map(l => [l.key, `${l.label} (${l.count.toLocaleString()})`])} value={key} onChange={setKey} />
      </div>
      <div className="table-card table-stack max-h-[36rem] overflow-y-auto">
        <table>
          <thead className="sticky top-0 bg-white"><tr>{open.columns.map(([name]) => <th key={name}>{name}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <EmptyRow columns={open.columns.length}>Nothing here.</EmptyRow>}
            {rows.map((r, i) => (
              <tr key={`${r.serial || ''}-${i}`}>
                {open.columns.map(([name, show]) => <td key={name} data-label={name}>{(typeof show === 'function' ? show(r) : r[show]) ?? '—'}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {open.total && <p className="text-xs text-slate-500 mt-2">Showing the first rows of {open.total}.</p>}
    </>
  );
}

// Columns that several lists have.
const serial   = ['Serial', r => <span className="font-mono text-xs">{r.serial}</span>];
const assetTag = ['Asset Tag', 'assetTag'];
const model    = ['Model', 'deviceModel'];
const source   = ['Source', r => SOURCE_LABEL[r.source] || r.source];
const lastSeen = ['Last Check-In', r => fmtDay(r.lastSeen)];
const why      = reasons => ['Why', r => (reasons?.[r.reason] || r.reason) + (r.detail ? `: ${r.detail}` : '')];
const from     = name => [name, r => r.from || 'blank'];

function RunReport({ run, reasons }) {
  const rep = run.report;
  if (!rep) return <p className="text-sm text-slate-500">This run is from before reports were kept.</p>;
  const c = rep.counts || {};
  const t = rep.truncated || {};
  const problems = (rep.health || []).filter(h => h.level === 'error');
  return (
    <>
      <SectionHeader title={rep.dryRun ? 'Preview Report' : 'Run Report'}>
        {rep.dryRun ? 'Preview (dry run): nothing was changed. ' : ''}
        {run.run_trigger === 'nightly' ? 'Nightly run' : `Run by ${run.triggered_by_name || 'an admin'}`}, {fmtDate(run.run_at)}
      </SectionHeader>
      <Warnings items={problems} />
      <Lists label="Part of the report" empty={problems.length ? 'Nothing was changed.' : 'Nothing needed to change.'} lists={[
        { key: 'created', label: rep.dryRun ? 'Would Create' : 'Created', count: c.created || 0, rows: rep.created, total: t.created, columns: [
          serial, ['Asset Tag', r => r.assetTag || (rep.dryRun ? 'auto' : '—')], ['Snipe-IT Model', r => `${r.modelName} (${r.modelVia})`],
          ['MDM Model', 'mdmModel'], source, ['AUP', r => r.aupSet || '—'],
        ] },
        { key: 'review', label: 'Needs Review', count: c.needsReview || 0, rows: rep.needsReview, total: t.needsReview, columns: [serial, assetTag, model, why(reasons)] },
        { key: 'aup', label: 'AUP', count: (c.aupFilled || 0) + (c.aupCorrected || 0), rows: rep.aupChanges, total: t.aupChanges, columns: [
          assetTag, serial, from('Was'), ['Now', r => r.to + (r.archived ? ' (archived)' : '')],
        ] },
        { key: 'google', label: 'Google IDs', count: c.googleTagsWritten || 0, rows: rep.googleTagWrites, total: t.googleTagWrites, columns: [serial, from('Was'), ['Now', 'to']] },
        { key: 'mosyle', label: 'Mosyle Tags', count: c.mosyleTagsWritten || 0, rows: rep.mosyleTagWrites, columns: [serial, ['Asset Tag', 'to']] },
        { key: 'skipped', label: 'Not Created', count: c.skipped || 0, rows: rep.skipped, total: t.skipped, columns: [serial, model, lastSeen, why(reasons)] },
        { key: 'errors', label: 'Errors', count: c.errors || 0, rows: (rep.errors || []).map(e => ({ e })), columns: [['Error', 'e']] },
      ]} />
    </>
  );
}

// What the next run would do, from the data of the last one.
function Gaps({ gaps }) {
  const c = gaps.counts || {};
  const { stats, reasons } = gaps;
  return (
    <>
      <SectionHeader title="Current Gaps">
        From the last synced data{stats ? ` (${stats.serials} MDM devices, ${stats.inSnipe} in Snipe-IT, ${stats.archivedInSnipe} of them archived)` : ''}.
        The model shown for new devices is from the vote; name matching happens during a run.
      </SectionHeader>
      <Lists label="Kind of gap" empty="Every in-use MDM device is in Snipe-IT." lists={[
        { key: 'creates', label: 'Would Create', count: c.wouldCreate || 0, rows: gaps.creates, columns: [serial, ['MDM Model', 'mdmModel'], ['Snipe-IT Model', 'snipeModel'], source, lastSeen] },
        { key: 'review', label: 'Needs Review', count: c.needsReview || 0, rows: gaps.needsReview, columns: [serial, assetTag, model, why(reasons)] },
        { key: 'skipped', label: 'Not Created', count: c.skipped || 0, rows: gaps.skipped, columns: [
          serial, model, ['In', r => (r.sources || []).map(s => SOURCE_LABEL[s] || s).join(', ')], lastSeen, why(reasons),
        ] },
        { key: 'aup', label: 'AUP Pending', count: c.aupWrites || 0, rows: gaps.aupWrites, columns: [
          assetTag, serial, from('Snipe-IT Has'), ['Google Says', r => r.to + (r.archived ? ' (archived)' : '')],
        ] },
        { key: 'google', label: 'Google IDs Pending', count: c.googleTagWrites || 0, rows: gaps.googleTagWrites, columns: [serial, from('Google Has'), ['Snipe-IT Tag', 'to']] },
        { key: 'mosyle', label: 'Mosyle Tags Pending', count: c.mosyleTagWrites || 0, rows: gaps.mosyleTagWrites, columns: [serial, ['Snipe-IT Tag', 'to']] },
      ]} />
    </>
  );
}

function History({ runs, loading, onOpen }) {
  return (
    <div className="table-card table-stack">
      <table>
        <thead><tr><th>When</th><th>Type</th><th>Created</th><th>AUP</th><th>Google</th><th>Mosyle</th><th>Review</th><th>Problems</th></tr></thead>
        <tbody>
          {runs.length === 0 && <EmptyRow columns={8} loading={loading}>No sync runs yet.</EmptyRow>}
          {runs.map(h => {
            const bad = (h.errors?.length || 0) + (h.health_errors || 0);
            return (
              <tr key={h.id}>
                <td className="whitespace-nowrap"><button type="button" className="font-medium text-primary-700 hover:underline" onClick={() => onOpen(h.id)}>{fmtDate(h.run_at)}</button></td>
                <td>{h.dry_run ? 'Preview' : h.run_trigger === 'nightly' ? 'Nightly' : `Manual${h.triggered_by_name ? ` (${h.triggered_by_name})` : ''}`}</td>
                <td data-label="Created">{h.created_in_snipeit}</td>
                <td data-label="AUP">{(h.aup_filled || 0) + (h.aup_corrected || 0)}</td>
                <td data-label="Google">{h.wrote_back_to_google}</td>
                <td data-label="Mosyle">{h.wrote_back_to_mosyle}</td>
                <td data-label="Review">{h.needs_review || 0}</td>
                <td data-label="Problems">{bad > 0 ? <Status kind="bad">{bad}</Status> : <Status kind="good">None</Status>}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export default function FleetCrossSync() {
  const [showSettings,  setShowSettings]  = useState(false);
  const [syncing,       setSyncing]       = useState(null); // null | 'run' | 'preview'
  const [syncStartedAt, setSyncStartedAt] = useState(null);
  const [startError,    setStartError]    = useState(null);
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [tab,           setTab]           = useState('gaps');
  const { can } = useAuth();
  const mayEdit = can('device_fleet.edit');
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
      setTab('report');
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-gaps'] });
      qc.invalidateQueries({ queryKey: ['fleet-cross-sync-health'] });
      qc.invalidateQueries({ queryKey: ['fleet-summary'] });
    }
  }, [history, syncing, syncStartedAt, qc]);

  const start = async (dryRun) => {
    if (!dryRun && !await ask({
      title: 'Run the sync now?', action: 'Run Now', danger: false,
      text: 'It refreshes Google, Mosyle and Snipe-IT, then creates missing devices and writes asset tags and AUP dates. Use Preview first to see what would change.',
    })) return;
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

  const facts = settings && [
    ['New Asset Status', settings.defaultStatusName || (settings.defaultStatusId ? `#${settings.defaultStatusId}` : 'Not Set')],
    ['Active Window', `${settings.activeWindowDays} Days`],
    ['Limit per Run', settings.maxCreatesPerRun || 'None'],
    ['AUP Field', settings.aupWriteback ? settings.aupFieldName : 'Off'],
    ['Create Automatically', settings.autoCreate ? 'On' : 'Off'],
    ['Google Asset ID', settings.googleTagOverwrite ? 'Snipe-IT Wins' : 'Fill Blanks Only'],
  ];

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Cross-System Sync" actions={mayEdit && (
        <>
          <button type="button" className="btn-secondary" disabled={!settings} onClick={() => setShowSettings(true)}>Settings</button>
          <button type="button" className="btn-secondary" onClick={() => start(true)} disabled={!!syncing}>{syncing === 'preview' ? 'Previewing…' : 'Preview'}</button>
          <button type="button" className="btn-primary" onClick={() => start(false)} disabled={!!syncing}>{syncing === 'run' ? 'Running…' : 'Run Now'}</button>
        </>
      )}>
        Keeps Snipe-IT complete from Google Admin (Chromebooks) and Mosyle (Apple). Runs nightly at 2:30 AM.
      </PageHeader>

      {syncing && (
        <p role="status" className="text-sm text-slate-600 mb-4">
          Refreshing Google, Mosyle and Snipe-IT, then {syncing === 'preview' ? 'previewing' : 'syncing'}… this can take several minutes
          (Snipe-IT is limited to 120 requests a minute).
        </p>
      )}
      {startError && <p role="alert" className="text-sm text-red-600 mb-4">{startError}</p>}

      <Warnings items={health} />

      {facts && (
        <dl className="card px-4 sm:px-5 py-4 mb-6 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-6 gap-y-3 text-sm">
          {facts.map(([name, value]) => <div key={name}><dt className="text-xs text-slate-500">{name}</dt><dd className="font-medium text-slate-900">{value}</dd></div>)}
        </dl>
      )}

      <Tabs tabs={[['gaps', 'Current Gaps'], ['report', run?.dry_run ? 'Preview Report' : 'Run Report'], ['history', 'History']]} value={tab} onChange={setTab} />
      {tab === 'gaps' && (gapsLoading ? <p className="text-sm text-slate-500">Loading…</p> : gaps && <Gaps gaps={gaps} />)}
      {tab === 'report' && (!runId ? <p className="text-sm text-slate-500">No runs yet.</p>
        : run ? <RunReport key={run.id} run={run} reasons={gaps?.reasons} /> : <p className="text-sm text-slate-500">Loading…</p>)}
      {tab === 'history' && <History runs={history} loading={histLoading} onOpen={id => { setSelectedRunId(id); setTab('report'); }} />}

      {showSettings && <SettingsModal current={settings} onClose={() => setShowSettings(false)} />}
    </div>
  );
}
