import { useState, useRef } from 'react';
import { useParams, Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mdiAlertOutline, mdiChevronRight } from '@mdi/js';
import api from '../../lib/api';
import { Choice, From, Icon, PLACES, Verdict, count, isLooser } from '../../components/policy/levels';

// ---------------------------------------------------------------------------
// Shared styles
// ---------------------------------------------------------------------------
const INPUT  = 'border border-slate-300 rounded-lg px-3 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-primary-500 w-full';
const SELECT = INPUT + ' bg-white';
const BTN_P  = 'px-3 py-1.5 rounded-lg text-sm font-medium bg-primary-600 text-white hover:bg-primary-700 transition-colors disabled:opacity-40';
const BTN_S  = 'px-3 py-1.5 rounded-lg text-sm font-medium border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-40';
const BTN_D  = 'px-3 py-1.5 rounded-lg text-sm font-medium text-red-600 hover:bg-red-50 border border-red-200 transition-colors';

const RULE_TYPE_COLOR = {
  allow: 'bg-green-100 text-green-700 border border-green-200',
  deny:  'bg-red-100 text-red-700 border border-red-200',
};

const TABS = ['Settings', 'Websites', 'Categories', 'Blocklists', 'YouTube', 'Assignments'];

// The policy itself, and what each level gives it (the Policy Map shows the same).
function refresh(qc, policyId) {
  qc.invalidateQueries({ queryKey: ['policy', policyId] });
  qc.invalidateQueries({ queryKey: ['policy-map'] });
}

// A setting that can follow the level above. `inherit` comes from useInherit().
function Setting({ name, label, inherit, col2, children }) {
  const { on, inherited, above, choose, looser } = inherit(name);
  return (
    <div className={col2 ? 'sm:col-span-2' : ''}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
        <span className="text-xs font-semibold text-slate-600 uppercase tracking-wide">{label}</span>
        {on && <Choice label={label} value={inherited ? 'inherit' : 'here'} options={[['inherit', 'Inherit'], ['here', 'Set Here']]} onChange={choose} />}
      </div>
      <fieldset disabled={on && inherited} className={on && inherited ? 'opacity-60' : ''}>{children}</fieldset>
      {on && inherited && above && <p className="text-xs text-slate-600 mt-1">From {above.name}</p>}
      {looser && <p className="text-xs text-amber-800 mt-1 flex items-center gap-1"><Icon path={mdiAlertOutline} size={0.6} />Looser Than {above.name} ({above.shown})</p>}
    </div>
  );
}

// form: the policy's own values. Inherited ones show the value from above.
function useInherit(policy, map, form, setForm) {
  const on = !!map?.on && !map.district;
  const [inherits, setInherits] = useState(policy.inherits || []);
  const rows = Object.fromEntries((map?.settings || []).map(r => [r.name, r]));
  const aboveOf = name => on && rows[name]?.above;
  const shown = { ...form };
  if (on) for (const name of inherits) Object.assign(shown, aboveOf(name)?.values);
  const inherit = (name) => {
    const above = aboveOf(name), inherited = inherits.includes(name);
    return {
      on, inherited, above: above && { ...above, name: map.levels[above.from].name },
      looser: on && !inherited && !!above && isLooser(name, Object.fromEntries(Object.keys(above.values).map(c => [c, form[c]])), above.values),
      choose: (to) => {
        setInherits(list => (to === 'inherit' ? [...list, name] : list.filter(n => n !== name)));
        if (to === 'here' && above) setForm(old => ({ ...old, ...above.values }));
      },
    };
  };
  // What to save: only what is set here. names: the settings on this form.
  const toSave = (names) => {
    if (!on) return form;
    const skip = names.filter(n => inherits.includes(n)).flatMap(n => Object.keys(rows[n]?.values || {}));
    return { ...Object.fromEntries(Object.entries(form).filter(([k]) => !skip.includes(k))), inherits: [...(policy.inherits || []).filter(n => !names.includes(n)), ...names.filter(n => inherits.includes(n))] };
  };
  return { on, shown, inherit, toSave };
}
const FORM_SETTINGS = ['mode', 'default_action', 'safe_search', 'youtube_restricted', 'block_direct_ip', 'block_ai_overviews', 'block_ai_mode', 'block_google_lens', 'google_accounts', 'block_page_message'];

function Field({ label, children, hint, col2 }) {
  return (
    <div className={col2 ? 'sm:col-span-2' : ''}>
      <label className="block text-xs font-semibold text-slate-600 mb-1 uppercase tracking-wide">{label}</label>
      {children}
      {hint && <p className="text-xs text-slate-400 mt-0.5">{hint}</p>}
    </div>
  );
}

const GOOGLE_AI_SWITCHES = [
  { key: 'block_ai_overviews', label: 'Block AI Overviews',
    hint: 'Searches open Google\'s "Web" results: links only, so quick answers like weather and the calculator go away too.' },
  { key: 'block_ai_mode', label: 'Block AI Mode',
    hint: 'Hides the AI Mode tab. Links to it open normal search results instead.' },
  { key: 'block_google_lens', label: 'Block Google Lens',
    hint: 'Turns off searching with a picture. Lens can give AI answers of its own.' },
];

