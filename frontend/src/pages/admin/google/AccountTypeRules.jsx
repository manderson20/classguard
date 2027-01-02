import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiClose, mdiPlus } from '@mdi/js';
import api from '../../../lib/api';
import AccountTypeOptions from '../../../components/admin/AccountTypeOptions';
import { ACCOUNT_TYPES, fromValue, toValue, useAccountTypes } from '../../../lib/accountTypes';
import PageTitle from './PageTitle';

const OU_ROLES = ACCOUNT_TYPES.filter(t => t.value !== 'superadmin');

// On a phone: the unit, and under it the other two side by side.
const COLUMNS = 'grid max-sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] max-sm:items-end sm:grid-cols-[minmax(8rem,1fr)_minmax(7rem,13rem)_minmax(5rem,10rem)_1.5rem] gap-3 items-center';
const ADD = 'tap text-sm font-medium text-primary-700 hover:underline inline-flex items-center gap-1 whitespace-nowrap';

// Which account type people from Google get, by organizational unit. Every sync
// applies it, the longest matching unit wins, and a type set by hand on the Users
// page is never overwritten.
export default function AccountTypeRules() {
  const accountTypes = useAccountTypes();
  const typeIdOf = (rule) => accountTypes.find(t => t.id === rule.typeId)?.id || null; // null once deleted
  const qc = useQueryClient();
  const [rules, setRules]   = useState([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState(null);
  const [saved, setSaved]   = useState(false);
  const [backfillResult, setBackfillResult] = useState(null);
  const [backfilling, setBackfilling] = useState(false);
  const [unsaved, setUnsaved] = useState(false);

  const { data: appSettings } = useQuery({
    queryKey: ['app-settings'],
    queryFn:  () => api.get('/settings').catch(() => ({})),
  });
  const { data: ouList = [] } = useQuery({
    queryKey: ['ou-list'],
    queryFn:  () => api.get('/policies/ou-list'),
  });
  const { data: ouPreview = [] } = useQuery({
    queryKey: ['ou-role-preview'],
    queryFn:  () => api.get('/integrations/google/ou-role-preview'),
  });

  useEffect(() => {
    if (!appSettings) return;
    if (appSettings.google_ou_role_rules) {
      try { setRules(JSON.parse(appSettings.google_ou_role_rules)); }
      catch { setRules([]); }
    } else {
      setRules([{ ouPrefix: '/Students', role: 'student' }, { ouPrefix: '/Employees', role: 'teacher' }]);
    }
  }, [appSettings]);

  const change = (fn) => { setRules(fn); setUnsaved(true); };
  const updateRule = (i, field, value) =>
    change(rs => rs.map((r, idx) => idx === i ? { ...r, [field]: value } : r));
  const updateType = (i, value) =>
    change(rs => rs.map((r, idx) => {
      if (idx !== i) return r;
      const next = { ...r, ...fromValue(value, accountTypes) };
      // A staff rule is saved as never locked. That mustn't carry over when the
      // OU becomes a student one.
      if (r.role !== 'student' && next.role === 'student') next.canLock = true;
      return next;
    }));
  const removeRule = (i) => change(rs => rs.filter((_, idx) => idx !== i));
  const addRule = (prefill = {}) => change(rs => [...rs, { ouPrefix: '', role: 'teacher', ...prefill }]);

  const coveredPrefixes = rules.map(r => r.ouPrefix?.trim()).filter(Boolean);
  const uncovered = ouPreview.filter(p => !coveredPrefixes.some(prefix => p.ou === prefix || p.ou.startsWith(prefix.replace(/\/$/, '') + '/')));

  const save = async () => {
    setSaving(true);
    setSaveError(null);
    try {
      const clean = rules.filter(r => r.ouPrefix?.trim()).map(r => ({
        ouPrefix: r.ouPrefix.trim(), role: r.role, typeId: r.typeId || null,
        canLock: r.role === 'student' && r.canLock !== false,
      }));
      await api.put('/settings', { google_ou_role_rules: JSON.stringify(clean) });
      qc.invalidateQueries({ queryKey: ['app-settings'] });
      setUnsaved(false);
      setSaved(true);
      setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setSaveError(e.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const backfill = async () => {
    setBackfilling(true);
    setBackfillResult(null);
    try {
      const result = await api.post('/integrations/google/backfill-roles');
      setBackfillResult(result);
      qc.invalidateQueries({ queryKey: ['users-list'] });
    } catch (e) {
      setBackfillResult({ error: e.message || 'The rules could not be applied.' });
    } finally {
      setBackfilling(false);
    }
  };

  return (
    <div>
      <PageTitle title="Account Type Rules" guide>People from Google get the account type of their organizational unit.</PageTitle>
      <div className="card p-5">
        <div className={`${COLUMNS} text-xs font-semibold text-slate-500 mb-2 max-sm:hidden`}>
          <span>Organizational Unit</span><span>Account Type</span><span>Lock Screens</span>
        </div>
        {rules.map((r, i) => (
          <div key={i} className={`${COLUMNS} mb-2 max-sm:mb-5`}>
            <input className="input max-sm:col-span-3" list="ou-role-datalist" placeholder="/Employees" aria-label="Organizational unit"
              value={r.ouPrefix} onChange={e => updateRule(i, 'ouPrefix', e.target.value)}/>
            <div>
            <span className="sm:hidden block text-xs font-semibold text-slate-500 mb-1">Account Type</span>
            <select className="input" aria-label="Account type" value={toValue(r.role, typeIdOf(r))} onChange={e => updateType(i, e.target.value)}>
              <AccountTypeOptions builtin={OU_ROLES} types={accountTypes} />
            </select>
            </div>
            <div>
            <span className="sm:hidden block text-xs font-semibold text-slate-500 mb-1">Lock Screens</span>
            <select className="input disabled:bg-slate-100 disabled:text-slate-500" aria-label="Lock screens" disabled={r.role !== 'student'}
              value={r.role === 'student' && r.canLock !== false ? 'yes' : 'no'}
              onChange={e => updateRule(i, 'canLock', e.target.value === 'yes')}>
              <option value="yes">Yes</option>
              <option value="no">Never</option>
            </select>
            </div>
            <button onClick={() => removeRule(i)} aria-label="Remove rule" title="Remove Rule" className="tap justify-center pointer-coarse:min-w-11 text-slate-400 hover:text-red-600">
              <Icon path={mdiClose} size={0.75}/>
            </button>
          </div>
        ))}
        <datalist id="ou-role-datalist">
          {ouList.map(p => <option key={p} value={p}/>)}
        </datalist>
        <button onClick={() => addRule()} className={ADD}><Icon path={mdiPlus} size={0.7}/>Add Rule</button>

        <div className="flex flex-wrap items-center gap-3 mt-4 pt-4 border-t border-slate-100">
          <button onClick={save} disabled={saving} className="btn-primary text-sm">{saving ? 'Saving…' : 'Save Rules'}</button>
          <button onClick={backfill} disabled={backfilling || unsaved} title={unsaved ? 'Save the rules first' : undefined} className="btn-secondary text-sm disabled:opacity-50">
            {backfilling ? 'Applying…' : 'Apply to Existing Users'}
          </button>
          {saved && <span className="text-green-700 text-sm font-medium">Saved</span>}
          {saveError && <span className="text-red-600 text-sm">{saveError}</span>}
          {backfillResult && (backfillResult.error
            ? <span className="text-red-600 text-sm">{backfillResult.error}</span>
            : <span className="text-slate-600 text-sm">Checked {backfillResult.checked} users, updated {backfillResult.changed}.</span>)}
        </div>
      </div>

      {uncovered.length > 0 && (
        <div className="card p-5 mt-4">
          <h3 className="font-semibold text-slate-900">Organizational Units Without a Rule</h3>
          <p className="text-sm text-slate-500 mt-0.5 mb-3">People here become students.</p>
          <div className="max-h-72 overflow-y-auto">
            {uncovered.map((p, i) => (
              <div key={i} className="flex items-center gap-4 border-t border-slate-100 py-2.5 text-sm">
                <span className="flex-1 min-w-0 break-words text-slate-800">{p.ou}</span>
                <span className="text-slate-500 whitespace-nowrap">{p.count} user{p.count === 1 ? '' : 's'}</span>
                <button onClick={() => addRule({ ouPrefix: p.ou })} className={ADD}><Icon path={mdiPlus} size={0.7}/>Add Rule</button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