// ---------------------------------------------------------------------------
// Which Google accounts can be used while this policy applies
// ---------------------------------------------------------------------------
function GoogleAccountsField({ on, domains, onChange }) {
  const [draft, setDraft] = useState('');
  const { data: known = [] } = useQuery({
    queryKey: ['policy-google-domains'],
    queryFn:  () => api.get('/policies/google-domains'),
  });

  const add = text => {
    const next = text.split(/[\s,;]+/).map(d => d.trim().toLowerCase().replace(/^@/, '')).filter(Boolean);
    onChange({ google_account_domains: [...new Set([...domains, ...next])] });
    setDraft('');
  };
  const toggle = checked => {
    const start = known.filter(k => k.students > 0).map(k => k.domain);
    onChange({
      limit_google_accounts: checked,
      ...(checked && domains.length === 0 ? { google_account_domains: start } : {}),
    });
  };
  const unused = known.filter(k => !domains.includes(k.domain));

  return (
    <div>
      <label className="flex items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={on} onChange={e => toggle(e.target.checked)}
          className="w-4 h-4 rounded text-primary-600 accent-primary-600" />
        <span className="text-sm text-slate-700">Only Allow School Google Accounts</span>
      </label>
      <p className="text-xs text-slate-400 mt-1 ml-6">
        Students can't sign in to Gmail, Drive and Google's other sites with a personal account or another school's account.
        Staff aren't affected.
      </p>

      {on && (
        <div className="mt-3 ml-6 space-y-2">
          <p className="text-xs font-semibold text-slate-600">Allowed Domains</p>
          <div className="flex flex-wrap gap-2">
            {domains.map(d => (
              <span key={d} className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-slate-100 text-sm text-slate-700">
                {d}
                <button type="button" aria-label={`Remove ${d}`} className="text-slate-400 hover:text-red-600"
                  onClick={() => onChange({ google_account_domains: domains.filter(x => x !== d) })}>×</button>
              </span>
            ))}
            {domains.length === 0 && <span className="text-sm text-red-600">Add at least one domain.</span>}
          </div>
          <div className="flex gap-2 max-w-md">
            <input className={INPUT} placeholder="students.school.org" aria-label="Domain to allow" value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(draft); } }} />
            <button type="button" className={BTN_S} disabled={!draft.trim()} onClick={() => add(draft)}>Add</button>
          </div>
          {unused.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              Also used at your school:
              {unused.map(k => (
                <button key={k.domain} type="button" className="text-primary-600 hover:underline" onClick={() => add(k.domain)}>
                  + {k.domain}{k.students > 0 && ` (${k.students} student${k.students === 1 ? '' : 's'})`}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-400">
            List each domain by itself, including subdomains. A student's own school domain always works, even if it isn't listed.
          </p>
          <p className="text-xs text-slate-400">
            Enforced by the browser extension. Guest windows, other Chrome profiles and accounts added to a Chromebook
            have to be turned off in Google Admin: <Link to="/help/policies" className="text-primary-600 hover:underline">see the steps</Link>.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings tab
// ---------------------------------------------------------------------------
function SettingsTab({ policy, policyId, map }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({
    name:               policy.name               || '',
    description:        policy.description        || '',
    mode:               policy.mode               || 'standard',
    default_action:     policy.default_action     || 'allow',
    safe_search:        policy.safe_search        ?? true,
    youtube_restricted: policy.youtube_restricted || 'moderate',
    block_page_message: policy.block_page_message || '',
    block_direct_ip:    policy.block_direct_ip    || false,
    block_ai_overviews: policy.block_ai_overviews || false,
    block_ai_mode:      policy.block_ai_mode      || false,
    block_google_lens:  policy.block_google_lens  || false,
    limit_google_accounts:  policy.limit_google_accounts  || false,
    google_account_domains: policy.google_account_domains || [],
    is_default:         policy.is_default         || false,
    is_network_policy:  policy.is_network_policy  || false,
  });
  const [saved, setSaved] = useState(false);
  const f = v => setForm(p => ({ ...p, ...v }));
  const { on, shown, inherit, toSave } = useInherit(policy, map, form, setForm);
  const check = (name, text, hint) => (
    <>
      <label className="flex items-center gap-2 cursor-pointer">
        <input type="checkbox" checked={!!shown[name]} onChange={e => f({ [name]: e.target.checked })} className="w-4 h-4 rounded accent-primary-600" />
        <span className="text-sm text-slate-700">{text}</span>
      </label>
      {hint && <p className="text-xs text-slate-500 mt-1 ml-6">{hint}</p>}
    </>
  );

  const save = useMutation({
    mutationFn: () => api.patch(`/policies/${policyId}`, toSave(FORM_SETTINGS)),
    onSuccess: () => {
      setSaved(true);
      refresh(qc, policyId);
      qc.invalidateQueries({ queryKey: ['policies'] });
      setTimeout(() => setSaved(false), 2500);
    },
  });

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Policy Name">
          <input className={INPUT} aria-label="Policy Name" value={form.name} onChange={e => f({ name: e.target.value })} />
        </Field>
        <Field label="Description">
          <input className={INPUT} aria-label="Description" value={form.description} onChange={e => f({ description: e.target.value })} />
        </Field>
      </div>

      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
        <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Filtering</h3>
        <Setting name="mode" label="Mode" inherit={inherit}>
          <select className={SELECT} aria-label="Mode" value={shown.mode} onChange={e => f({ mode: e.target.value })}>
            <option value="standard">Standard (Filtered)</option>
            <option value="open">Open (No Filtering)</option>
          </select>
        </Setting>
        <Setting name="default_action" label="Websites Without a Rule" inherit={inherit}>
          <select className={SELECT} aria-label="Websites Without a Rule" value={shown.default_action} disabled={shown.mode === 'open'} onChange={e => f({ default_action: e.target.value })}>
            <option value="allow">Allow by Default</option>
            <option value="block">Block by Default</option>
          </select>
          {shown.default_action === 'block' && shown.mode !== 'open' && <p className="text-xs text-amber-800 mt-1">Only websites allowed on the Websites tab open.</p>}
        </Setting>
        <Setting name="block_page_message" label="Block Page Message" inherit={inherit} col2>
          <textarea className={INPUT} rows={2} aria-label="Block Page Message" placeholder="This website has been blocked by your school's content filter."
            value={shown.block_page_message || ''} onChange={e => f({ block_page_message: e.target.value })} />
        </Setting>
      </div>

      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
        <h3 className="text-sm font-semibold text-slate-900 sm:col-span-2">Safety Options</h3>
        <Setting name="safe_search" label="Safe Search" inherit={inherit}>{check('safe_search', 'Force Safe Search on Google and Bing')}</Setting>
        <Setting name="youtube_restricted" label="YouTube Restricted Mode" inherit={inherit}>
          <select className={SELECT} aria-label="YouTube Restricted Mode" value={shown.youtube_restricted} onChange={e => f({ youtube_restricted: e.target.value })}>
            <option value="off">Off</option>
            <option value="moderate">Moderate</option>
            <option value="strict">Strict</option>
          </select>
        </Setting>
        {GOOGLE_AI_SWITCHES.map(({ key, label, hint }) => <Setting key={key} name={key} label={label.replace('Block ', '')} inherit={inherit}>{check(key, label, hint)}</Setting>)}
        <Setting name="block_direct_ip" label="Addresses Made of Numbers" inherit={inherit}>{check('block_direct_ip', 'Block Addresses Like 203.0.113.7', 'School network addresses stay open.')}</Setting>
        <Setting name="google_accounts" label="Google Accounts" inherit={inherit} col2>
          <GoogleAccountsField on={shown.limit_google_accounts} domains={shown.google_account_domains || []} onChange={f} />
        </Setting>
        <p className="text-xs text-slate-600 sm:col-span-2">The Chrome extension enforces these. <Link to="/help/policies" className="text-primary-600 hover:underline">Learn More</Link></p>
      </div>

      <div className="card p-4 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900">Where It Applies</h3>
        <div>
          {check('is_default', 'District Default Policy', on || map?.district ? 'The top level. What it blocks stays blocked at every level.' : 'For every student with no other policy.')}
        </div>
        <div>
          {check('is_network_policy', 'DNS Network Policy', 'The minimum for every device on the school network, including staff and guests. Only one policy can be it.')}
        </div>
      </div>

      {save.error && <p role="alert" className="text-red-700 text-sm">{save.error.message}</p>}
      <div className="flex items-center gap-3">
        <button className={BTN_P} onClick={() => save.mutate()} disabled={!form.name || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save Settings'}
        </button>
        {saved && <span className="text-green-700 text-sm font-medium">✓ Saved</span>}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Allow / Block tab
// ---------------------------------------------------------------------------
function DomainRulesTab({ policy, policyId, map }) {
  const qc = useQueryClient();
  const [newDomain,   setNewDomain]   = useState('');
  const [newType,     setNewType]     = useState('deny');
  const [search,      setSearch]      = useState('');
  const [filterType,  setFilterType]  = useState('');
  const [importError, setImportError] = useState('');
  const [ggOpen,       setGgOpen]      = useState(false);
  const fileRef = useRef();

  const rules = policy.domainRules || [];

  const addRule = useMutation({
    mutationFn: () => api.post(`/policies/${policyId}/rules`, { domain: newDomain.trim(), rule_type: newType }),
    onSuccess:  () => { setNewDomain(''); refresh(qc, policyId); },
  });

  const deleteRule = useMutation({
    mutationFn: ruleId => api.delete(`/policies/${policyId}/rules/${ruleId}`),
    onSuccess:  () => refresh(qc, policyId),
  });

  const importRules = useMutation({
    mutationFn: rows => api.post(`/policies/${policyId}/rules/import`, rows),
    onSuccess: data => {
      refresh(qc, policyId);
      setImportError(`Imported ${data.imported} rules${data.skipped ? `, ${data.skipped} skipped` : ''}`);
    },
    onError: e => setImportError(e.message),
  });

  const handleFile = e => {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => {
      const lines = ev.target.result.split('\n').map(l => l.trim()).filter(Boolean);
      const rows  = [];
      for (const line of lines) {
        if (line.startsWith('domain')) continue; // header
        const [domain, rule_type] = line.split(',').map(s => s.trim());
        if (domain) rows.push({ domain, rule_type: rule_type || 'deny' });
      }
      importRules.mutate(rows);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleExport = async () => {
    const token = localStorage.getItem('cg_token');
    const resp  = await fetch(`/api/v1/policies/${policyId}/rules/export`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const blob = await resp.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a'); a.href = url;
    a.download = `policy_rules.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  const filtered = rules.filter(r => {
    if (filterType && r.rule_type !== filterType) return false;
    if (search && !r.domain.includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div className="space-y-4">
      {/* Add rule */}
      <div className="flex gap-2 items-center">
        <select className={SELECT + ' w-24'} value={newType} onChange={e => setNewType(e.target.value)}>
          <option value="allow">Allow</option>
          <option value="deny">Block</option>
        </select>
        <input className={INPUT} placeholder="domain.com or *.domain.com"
          value={newDomain} onChange={e => setNewDomain(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && newDomain && addRule.mutate()} />
        <button className={BTN_P + ' whitespace-nowrap'} disabled={!newDomain.trim() || addRule.isPending}
          onClick={() => addRule.mutate()}>
          Add Rule
        </button>
      </div>
      <p className="text-xs text-slate-400">
        A website covers everything under it: github.com also covers api.github.com.
      </p>
      {addRule.error && <p className="text-red-600 text-sm">{addRule.error.message}</p>}

      {/* Toolbar */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex gap-2">
          <input className={INPUT + ' w-48'} placeholder="Search domains…"
            value={search} onChange={e => setSearch(e.target.value)} />
          <select className={SELECT + ' w-28'} value={filterType} onChange={e => setFilterType(e.target.value)}>
            <option value="">All</option>
            <option value="allow">Allow</option>
            <option value="deny">Block</option>
          </select>
        </div>
        <div className="flex gap-2">
          <button className={BTN_S} onClick={() => fileRef.current?.click()}>
            Import CSV
          </button>
          <input ref={fileRef} type="file" accept=".csv,.txt" className="hidden" onChange={handleFile} />
          <button className={BTN_S} onClick={handleExport} disabled={rules.length === 0}>
            Export CSV
          </button>
          <button className={BTN_S} onClick={() => setGgOpen(true)}>
            Import from GoGuardian
          </button>
        </div>
      </div>

      {ggOpen && <GoGuardianImportModal policyId={policyId} onClose={() => setGgOpen(false)} />}

      {importError && (
        <p className={`text-sm ${importError.startsWith('Imported') ? 'text-green-600' : 'text-red-600'}`}>
          {importError}
        </p>
      )}

      <p className="text-xs text-slate-400">
        CSV format: <code className="bg-slate-100 px-1 rounded">domain,rule_type</code> — rule_type is <em>allow</em> or <em>deny</em>
      </p>

      {/* Rules table */}
      {filtered.length === 0 ? (
        <div className="text-center py-8 text-slate-400 text-sm">
          {rules.length === 0 ? 'No rules yet. Add a domain above or import a CSV.' : 'No rules match your filter.'}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Action</th>
                <th className="px-4 py-2 text-left">Domain</th>
                <th className="px-4 py-2 text-left">Added</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded font-semibold ${RULE_TYPE_COLOR[r.rule_type]}`}>
                      {r.rule_type === 'deny' ? 'Block' : 'Allow'}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-slate-800"><span className="font-mono">{r.domain}</span><SiteNote map={map} host={r.domain} /></td>
                  <td className="px-4 py-2 text-xs text-slate-400">
                    {r.added_at ? new Date(r.added_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => deleteRule.mutate(r.id)}
                      className="text-xs text-red-500 hover:underline">Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2 text-xs text-slate-400 border-t border-slate-100">
            {filtered.length} of {rules.length} rules shown
          </div>
        </div>
      )}

      <InheritedSites map={map} search={search} />
      <UrlRulesSection policy={policy} policyId={policyId} />
    </div>
  );
}

// Beside a rule of this policy: what the levels above say about the same website.
function SiteNote({ map, host }) {
  if (!map?.on) return null;
  const closed = map.closed.find(c => c.host === host.toLowerCase());
  if (closed) return <span className="block text-xs text-red-700">Stays Blocked by the District Policy</span>;
  const row = map.sites.find(s => s.host === host.toLowerCase());
  if (!row?.above || row.above.allow === row.allow || row.above.from === undefined) return null;
  return <span className="block text-xs text-slate-600">{map.levels[row.above.from].name} {row.above.allow ? 'allows' : 'blocks'} it</span>;
}

// Websites and page addresses from the levels above. The District policy also
// holds the Global Allowlist.
function InheritedSites({ map, search }) {
  if (!map?.on) return null;
  const rows = [
    ...map.sites.filter(s => s.always || s.from < map.start).map(s => ({ name: s.host, blocked: !s.allow, from: s.from, final: s.final, always: s.always })),
    ...map.pages.filter(p => p.from < map.start).map(p => ({ name: p.pattern, blocked: !p.allow, from: p.from })),
  ];
  if (!rows.length) return null;
  const text = search.trim().toLowerCase();
  const found = rows.filter(w => w.name.toLowerCase().includes(text));
  return (
    <section className="pt-4">
      <h3 className="text-sm font-semibold text-slate-700 mb-2">{map.district ? 'Global Allowlist' : 'Inherited Websites'} ({rows.length.toLocaleString()})</h3>
      <ul className="card divide-y divide-slate-100 max-h-80 overflow-y-auto">
        {found.slice(0, 300).map(w => (
          <li key={w.name} className="flex items-center gap-3 px-4 py-2">
            <span className="flex-1 min-w-0 text-sm font-mono text-slate-800 break-all">{w.name}</span>
            <span className="w-24"><Verdict blocked={w.blocked} /></span>
            <span className="w-44">{w.always ? <Link to="/admin/ai" className="text-xs text-primary-600 hover:underline">Global Allowlist</Link> : <From data={map} at={w.from} final={w.final} />}</span>
          </li>
        ))}
        {!found.length && <li className="p-4 text-sm text-slate-600">Nothing Found</li>}
        {found.length > 300 && <li className="px-4 py-2 text-xs text-slate-600">And {(found.length - 300).toLocaleString()} more. Search to find one.</li>}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// URL-path rules — extension-only, since DNS never sees a path. Shown below
// the domain rules in the same tab since they're both "rule lists for this
// policy", just enforced at different layers.
// ---------------------------------------------------------------------------
function UrlRulesSection({ policy, policyId }) {
  const qc = useQueryClient();
  const [pattern,  setPattern]  = useState('');
  const [type,      setType]    = useState('deny');
  const rules = policy.urlRules || [];

  const addRule = useMutation({
    mutationFn: () => api.post(`/policies/${policyId}/url-rules`, { pattern: pattern.trim(), rule_type: type }),
    onSuccess:  () => { setPattern(''); refresh(qc, policyId); },
  });

  const deleteRule = useMutation({
    mutationFn: ruleId => api.delete(`/policies/${policyId}/url-rules/${ruleId}`),
    onSuccess:  () => refresh(qc, policyId),
  });

  return (
    <div className="mt-8 pt-6 border-t border-slate-200 space-y-4">
      <div>
        <h3 className="text-sm font-semibold text-slate-700">Page Addresses</h3>
        <p className="text-xs text-slate-400 mt-1">
          Only Chrome checks these. Use <code className="bg-slate-100 px-1 rounded">*</code> as a wildcard, as in <code className="bg-slate-100 px-1 rounded">*.example.com/games/*</code>.
        </p>
      </div>

      <div className="flex gap-2 items-center">
        <select className={SELECT + ' w-24'} value={type} onChange={e => setType(e.target.value)}>
          <option value="allow">Allow</option>
          <option value="deny">Block</option>
        </select>
        <input className={INPUT} placeholder="youtube.com/watch*v=BUjeVodnbzA"
          value={pattern} onChange={e => setPattern(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && pattern && addRule.mutate()} />
        <button className={BTN_P + ' whitespace-nowrap'} disabled={!pattern.trim() || addRule.isPending}
          onClick={() => addRule.mutate()}>
          Add Rule
        </button>
      </div>
      {addRule.error && <p className="text-red-600 text-sm">{addRule.error.message}</p>}

      {rules.length === 0 ? (
        <div className="text-center py-6 text-slate-400 text-sm">
          No Page Addresses Yet
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
              <tr>
                <th className="px-4 py-2 text-left">Action</th>
                <th className="px-4 py-2 text-left">Pattern</th>
                <th className="px-4 py-2 text-left">Source</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {rules.map(r => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="px-4 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded font-semibold ${RULE_TYPE_COLOR[r.rule_type]}`}>
                      {r.rule_type === 'deny' ? 'Block' : 'Allow'}
                    </span>
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-800 break-all">{r.pattern}</td>
                  <td className="px-4 py-2 text-xs text-slate-400">
                    {r.source === 'goguardian_import' ? 'GoGuardian import' : 'Manual'}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <button onClick={() => deleteRule.mutate(r.id)}
                      className="text-xs text-red-500 hover:underline">Remove</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="px-4 py-2 text-xs text-slate-400 border-t border-slate-100">
            {rules.length} rule{rules.length === 1 ? '' : 's'}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// GoGuardian CSV import — upload, preview classification (domain vs URL-path
// rules, anything skipped), then confirm before writing.
// ---------------------------------------------------------------------------
function GoGuardianImportModal({ policyId, onClose }) {
  const qc = useQueryClient();
  const [file,    setFile]    = useState(null);
  const [preview, setPreview] = useState(null);
  const [error,   setError]   = useState('');
  const [busy,    setBusy]    = useState(false);
  const [done,    setDone]    = useState(null);

  const runRequest = async (previewMode) => {
    const form = new FormData();
    form.append('file', file);
    const token = localStorage.getItem('cg_token');
    const res = await fetch(
      `${import.meta.env.VITE_API_URL || ''}/api/v1/policies/${policyId}/import-goguardian${previewMode ? '?preview=1' : ''}`,
      { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {}, body: form }
    );
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  };

  const handlePreview = async () => {
    if (!file) { setError('Choose a CSV file first'); return; }
    setError(''); setBusy(true);
    try {
      setPreview(await runRequest(true));
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = async () => {
    setError(''); setBusy(true);
    try {
      const result = await runRequest(false);
      setDone(result);
      refresh(qc, policyId);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl max-w-lg w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto">
        <h3 className="text-lg font-semibold text-slate-800">Import from GoGuardian</h3>

        {!done ? (
          <>
            <p className="text-sm text-slate-500">
              Upload a GoGuardian filter-policy CSV export (<code className="bg-slate-100 px-1 rounded">action,url,...</code>).
              Domain-only rows become DNS + extension rules; anything with a URL path or an un-collapsible
              wildcard becomes an extension-only URL-path rule, since DNS can't see a path.
            </p>
            <input type="file" accept=".csv,.txt"
              onChange={e => { setFile(e.target.files[0] || null); setPreview(null); setError(''); }}
              className="block w-full text-sm" />

            {error && <p className="text-red-600 text-sm">{error}</p>}

            {preview && (
              <div className="border border-slate-200 rounded-lg p-3 text-sm space-y-1 bg-slate-50">
                <p><strong>{preview.totalRows}</strong> rows read</p>
                <p><strong>{preview.domainRules.length}</strong> domain rules (DNS + extension)</p>
                <p><strong>{preview.urlRules.length}</strong> URL-path rules (extension only)</p>
                {preview.skipped.length > 0 && (
                  <p className="text-amber-600"><strong>{preview.skipped.length}</strong> rows skipped (e.g. bare IP addresses)</p>
                )}
              </div>
            )}

            <div className="flex justify-end gap-2 pt-2">
              <button className={BTN_S} onClick={onClose}>Cancel</button>
              {!preview ? (
                <button className={BTN_P} disabled={!file || busy} onClick={handlePreview}>
                  {busy ? 'Reading…' : 'Preview'}
                </button>
              ) : (
                <button className={BTN_P} disabled={busy} onClick={handleConfirm}>
                  {busy ? 'Importing…' : `Import ${preview.domainRules.length + preview.urlRules.length} rules`}
                </button>
              )}
            </div>
          </>
        ) : (
          <>
            <p className="text-sm text-green-600">
              Imported {done.domainImported} domain rules and {done.urlImported} URL-path rules
              {done.skipped ? ` (${done.skipped} skipped)` : ''}.
            </p>
            <div className="flex justify-end">
              <button className={BTN_P} onClick={onClose}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Categories tab
// ---------------------------------------------------------------------------
function CategoriesTab({ policy, policyId, map }) {
  const qc = useQueryClient();
  const rules = Object.fromEntries((policy.categoryRules || []).filter(r => r.action !== 'monitor').map(r => [r.slug, r]));
  const change = useMutation({
    mutationFn: ({ slug, action }) => (action === 'inherit'
      ? api.delete(`/categories/policy-rules/${rules[slug].id}`)
      : api.put('/categories/policy-rules', { policy_id: policyId, category_slug: slug, action })),
    onSuccess: () => refresh(qc, policyId),
  });
  if (!map) return <p className="text-sm text-slate-600">Loading…</p>;
  const { on, district } = map;
  const locked = c => on && !district && c.final;
  const loose = on ? map.categories.filter(c => rules[c.slug]?.action === 'allow' && c.above?.blocked && !c.final) : [];
  const none = on && !district ? 'Inherit' : 'Not Set';
  return (
    <div className="space-y-4">
      {loose.length > 0 && (
        <p className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-900 flex gap-2">
          <Icon path={mdiAlertOutline} />Looser Than the Levels Above: {loose.map(c => c.name).join(', ')}
        </p>
      )}
      {change.error && <p role="alert" className="text-red-700 text-sm">{change.error.message}</p>}
      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-xs font-semibold text-slate-600 uppercase tracking-wide text-left">
            <tr><th className="px-4 py-2.5">Category</th><th className="px-4 py-2.5">This Policy</th>{on && <><th className="px-4 py-2.5">Result</th><th className="px-4 py-2.5">Comes From</th></>}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {map.categories.map((c) => {
              const value = locked(c) ? 'inherit' : rules[c.slug]?.action || 'inherit';
              return (
                <tr key={c.slug} className={on && !district && value !== 'inherit' ? 'bg-blue-50/60' : ''}>
                  <td className="px-4 py-2.5 font-medium text-slate-800">{c.name}
                    {c.always && <span className="block text-xs font-normal text-slate-600">Always Blocked</span>}
                    {on && c.above && value !== 'inherit' && c.above.from !== null && c.above.blocked !== c.blocked && (
                      <span className="block text-xs font-normal text-slate-600">{map.levels[c.above.from].name} {c.above.blocked ? 'blocks' : 'allows'} it</span>)}
                  </td>
                  <td className="px-4 py-2.5">
                    <Choice label={c.name} value={value} disabled={locked(c) || change.isPending} options={[['inherit', none], ['block', 'Block'], ['allow', 'Allow']]}
                      onChange={action => change.mutate({ slug: c.slug, action })} />
                  </td>
                  {on && <>
                    <td className="px-4 py-2.5"><Verdict blocked={c.blocked} /></td>
                    <td className="px-4 py-2.5"><From data={map} at={c.from} final={c.final} />{locked(c) && <span className="block text-xs text-slate-600">Can’t Be Changed Here</span>}</td>
                  </>}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Blocklists tab
// ---------------------------------------------------------------------------
function BlocklistsTab({ policy, policyId, map }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    mutationFn: ({ id, on }) => (on ? api.post(`/policies/${policyId}/blocklists`, { source_id: id }) : api.delete(`/policies/${policyId}/blocklists/${id}`)),
    onSuccess: () => refresh(qc, policyId),
  });
  if (!map) return <p className="text-sm text-slate-600">Loading…</p>;
  const own = new Set((policy.blocklists || []).map(b => b.source_id));
  return (
    <div className="space-y-3">
      {!map.on && <p className="bg-amber-50 border border-amber-200 rounded-lg px-4 py-3 text-sm text-amber-900">While inheritance is off, every active blocklist applies to everyone.</p>}
      {toggle.error && <p role="alert" className="text-red-700 text-sm">{toggle.error.message}</p>}
      <ul className="card divide-y divide-slate-100">
        {map.blocklists.map((b) => {
          const inherited = map.on && b.from !== null && b.from < map.start;
          return (
            <li key={b.id}>
              <label className={`flex items-center gap-4 px-4 py-3 ${inherited ? '' : 'cursor-pointer hover:bg-slate-50'}`}>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-slate-800">{b.name}</span>
                  <span className="block text-xs text-slate-600">{count(b.domain_count || 0, 'website')}</span>
                </span>
                {map.on && b.from !== null && <From data={map} at={b.from} />}
                <input type="checkbox" className="w-5 h-5 accent-primary-600" checked={inherited || own.has(b.id)} disabled={inherited || toggle.isPending}
                  onChange={e => toggle.mutate({ id: b.id, on: e.target.checked })} />
              </label>
            </li>
          );
        })}
        {!map.blocklists.length && <li className="p-8 text-center text-sm text-slate-600">No Active Blocklists</li>}
      </ul>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assignments tab
// ---------------------------------------------------------------------------
// ---------------------------------------------------------------------------
// YouTube tab
// ---------------------------------------------------------------------------
const YT_CATEGORIES = [
  { id: 'film_animation',      label: 'Film & Animation',      emoji: '🎬', edu: false },
  { id: 'music',               label: 'Music',                  emoji: '🎵', edu: false },
  { id: 'sports',              label: 'Sports',                 emoji: '⚽', edu: false },
  { id: 'gaming',              label: 'Gaming',                 emoji: '🎮', edu: false },
  { id: 'entertainment',       label: 'Entertainment',          emoji: '🎭', edu: false },
  { id: 'comedy',              label: 'Comedy',                 emoji: '😂', edu: false },
  { id: 'people_blogs',        label: 'People & Blogs',         emoji: '👤', edu: false },
  { id: 'autos_vehicles',      label: 'Autos & Vehicles',       emoji: '🚗', edu: false },
  { id: 'pets_animals',        label: 'Pets & Animals',         emoji: '🐾', edu: false },
  { id: 'travel_events',       label: 'Travel & Events',        emoji: '✈️', edu: false },
  { id: 'howto_style',         label: 'How-to & Style',         emoji: '✂️', edu: false },
  { id: 'news_politics',       label: 'News & Politics',        emoji: '📰', edu: false },
  { id: 'education',           label: 'Education',              emoji: '📚', edu: true  },
  { id: 'science_technology',  label: 'Science & Technology',   emoji: '🔬', edu: true  },
  { id: 'nonprofits_activism', label: 'Nonprofits & Activism',  emoji: '🤝', edu: true  },
];

function YouTubeTab({ policy, policyId, map }) {
  const qc = useQueryClient();
  const above = map?.on && !map.district ? map.settings.find(x => x.name === 'youtube_categories')?.above : null;
  const [inherits, setInherits] = useState(!!above && (policy.inherits || []).includes('youtube_categories'));
  const raw   = (inherits ? above.values.youtube_categories : policy.youtube_categories) || {};
  const ytMode = raw.mode || 'restricted';          // 'restricted' | 'allowlist' | 'blocklist' | 'off'
  const blocked = raw.blocked || [];
  const allowed = raw.allowed || [];

  const [mode,    setMode]    = useState(ytMode);
  const [blocked_, setBlocked] = useState(new Set(blocked));
  const [allowed_, setAllowed] = useState(new Set(allowed));
  const [saved,   setSaved]   = useState(false);

  const save = useMutation({
    mutationFn: () => api.patch(`/policies/${policyId}`, inherits ? { inherits: [...new Set([...(policy.inherits || []), 'youtube_categories'])] } : {
      youtube_categories: {
        mode,
        blocked: [...blocked_],
        allowed: [...allowed_],
      },
    }),
    onSuccess: () => {
      setSaved(true);
      refresh(qc, policyId);
      setTimeout(() => setSaved(false), 2500);
    },
  });

  const choose = (to) => {
    const from = (to === 'inherit' ? above.values.youtube_categories : policy.youtube_categories) || {};
    setInherits(to === 'inherit'); setMode(from.mode || 'restricted'); setBlocked(new Set(from.blocked)); setAllowed(new Set(from.allowed));
  };
  const toggleSet = (setter, id) => setter(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const isBlocklist  = mode === 'blocklist';
  const isAllowlist  = mode === 'allowlist';

  return (
    <div className="space-y-6">
      {above && (
        <div className="flex flex-wrap items-center gap-3">
          <Choice label="YouTube Categories" value={inherits ? 'inherit' : 'here'} options={[['inherit', 'Inherit'], ['here', 'Set Here']]} onChange={choose} />
          <span className="text-xs text-slate-600">{inherits ? `From ${map.levels[above.from].name}` : isLooser('youtube_categories', { youtube_categories: { mode } }, above.values) && `Looser Than ${map.levels[above.from].name}`}</span>
        </div>
      )}
      <fieldset disabled={inherits} className={`space-y-6 ${inherits ? 'opacity-60' : ''}`}>
      {/* Mode */}
      <div className="bg-white rounded-xl border border-slate-200 p-5">
        <h3 className="text-sm font-semibold text-slate-700 mb-3">YouTube Filtering Mode</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {[
            { id: 'off',       label: 'Off',             desc: 'No YouTube category restrictions' },
            { id: 'restricted', label: 'Restricted Mode', desc: 'Enforce YouTube Restricted Mode (hides mature content)' },
            { id: 'blocklist', label: 'Block Categories', desc: 'Block specific categories, allow everything else' },
            { id: 'allowlist', label: 'Allow Only',       desc: 'Only allow selected categories, block all others' },
          ].map(opt => (
            <button key={opt.id} onClick={() => setMode(opt.id)}
              className={`text-left p-3 rounded-lg border-2 transition-all ${
                mode === opt.id
                  ? 'border-primary-500 bg-primary-50'
                  : 'border-slate-200 hover:border-slate-300'
              }`}>
              <div className="font-medium text-sm text-slate-800">{opt.label}</div>
              <div className="text-xs text-slate-500 mt-0.5">{opt.desc}</div>
            </button>
          ))}
        </div>
      </div>

      {/* Category grid — show when blocklist or allowlist mode */}
      {(isBlocklist || isAllowlist) && (
        <div className="bg-white rounded-xl border border-slate-200 p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-700">
              {isBlocklist ? 'Blocked Categories' : 'Allowed Categories'}
            </h3>
            <span className="text-xs text-slate-400">
              {isBlocklist
                ? `${blocked_.size} blocked`
                : `${allowed_.size} allowed`}
            </span>
          </div>
          <p className="text-xs text-slate-500 mb-4">
            {isBlocklist
              ? 'Toggle ON to block a category. Everything else is allowed.'
              : 'Toggle ON to allow a category. Everything else is blocked.'}
          </p>

          {/* Educational note */}
          {isAllowlist && (
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded-lg text-xs text-blue-700">
              📚 <strong>Tip:</strong> Education and Science &amp; Technology are marked as educational — consider keeping them allowed.
            </div>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            {YT_CATEGORIES.map(cat => {
              const active = isBlocklist ? blocked_.has(cat.id) : allowed_.has(cat.id);
              const setter = isBlocklist
                ? () => toggleSet(setBlocked, cat.id)
                : () => toggleSet(setAllowed, cat.id);
              return (
                <button key={cat.id} onClick={setter}
                  className={`flex items-center gap-2 p-3 rounded-lg border-2 text-left transition-all ${
                    active
                      ? isBlocklist
                        ? 'border-red-400 bg-red-50'
                        : 'border-green-400 bg-green-50'
                      : 'border-slate-200 hover:border-slate-300 bg-white'
                  }`}>
                  <span className="text-lg flex-shrink-0">{cat.emoji}</span>
                  <div className="min-w-0">
                    <div className={`text-xs font-medium leading-tight ${
                      active ? (isBlocklist ? 'text-red-700' : 'text-green-700') : 'text-slate-700'
                    }`}>
                      {cat.label}
                    </div>
                    {cat.edu && (
                      <div className="text-xs text-blue-500">Educational</div>
                    )}
                  </div>
                  <div className="ml-auto flex-shrink-0">
                    <div className={`w-4 h-4 rounded-full border-2 flex items-center justify-center ${
                      active
                        ? isBlocklist ? 'border-red-500 bg-red-500' : 'border-green-500 bg-green-500'
                        : 'border-slate-300'
                    }`}>
                      {active && <svg className="w-2.5 h-2.5 text-white" fill="none" viewBox="0 0 10 8"><path d="M1 4l3 3 5-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      </fieldset>

      {/* Preview summary */}
      {mode !== 'off' && (
        <p className="text-xs text-slate-600">The Chrome extension enforces these.</p>
      )}

      {save.error && <p className="text-red-600 text-sm">{save.error.message}</p>}
      <div className="flex items-center gap-3">
        <button className={BTN_P} onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save YouTube Settings'}
        </button>
        {saved && <span className="text-green-600 text-sm font-medium">✓ Saved</span>}
      </div>

      {/* Individual video rules */}
      <VideoRulesPanel policy={policy} policyId={policyId} />
      <InheritedVideos map={map} />
    </div>
  );
}

function InheritedVideos({ map }) {
  const rows = map?.on ? map.videos.filter(v => v.from < map.start) : [];
  if (!rows.length) return null;
  return (
    <section>
      <h3 className="text-sm font-semibold text-slate-700 mb-2">Inherited Videos ({rows.length})</h3>
      <ul className="card divide-y divide-slate-100 max-h-80 overflow-y-auto">
        {rows.map(v => (
          <li key={v.id} className="flex items-center gap-3 px-4 py-2">
            <span className="flex-1 min-w-0 text-sm text-slate-800 break-words">{v.title || v.id}</span>
            <Verdict blocked={!v.allow} /><span className="w-44"><From data={map} at={v.from} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Individual YouTube video allow/block rules
// ---------------------------------------------------------------------------
function VideoRulesPanel({ policy, policyId }) {
  const qc = useQueryClient();
  const [input,      setInput]      = useState('');
  const [addAction,  setAddAction]  = useState('block');
  const [lookupData, setLookupData] = useState(null);
  const [looking,    setLooking]    = useState(false);
  const [lookupErr,  setLookupErr]  = useState('');

  const rules = policy.youtubeVideoRules || [];

  function extractVideoId(raw) {
    const s = raw.trim();
    // Full URL: youtube.com/watch?v=ID  or  youtu.be/ID
    try {
      const url = new URL(s.startsWith('http') ? s : `https://${s}`);
      if (url.hostname === 'youtube.com' || url.hostname.endsWith('.youtube.com')) return url.searchParams.get('v') || null;
      if (url.hostname === 'youtu.be') return url.pathname.slice(1).split('?')[0] || null;
    } catch {}
    // Bare video ID (11 chars, alphanumeric + _ -)
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    return null;
  }

  const handleLookup = async () => {
    const vid = extractVideoId(input);
    if (!vid) { setLookupErr('Paste a YouTube URL or 11-character video ID'); return; }
    setLookupErr(''); setLooking(true); setLookupData(null);
    try {
      const data = await api.get(`/youtube/video-info?id=${vid}`);
      const video = Array.isArray(data) ? data[0] : data;
      if (!video || video.error) { setLookupErr(video?.error || 'Video not found'); return; }
      setLookupData(video);
    } catch (e) {
      setLookupErr(e.message || 'Lookup failed — check YouTube API key in Settings');
    } finally {
      setLooking(false);
    }
  };

  const addRule = useMutation({
    mutationFn: video => api.post(`/policies/${policyId}/youtube-videos`, {
      video_id:      video.id,
      action:        addAction,
      title:         video.title,
      channel_title: video.channelTitle,
      thumbnail_url: video.thumbnailUrl,
      category_id:   video.categoryId,
      category_name: video.categoryName,
    }),
    onSuccess: () => {
      setInput(''); setLookupData(null); setLookupErr('');
      refresh(qc, policyId);
    },
    onError: e => setLookupErr(e.message),
  });

  const removeRule = useMutation({
    mutationFn: videoId => api.delete(`/policies/${policyId}/youtube-videos/${videoId}`),
    onSuccess:  () => refresh(qc, policyId),
  });

  return (
    <div className="space-y-4 pt-2">
      <div className="border-t border-slate-200 pt-6">
        <h3 className="text-sm font-semibold text-slate-700 mb-1">Individual Video Rules</h3>
        <p className="text-xs text-slate-500 mb-4">
          Explicitly allow or block specific videos by URL or ID. These rules take priority over category settings.
          Video title and category are fetched from YouTube's API and cached for 24 hours.
        </p>

        {/* Search / lookup */}
        <div className="flex gap-2 mb-3">
          <select className={SELECT + ' w-24'} value={addAction} onChange={e => setAddAction(e.target.value)}>
            <option value="block">Block</option>
            <option value="allow">Allow</option>
          </select>
          <input className={INPUT} placeholder="Paste YouTube URL or video ID"
            value={input} onChange={e => { setInput(e.target.value); setLookupData(null); setLookupErr(''); }}
            onKeyDown={e => e.key === 'Enter' && handleLookup()} />
          <button className={BTN_S + ' whitespace-nowrap'} onClick={handleLookup}
            disabled={looking || !input.trim()}>
            {looking ? 'Looking up…' : 'Look Up'}
          </button>
        </div>

        {lookupErr && <p className="text-red-600 text-sm mb-3">{lookupErr}</p>}

        {/* Video preview card */}
        {lookupData && (
          <div className="flex items-center gap-3 p-3 border border-slate-200 rounded-xl bg-slate-50 mb-3">
            {lookupData.thumbnailUrl && (
              <img src={lookupData.thumbnailUrl} alt="" className="w-20 h-14 object-cover rounded flex-shrink-0" />
            )}
            <div className="flex-1 min-w-0">
              <div className="font-medium text-sm text-slate-800 truncate">{lookupData.title}</div>
              <div className="text-xs text-slate-500 mt-0.5">{lookupData.channelTitle}</div>
              {lookupData.categoryName && (
                <span className="text-xs bg-slate-100 text-slate-600 px-1.5 py-0.5 rounded mt-1 inline-block">
                  {lookupData.categoryName}
                </span>
              )}
            </div>
            <button className={addAction === 'block' ? BTN_D : BTN_P}
              onClick={() => addRule.mutate(lookupData)}
              disabled={addRule.isPending}>
              {addAction === 'block' ? '🚫 Block' : '✅ Allow'} this video
            </button>
          </div>
        )}

        {/* Current rules */}
        {rules.length > 0 ? (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-xs font-semibold text-slate-500 uppercase">
                <tr>
                  <th className="px-3 py-2 text-left w-8"></th>
                  <th className="px-3 py-2 text-left">Video</th>
                  <th className="px-3 py-2 text-left">Category</th>
                  <th className="px-3 py-2 text-left">Rule</th>
                  <th className="px-3 py-2"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {rules.map(r => (
                  <tr key={r.video_id} className="hover:bg-slate-50">
                    <td className="px-3 py-2">
                      {r.thumbnail_url
                        ? <img src={r.thumbnail_url} alt="" className="w-12 h-9 object-cover rounded" />
                        : <div className="w-12 h-9 bg-slate-200 rounded flex items-center justify-center text-slate-400 text-xs">YT</div>
                      }
                    </td>
                    <td className="px-3 py-2">
                      <div className="font-medium text-slate-800 text-xs truncate max-w-xs">
                        {r.title || r.video_id}
                      </div>
                      <div className="text-xs text-slate-400">{r.channel_title}</div>
                    </td>
                    <td className="px-3 py-2 text-xs text-slate-500">{r.category_name || '—'}</td>
                    <td className="px-3 py-2">
                      <span className={`text-xs px-2 py-0.5 rounded font-semibold ${
                        r.action === 'block' ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'
                      }`}>
                        {r.action}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <button onClick={() => removeRule.mutate(r.video_id)}
                        className="text-xs text-red-500 hover:underline">Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="text-center py-6 text-slate-400 text-sm border border-dashed border-slate-200 rounded-xl">
            No individual video rules yet. Look up a video above to add one.
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Assignments tab — full interactive CRUD
// ---------------------------------------------------------------------------
const ASSIGN_TYPE_LABEL = {
  student: 'Student',
  group:   'Group',
  ou:      'Organizational Unit (OU)',
  subnet:  'DNS Subnet',
};
const ASSIGN_TYPE_COLOR = {
  student: 'bg-blue-100 text-blue-700 border border-blue-200',
  group:   'bg-purple-100 text-purple-700 border border-purple-200',
  ou:      'bg-amber-100 text-amber-700 border border-amber-200',
  subnet:  'bg-teal-100 text-teal-700 border border-teal-200',
};

function AssignmentsTab({ policy, policyId, map }) {
  const qc          = useQueryClient();
  const assignments = policy.assignments || [];

  const [addType,    setAddType]    = useState('ou');
  const [ouPath,     setOuPath]     = useState('');
  const [subnet,     setSubnet]     = useState('');
  const [studentId,  setStudentId]  = useState('');
  const [groupId,    setGroupId]    = useState('');
  const [location,   setLocation]   = useState('any');
  const [addError,   setAddError]   = useState('');

  const { data: ouList = [] } = useQuery({
    queryKey: ['ou-list'],
    queryFn:  () => api.get('/policies/ou-list'),
  });

  const { data: users = [] } = useQuery({
    queryKey: ['users-list'],
    queryFn:  () => api.get('/users?limit=500'),
    select:   d => (d.users || d || []).filter(u => u.role === 'student'),
  });

  const { data: groups = [] } = useQuery({
    queryKey: ['groups-list'],
    queryFn:  () => api.get('/groups'),
    select:   d => d.groups || d || [],
  });

  const addAssignment = useMutation({
    mutationFn: body => api.post(`/policies/${policyId}/assignments`, body),
    onSuccess: () => {
      setOuPath(''); setSubnet(''); setStudentId(''); setGroupId(''); setAddError('');
      refresh(qc, policyId);
    },
    onError: e => setAddError(e.message || 'Failed to add assignment'),
  });

  const removeAssignment = useMutation({
    mutationFn: id => api.delete(`/policies/${policyId}/assignments/${id}`),
    onSuccess:  () => refresh(qc, policyId),
  });

  const handleAdd = () => {
    setAddError('');
    if (addType === 'ou') {
      if (!ouPath.trim()) { setAddError('Enter an OU path'); return; }
      addAssignment.mutate({ target_type: 'ou', target_ou: ouPath.trim(), location });
    } else if (addType === 'subnet') {
      if (!subnet.trim()) { setAddError('Enter a CIDR (e.g. 192.168.100.0/24)'); return; }
      if (!/^[\d.]+\/\d+$/.test(subnet.trim())) { setAddError('Invalid CIDR format — use x.x.x.x/nn'); return; }
      addAssignment.mutate({ target_type: 'subnet', target_subnet: subnet.trim() });
    } else if (addType === 'student') {
      if (!studentId) { setAddError('Select a student'); return; }
      addAssignment.mutate({ target_type: 'student', target_id: studentId, location });
    } else if (addType === 'group') {
      if (!groupId) { setAddError('Select a group'); return; }
      addAssignment.mutate({ target_type: 'group', target_id: groupId, location });
    }
  };

  const LOCATION_LABEL = { any: 'Everywhere', on_campus: 'On-Campus Only', off_campus: 'Off-Campus Only' };

  const LocationPicker = () => (
    <div className="space-y-1">
      <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">Where It Applies</label>
      <div className="flex gap-2 flex-wrap">
        {Object.entries(LOCATION_LABEL).map(([loc, label]) => (
          <button key={loc} onClick={() => setLocation(loc)}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
              location === loc ? 'border-primary-500 bg-primary-50 text-primary-700' : 'border-slate-200 text-slate-600 hover:border-slate-300'
            }`}>
            {label}
          </button>
        ))}
      </div>
      {location !== 'any' && (
        <p className="text-xs text-slate-400">
          On campus means an address listed under IP Address Management. <Link to="/help/policies" className="text-primary-600 hover:underline">Learn More</Link>
        </p>
      )}
    </div>
  );

  // Build OU tree for display (prefix-sorted = hierarchical order)
  const ouTree = [...ouList].sort();

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        {map?.on ? 'Levels add up from the District policy to OUs, groups and the student. The closest one wins.' : 'The closest policy wins: student, then group, then OU, then the District default.'}{' '}
        <Link to="/help/policies" className="text-primary-600 hover:underline">Learn More</Link>
      </p>
      {/* Add new assignment panel */}
      <div className="bg-white rounded-xl border border-slate-200 p-5 space-y-4">
        <h3 className="text-sm font-semibold text-slate-700">Add Assignment</h3>

        {/* Type selector */}
        <div className="flex gap-2 flex-wrap">
          {Object.entries(ASSIGN_TYPE_LABEL).map(([type, label]) => (
            <button key={type} onClick={() => { setAddType(type); setAddError(''); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                addType === type
                  ? 'border-primary-500 bg-primary-50 text-primary-700'
                  : 'border-slate-200 text-slate-600 hover:border-slate-300'
              }`}>
              {label}
            </button>
          ))}
        </div>

        {/* OU input */}
        {addType === 'ou' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">
              OU Path
            </label>
            <div className="flex gap-2">
              <div className="flex-1 relative">
                <input className={INPUT} placeholder="/Students/9th Grade"
                  list="ou-datalist"
                  value={ouPath} onChange={e => setOuPath(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAdd()} />
                <datalist id="ou-datalist">
                  {ouTree.map(p => <option key={p} value={p} />)}
                </datalist>
              </div>
              <button className={BTN_P + ' whitespace-nowrap'} onClick={handleAdd}
                disabled={addAssignment.isPending}>
                + Assign
              </button>
            </div>
            <LocationPicker/>
            {ouTree.length > 0 ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-1.5 bg-slate-50 text-xs font-semibold text-slate-500 uppercase tracking-wide">
                  Known OUs {ouTree.length > 0 && `(${ouTree.length})`}
                </div>
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {ouTree.map(p => {
                    const depth   = (p.match(/\//g) || []).length - 1;
                    const already = assignments.some(a => a.target_ou === p && a.target_type === 'ou' && (a.location || 'any') === location);
                    return (
                      <button key={p} disabled={already}
                        onClick={() => { setOuPath(p); }}
                        className={`w-full text-left px-3 py-2 text-xs transition-colors flex items-center gap-1 ${
                          already ? 'text-slate-300 cursor-default' : 'hover:bg-primary-50 text-slate-700'
                        }`}>
                        <span className="text-slate-300 select-none" style={{ marginLeft: depth * 12 }}>
                          {depth > 0 ? '└ ' : ''}
                        </span>
                        <span className="font-mono">{p.split('/').pop()}</span>
                        <span className="text-slate-400 ml-1 font-normal">{p}</span>
                        {already && <span className="ml-auto text-xs text-slate-300">already assigned for this location</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-400">
                No OUs synced yet — enter a path manually, e.g. <code className="bg-slate-100 px-1 rounded">/Students</code> or <code className="bg-slate-100 px-1 rounded">/Students/Grade 9</code>
              </p>
            )}
          </div>
        )}

        {/* Subnet input */}
        {addType === 'subnet' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">
              Subnet CIDR
            </label>
            <div className="flex gap-2">
              <input className={INPUT} placeholder="192.168.100.0/24"
                value={subnet} onChange={e => setSubnet(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAdd()} />
              <button className={BTN_P + ' whitespace-nowrap'} onClick={handleAdd}
                disabled={addAssignment.isPending}>
                + Assign
              </button>
            </div>
            <p className="text-xs text-slate-400">
              For devices without the extension, such as iPads.
            </p>
            <div className="grid grid-cols-2 gap-2 mt-2">
              {[
                ['192.168.100.0/24', 'Student VLAN'],
                ['10.0.50.0/24',     'iPad Cart'],
                ['192.168.150.0/24', 'BYOD WiFi'],
                ['192.168.200.0/24', 'Guest Network'],
              ].map(([cidr, label]) => (
                <button key={cidr} onClick={() => setSubnet(cidr)}
                  className="text-left px-3 py-2 rounded-lg border border-slate-200 hover:border-primary-400 hover:bg-primary-50 text-xs transition-colors">
                  <div className="font-mono text-slate-700">{cidr}</div>
                  <div className="text-slate-400">{label}</div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Student picker */}
        {addType === 'student' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">
              Student
            </label>
            <div className="flex gap-2">
              <select className={SELECT} value={studentId} onChange={e => setStudentId(e.target.value)}>
                <option value="">— Select student —</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.full_name || u.email}
                    {u.google_ou ? ` (${u.google_ou.split('/').filter(Boolean).pop()})` : ''}
                  </option>
                ))}
              </select>
              <button className={BTN_P + ' whitespace-nowrap'} onClick={handleAdd}
                disabled={addAssignment.isPending}>
                + Assign
              </button>
            </div>
            <LocationPicker/>
          </div>
        )}

        {/* Group picker */}
        {addType === 'group' && (
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-600 uppercase tracking-wide">
              Group
            </label>
            <div className="flex gap-2">
              <select className={SELECT} value={groupId} onChange={e => setGroupId(e.target.value)}>
                <option value="">— Select group —</option>
                {groups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <button className={BTN_P + ' whitespace-nowrap'} onClick={handleAdd}
                disabled={addAssignment.isPending}>
                + Assign
              </button>
            </div>
            <LocationPicker/>
          </div>
        )}

        {addError && <p className="text-red-600 text-sm">{addError}</p>}
      </div>

      {/* Current assignments */}
      <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
        <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-700">Current Assignments</h3>
          <span className="text-xs text-slate-400">{assignments.length} total</span>
        </div>
        {assignments.length === 0 ? (
          <div className="text-center py-10 text-slate-400 text-sm">
            No assignments yet. Use the panel above to assign this policy.
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead className="text-xs font-semibold text-slate-500 uppercase bg-slate-50">
              <tr>
                <th className="px-4 py-2 text-left">Type</th>
                <th className="px-4 py-2 text-left">Target</th>
                <th className="px-4 py-2 text-left">Location</th>
                <th className="px-4 py-2 text-left">Assigned</th>
                <th className="px-4 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {assignments.map(a => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="px-4 py-3">
                    <span className={`text-xs px-2 py-0.5 rounded font-semibold ${ASSIGN_TYPE_COLOR[a.target_type] || 'bg-slate-100 text-slate-600'}`}>
                      {ASSIGN_TYPE_LABEL[a.target_type] || a.target_type}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {a.target_type === 'ou' ? (
                      <div>
                        <div className="font-mono text-xs text-slate-700">{a.target_ou}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          Applies to this OU and all sub-OUs below it
                        </div>
                      </div>
                    ) : a.target_type === 'subnet' ? (
                      <div>
                        <div className="font-mono text-xs text-slate-700">{a.target_subnet_str || a.target_name}</div>
                        <div className="text-xs text-slate-400 mt-0.5">
                          DNS filtering for unregistered devices on this subnet
                        </div>
                      </div>
                    ) : (
                      <span className="font-medium text-slate-800">
                        {a.target_name || a.target_ou || a.target_id}
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {a.location === 'on_campus' ? (
                      <span className="text-xs px-2 py-0.5 rounded font-semibold bg-amber-100 text-amber-700">On-Campus</span>
                    ) : a.location === 'off_campus' ? (
                      <span className="text-xs px-2 py-0.5 rounded font-semibold bg-sky-100 text-sky-700">Off-Campus</span>
                    ) : (
                      <span className="text-xs px-2 py-0.5 rounded font-medium bg-slate-100 text-slate-500">Any</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-400">
                    {a.assigned_at ? new Date(a.assigned_at).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <button onClick={() => removeAssignment.mutate(a.id)}
                      disabled={removeAssignment.isPending}
                      className="text-xs text-red-500 hover:underline disabled:opacity-40">
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main PolicyEditor
// ---------------------------------------------------------------------------
export default function PolicyEditor() {
  const { policyId } = useParams();
  const [tab, setTab] = useState(0);
  const [assignment, setAssignment] = useState('');

  const { data: policy, isLoading, error } = useQuery({
    queryKey: ['policy', policyId],
    queryFn:  () => api.get(`/policies/${policyId}`),
    retry:    false,
  });
  // What the levels above give this policy. Without it, the editor still works.
  const { data: map, isLoading: mapLoading, error: mapError } = useQuery({
    queryKey: ['policy-map', 'policy', policyId, assignment], retry: false, placeholderData: old => old,
    queryFn:  () => api.get(`/policies/map/policy/${policyId}${assignment ? `?assignment=${assignment}` : ''}`),
  });

  if (isLoading || mapLoading) return <div className="p-8 text-slate-600 text-sm">Loading policy…</div>;
  if (error)     return <div className="p-8 text-red-600 text-sm">Policy not found.</div>;
  const place = map?.assignments.find(a => a.id === map.assignment);

  return (
    <div className="flex flex-col h-screen">
      {/* Header */}
      <div className="px-6 pt-4 pb-3 bg-white">
        <p className="text-sm text-slate-600"><Link to="/admin/policies" className="hover:text-primary-600 font-medium">Policies</Link> › {policy.name}</p>
        <div className="flex flex-wrap items-center gap-2 mt-1">
          <h1 className="text-2xl font-bold text-slate-900">{policy.name}</h1>
          {policy.is_default && <span className="badge-blue text-xs">District</span>}
          {policy.is_network_policy && <span className="badge-yellow text-xs">DNS Network Policy</span>}
          <span className="ml-auto flex gap-4 text-sm font-medium">
            <Link to="/admin/policy-map?tab=check" className="text-primary-600 hover:underline">Check a Website</Link>
            <Link to={`/admin/policy-map${place?.kind === 'ou' ? `?ou=${encodeURIComponent(place.name)}` : ''}`} className="text-primary-600 hover:underline">Show on the Map</Link>
          </span>
        </div>
        {map && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 mt-2">
            {map.on && map.start > 0 && (<>
              Inherits From
              {map.levels.slice(0, map.start).map((l, i) => (
                <span key={i} className="flex items-center gap-2">
                  {i > 0 && <Icon path={mdiChevronRight} size={0.6} />}<Link to={`/admin/policies/${l.id}`} className="badge-slate hover:underline">{l.name}</Link>
                </span>
              ))}
            </>)}
            {map.on && map.assignments.length > 1 && !map.district && (
              <select aria-label="Show Levels For" className="input text-xs py-1 w-auto" value={map.assignment} onChange={e => setAssignment(e.target.value)}>
                {map.assignments.map(a => <option key={a.id} value={a.id}>{a.name}{a.place !== 'any' ? ` (${PLACES[a.place]})` : ''}</option>)}
              </select>
            )}
            {map.on && <span>Reaches {count(map.students, 'student')}</span>}
          </div>
        )}
        {mapError && <p role="alert" className="text-sm text-red-700 mt-2">The levels above couldn’t be loaded: {mapError.message}</p>}
      </div>

      {/* Tabs */}
      <div className="px-6 border-b border-slate-200 bg-white flex flex-wrap gap-x-1">
        {TABS.map((t, i) => (
          <button key={t} onClick={() => setTab(i)}
            className={`px-4 py-3 text-sm font-medium border-b-2 transition-colors ${
              tab === i
                ? 'border-primary-600 text-primary-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}>
            {t}
            {t === 'Websites' && policy.domainRules?.length > 0 && (
              <span className="ml-1.5 text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded-full">
                {policy.domainRules.length}
              </span>
            )}
            {t === 'Categories' && policy.categoryRules?.length > 0 && (
              <span className="ml-1.5 text-xs bg-primary-100 text-primary-600 px-1.5 py-0.5 rounded-full">
                {policy.categoryRules.length}
              </span>
            )}
            {t === 'Assignments' && policy.assignments?.length > 0 && (
              <span className="ml-1.5 text-xs bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded-full">
                {policy.assignments.length}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Tab content */}
      <div className="flex-1 overflow-auto bg-slate-50">
        <div className="max-w-4xl mx-auto px-6 py-6">
          {tab === 0 && <SettingsTab key={policyId} policy={policy} policyId={policyId} map={map} />}
          {tab === 1 && <DomainRulesTab key={policyId} policy={policy} policyId={policyId} map={map} />}
          {tab === 2 && <CategoriesTab key={policyId} policy={policy} policyId={policyId} map={map} />}
          {tab === 3 && <BlocklistsTab key={policyId} policy={policy} policyId={policyId} map={map} />}
          {tab === 4 && <YouTubeTab key={policyId} policy={policy} policyId={policyId} map={map} />}
          {tab === 5 && <AssignmentsTab key={policyId} policy={policy} policyId={policyId} map={map} />}
        </div>
      </div>
    </div>
  );
}
