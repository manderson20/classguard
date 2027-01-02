import { useState } from 'react';
import { useParams, Link } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { mdiAlertOutline, mdiChevronRight } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { Choice, From, Icon, PLACES, Verdict, count, isLooser } from '../../components/policy/levels';
import EmptyRow from '../../components/page/EmptyRow';
import PageHeader from '../../components/page/PageHeader';
import PageChoice from '../../components/page/Choice';
import Status from '../../components/page/Status';
import Tabs from '../../components/page/Tabs';
import PolicyWebsites from '../../components/policy/PolicyWebsites';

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
        <span className="text-sm font-medium text-slate-700">{label}</span>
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
      <span className="label">{label}</span>
      {children}
      {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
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
      <label className="flex items-center gap-2 cursor-pointer pointer-coarse:min-h-11">
        <input type="checkbox" checked={on} onChange={e => toggle(e.target.checked)}
          className="w-4 h-4 rounded text-primary-600 accent-primary-600" />
        <span className="text-sm text-slate-700">Only Allow School Google Accounts</span>
      </label>
      <p className="text-xs text-slate-500 mt-1 ml-6">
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
            <input className="input" placeholder="students.school.org" aria-label="Domain to allow" value={draft}
              onChange={e => setDraft(e.target.value)}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); add(draft); } }} />
            <button type="button" className="btn-secondary" disabled={!draft.trim()} onClick={() => add(draft)}>Add</button>
          </div>
          {unused.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              Also used at your school:
              {unused.map(k => (
                <button key={k.domain} type="button" className="text-primary-700 hover:underline" onClick={() => add(k.domain)}>
                  + {k.domain}{k.students > 0 && ` (${k.students} student${k.students === 1 ? '' : 's'})`}
                </button>
              ))}
            </div>
          )}
          <p className="text-xs text-slate-500">
            List each domain by itself, including subdomains. A student's own school domain always works, even if it isn't listed.
          </p>
          <p className="text-xs text-slate-500">
            Enforced by the browser extension. Guest windows, other Chrome profiles and accounts added to a Chromebook
            have to be turned off in Google Admin: <Link to="/help/policies" className="text-primary-700 hover:underline">see the steps</Link>.
          </p>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Settings tab
// ---------------------------------------------------------------------------
function SettingsTab({ policy, policyId, map, mayEdit }) {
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
    for_staff:          policy.for_staff          || false,
  });
  const [saved, setSaved] = useState(false);
  const everyone = policy.is_default || policy.is_network_policy; // no choice there
  const f = v => setForm(p => ({ ...p, ...v }));
  const { on, shown, inherit, toSave } = useInherit(policy, map, form, setForm);
  const check = (name, text, hint) => (
    <>
      <label className="flex items-center gap-2 cursor-pointer pointer-coarse:min-h-11">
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
      <fieldset disabled={!mayEdit} className="space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Field label="Policy Name">
          <input className="input" aria-label="Policy Name" value={form.name} onChange={e => f({ name: e.target.value })} />
        </Field>
        <Field label="Description">
          <input className="input" aria-label="Description" value={form.description} onChange={e => f({ description: e.target.value })} />
        </Field>
      </div>

      <div className="card p-4 space-y-2">
        <h3 className="font-semibold text-slate-900">Applies To</h3>
        {everyone ? <p className="text-sm text-slate-700">{policy.is_default ? 'Everyone. This is the District policy.' : 'Every device on the school networks.'}</p> : (<>
          <PageChoice label="Applies To" value={form.for_staff} onChange={v => f({ for_staff: v })} options={[[false, 'Students'], [true, 'Staff']]} />
          <p className="text-sm text-slate-600">
            {form.for_staff
              ? 'Only staff in its OUs, in Chrome on the school’s computers and in every app on Macs with the Mac app. Staff are never locked, and what they open isn’t saved.'
              : 'Only students. It never reaches staff, even in the same OU.'}{' '}
            <Link to="/help/staff-policies" className="text-primary-700 hover:underline">Learn More</Link>
          </p>
        </>)}
      </div>

      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
        <h3 className="font-semibold text-slate-900 sm:col-span-2">Filtering</h3>
        <Setting name="mode" label="Mode" inherit={inherit}>
          <select className="input" aria-label="Mode" value={shown.mode} onChange={e => f({ mode: e.target.value })}>
            <option value="standard">Standard (Filtered)</option>
            <option value="open">Open (No Filtering)</option>
          </select>
        </Setting>
        <Setting name="default_action" label="Websites Without a Rule" inherit={inherit}>
          <select className="input" aria-label="Websites Without a Rule" value={shown.default_action} disabled={shown.mode === 'open'} onChange={e => f({ default_action: e.target.value })}>
            <option value="allow">Allow by Default</option>
            <option value="block">Block by Default</option>
          </select>
          {shown.default_action === 'block' && shown.mode !== 'open' && <p className="text-xs text-amber-800 mt-1">Only websites allowed on the Websites tab open.</p>}
        </Setting>
        <Setting name="block_page_message" label="Block Page Message" inherit={inherit} col2>
          <textarea className="input" rows={2} aria-label="Block Page Message" placeholder="This website has been blocked by your school's content filter."
            value={shown.block_page_message || ''} onChange={e => f({ block_page_message: e.target.value })} />
        </Setting>
      </div>

      <div className="card p-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-5">
        <h3 className="font-semibold text-slate-900 sm:col-span-2">Safety Options</h3>
        <Setting name="safe_search" label="Safe Search" inherit={inherit}>{check('safe_search', 'Force Safe Search on Google and Bing')}</Setting>
        <Setting name="youtube_restricted" label="YouTube Restricted Mode" inherit={inherit}>
          <select className="input" aria-label="YouTube Restricted Mode" value={shown.youtube_restricted} onChange={e => f({ youtube_restricted: e.target.value })}>
            <option value="off">Off</option>
            <option value="moderate">Moderate</option>
            <option value="strict">Strict</option>
          </select>
        </Setting>
        {GOOGLE_AI_SWITCHES.map(({ key, label, hint }) => <Setting key={key} name={key} label={label.replace('Block ', '')} inherit={inherit}>{check(key, label, hint)}</Setting>)}
        <Setting name="block_direct_ip" label="Addresses Made of Numbers" inherit={inherit}>{check('block_direct_ip', 'Block Addresses Like 203.0.113.7', 'School network addresses stay open.')}</Setting>
        {!form.for_staff && <Setting name="google_accounts" label="Google Accounts" inherit={inherit} col2>
          <GoogleAccountsField on={shown.limit_google_accounts} domains={shown.google_account_domains || []} onChange={f} />
        </Setting>}
        <p className="text-xs text-slate-600 sm:col-span-2">The Chrome extension enforces these. <Link to="/help/policies" className="text-primary-700 hover:underline">Learn More</Link></p>
      </div>

      {!form.for_staff && <div className="card p-4 space-y-4">
        <h3 className="font-semibold text-slate-900">Where It Applies</h3>
        <div>
          {check('is_default', 'District Default Policy', on || map?.district ? 'The top level, for every network and every student. What it blocks stays blocked at every level.' : 'For every student with no other policy.')}
        </div>
      </div>}

      </fieldset>

      {save.error && <p role="alert" className="text-red-700 text-sm">{save.error.message}</p>}
      {mayEdit && <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => save.mutate()} disabled={!form.name || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save Settings'}
        </button>
        {saved && <span className="text-green-700 text-sm font-medium"><Status kind="good">Saved</Status></span>}
      </div>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Categories tab
// ---------------------------------------------------------------------------
function CategoriesTab({ policy, policyId, map, mayEdit }) {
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
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Category</th><th>This Policy</th>{on && <><th>Result</th><th>Comes From</th></>}</tr>
          </thead>
          <tbody>
            {map.categories.map((c) => {
              const value = locked(c) ? 'inherit' : rules[c.slug]?.action || 'inherit';
              return (
                <tr key={c.slug} className={on && !district && value !== 'inherit' ? 'bg-blue-50/60' : ''}>
                  <td className="font-medium text-slate-900">{c.name}
                    {c.always && <span className="block text-xs font-normal text-slate-600">Always Blocked</span>}
                    {on && c.above && value !== 'inherit' && c.above.from !== null && c.above.blocked !== c.blocked && (
                      <span className="block text-xs font-normal text-slate-600">{map.levels[c.above.from].name} {c.above.blocked ? 'blocks' : 'allows'} it</span>)}
                  </td>
                  <td>
                    <Choice label={c.name} value={value} disabled={!mayEdit || locked(c) || change.isPending} options={[['inherit', none], ['block', 'Block'], ['allow', 'Allow']]}
                      onChange={action => change.mutate({ slug: c.slug, action })} />
                  </td>
                  {on && <>
                    <td data-label="Result"><Verdict blocked={c.blocked} /></td>
                    <td data-label="Comes From"><From data={map} at={c.from} final={c.final} />{locked(c) && <span className="block text-xs text-slate-600">Can’t Be Changed Here</span>}</td>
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
// YouTube tab
// ---------------------------------------------------------------------------
const YT_CATEGORIES = [
  { id: 'film_animation',      label: 'Film & Animation', edu: false },
  { id: 'music',               label: 'Music', edu: false },
  { id: 'sports',              label: 'Sports', edu: false },
  { id: 'gaming',              label: 'Gaming', edu: false },
  { id: 'entertainment',       label: 'Entertainment', edu: false },
  { id: 'comedy',              label: 'Comedy', edu: false },
  { id: 'people_blogs',        label: 'People & Blogs', edu: false },
  { id: 'autos_vehicles',      label: 'Autos & Vehicles', edu: false },
  { id: 'pets_animals',        label: 'Pets & Animals', edu: false },
  { id: 'travel_events',       label: 'Travel & Events', edu: false },
  { id: 'howto_style',         label: 'How-to & Style', edu: false },
  { id: 'news_politics',       label: 'News & Politics', edu: false },
  { id: 'education',           label: 'Education', edu: true  },
  { id: 'science_technology',  label: 'Science & Technology', edu: true  },
  { id: 'nonprofits_activism', label: 'Nonprofits & Activism', edu: true  },
];

function YouTubeTab({ policy, policyId, map, mayEdit }) {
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
          <Choice label="YouTube Categories" value={inherits ? 'inherit' : 'here'} options={[['inherit', 'Inherit'], ['here', 'Set Here']]} disabled={!mayEdit} onChange={choose} />
          <span className="text-xs text-slate-600">{inherits ? `From ${map.levels[above.from].name}` : isLooser('youtube_categories', { youtube_categories: { mode } }, above.values) && `Looser Than ${map.levels[above.from].name}`}</span>
        </div>
      )}
      <fieldset disabled={inherits || !mayEdit} className={`space-y-6 ${inherits ? 'opacity-60' : ''}`}>
      {/* Mode */}
      <div className="card p-4 sm:p-5">
        <h3 className="font-semibold text-slate-900 mb-3">YouTube Filtering Mode</h3>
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
        <div className="card p-4 sm:p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="font-semibold text-slate-900">
              {isBlocklist ? 'Blocked Categories' : 'Allowed Categories'}
            </h3>
            <span className="text-xs text-slate-500">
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
              <strong>Tip:</strong> Education and Science &amp; Technology are educational. Consider keeping them allowed.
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
                  <div className="min-w-0">
                    <div className={`text-sm font-medium leading-tight ${
                      active ? (isBlocklist ? 'text-red-700' : 'text-green-700') : 'text-slate-700'
                    }`}>
                      {cat.label}
                    </div>
                    {cat.edu && (
                      <div className="text-xs text-slate-500">Educational</div>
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
      {mayEdit && <div className="flex items-center gap-3">
        <button className="btn-primary" onClick={() => save.mutate()} disabled={save.isPending}>
          {save.isPending ? 'Saving…' : 'Save YouTube Settings'}
        </button>
        {saved && <span className="text-green-600 text-sm font-medium"><Status kind="good">Saved</Status></span>}
      </div>}

      {/* Individual video rules */}
      <VideoRulesPanel policy={policy} policyId={policyId} mayEdit={mayEdit} />
      <InheritedVideos map={map} />
    </div>
  );
}

function InheritedVideos({ map }) {
  const rows = map?.on ? map.videos.filter(v => v.from < map.start) : [];
  if (!rows.length) return null;
  return (
    <section>
      <h3 className="font-semibold text-slate-900 mb-2">Inherited Videos ({rows.length})</h3>
      <ul className="card divide-y divide-slate-100 max-h-80 overflow-y-auto">
        {rows.map(v => (
          <li key={v.id} className="flex flex-wrap items-center gap-x-3 px-4 py-2">
            <span className="flex-1 min-w-48 text-sm text-slate-800 break-words">{v.title || v.id}</span>
            <Verdict blocked={!v.allow} /><span className="sm:w-44"><From data={map} at={v.from} /></span>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Individual YouTube video allow/block rules
// ---------------------------------------------------------------------------
function VideoRulesPanel({ policy, policyId, mayEdit }) {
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
      setLookupErr(e.message || 'Lookup failed. Check the YouTube key under Integrations.');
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
        <h3 className="font-semibold text-slate-900 mb-1">Individual Video Rules</h3>
        <p className="text-xs text-slate-500 mb-4">
          Blocks or allows single videos by address or ID, ahead of the categories.
        </p>

        {/* Search / lookup */}
        {mayEdit && <div className="flex flex-wrap sm:flex-nowrap gap-2 mb-3">
          <select className="input w-28! flex-shrink-0" aria-label="Rule" value={addAction} onChange={e => setAddAction(e.target.value)}>
            <option value="block">Block</option>
            <option value="allow">Allow</option>
          </select>
          <input className="input" aria-label="Video" placeholder="Paste YouTube URL or video ID"
            value={input} onChange={e => { setInput(e.target.value); setLookupData(null); setLookupErr(''); }}
            onKeyDown={e => e.key === 'Enter' && handleLookup()} />
          <button className="btn-secondary flex-shrink-0" onClick={handleLookup}
            disabled={looking || !input.trim()}>
            {looking ? 'Looking Up…' : 'Look Up'}
          </button>
        </div>}

        {lookupErr && <p className="text-red-600 text-sm mb-3">{lookupErr}</p>}

        {/* Video preview card */}
        {lookupData && (
          <div className="card flex flex-wrap sm:flex-nowrap items-center gap-3 p-3 mb-3">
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
            <button className="btn-primary"
              onClick={() => addRule.mutate(lookupData)}
              disabled={addRule.isPending}>
              {addAction === 'block' ? 'Block' : 'Allow'} This Video
            </button>
          </div>
        )}

        {/* Current rules */}
        {rules.length > 0 ? (
          <div className="table-card table-stack">
            <table>
              <thead>
                <tr>
                  <th className="w-8"></th>
                  <th>Video</th>
                  <th>Category</th>
                  <th>Rule</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rules.map(r => (
                  <tr key={r.video_id}>
                    <td>
                      {r.thumbnail_url
                        ? <img src={r.thumbnail_url} alt="" className="w-12 h-9 object-cover rounded" />
                        : <div className="w-12 h-9 bg-slate-200 rounded flex items-center justify-center text-slate-400 text-xs">YT</div>
                      }
                    </td>
                    <td>
                      <div className="font-medium text-slate-900 md:truncate max-w-xs">
                        {r.title || r.video_id}
                      </div>
                      <div className="text-xs text-slate-500">{r.channel_title}</div>
                    </td>
                    <td data-label="Category">{r.category_name || '—'}</td>
                    <td>
                      <Verdict blocked={r.action === 'block'} />
                    </td>
                    <td className="text-right">
                      {mayEdit && <button type="button" aria-label={`Remove ${r.title || r.video_id}`} disabled={removeRule.isPending} onClick={() => removeRule.mutate(r.video_id)}
                        className="font-medium text-slate-600 hover:text-red-700 hover:underline">Remove</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="card p-8 text-center text-sm text-slate-500">
            No individual video rules yet. Look up a video above to add one.
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Applied To tab — full interactive CRUD
// ---------------------------------------------------------------------------
const ASSIGN_TYPE_LABEL = {
  ou:      'Organizational Unit (OU)',
  staff_ou: 'Staff in an OU',
  group:   'Group',
  student: 'Student',
  network: 'All School Networks',
  subnet:  'One Network',
};

function AssignmentsTab({ policy, policyId, map, mayEdit }) {
  const qc          = useQueryClient();
  const assignments = policy.assignments || [];

  const [addType,    setAddType]    = useState('ou');
  const [ouPath,     setOuPath]     = useState('');
  const [subnet,     setSubnet]     = useState('');
  const [studentId,  setStudentId]  = useState('');
  const [groupId,    setGroupId]    = useState('');
  const [location,   setLocation]   = useState(policy.for_staff ? 'off_campus' : 'any'); // at school, DNS filters staff already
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

  // The networks from IP Address Management, and the policy on all of them.
  const { data: whole } = useQuery({ queryKey: ['policy-map', 'map'], queryFn: () => api.get('/policies/map') });
  const others = whole?.network.policy && whole.network.policy.id !== policyId ? whole.network.policy : null;

  const setNetwork = useMutation({
    mutationFn: on => api.patch(`/policies/${policyId}`, { is_network_policy: on }),
    onSuccess:  () => { refresh(qc, policyId); qc.invalidateQueries({ queryKey: ['policies'] }); },
    onError:    e => setAddError(e.message),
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
      if (!subnet.trim()) { setAddError('Enter a network, such as 10.0.20.0/24'); return; }
      if (!/^[\d.]+\/\d+$/.test(subnet.trim())) { setAddError('Enter a network, such as 10.0.20.0/24'); return; }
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
      <label className="label">Where It Applies</label>
      <div><PageChoice label="Where It Applies" value={location} onChange={setLocation} options={Object.entries(LOCATION_LABEL)} /></div>
      {location !== 'any' && (
        <p className="text-xs text-slate-500">
          On campus means an address listed under IP Address Management. <Link to="/help/policies" className="text-primary-700 hover:underline">Learn More</Link>
        </p>
      )}
    </div>
  );

  const places = assignments.length + (policy.is_network_policy ? 1 : 0);
  const remove = (name, busy, run) => mayEdit && (
    <button type="button" aria-label={`Remove ${name}`} disabled={busy} onClick={run} className="font-medium text-slate-600 hover:text-red-700 hover:underline">Remove</button>
  );

  // Build OU tree for display (prefix-sorted = hierarchical order)
  const ouTree = [...ouList].sort();

  return (
    <div className="space-y-6">
      <p className="text-sm text-slate-600">
        {policy.for_staff ? (map?.on ? 'Staff get the District policy, then the staff policies of their OUs. District blocks are final.' : 'The staff policy of the closest OU counts.') : map?.on ? 'Students: District, then OUs, groups and the student. Networks: District, then all networks and each network. The closest level wins.' : 'The closest policy wins: student, then group, then OU, then the District default.'}{' '}
        <Link to="/help/policies" className="text-primary-700 hover:underline">Learn More</Link>
      </p>
      {/* Add new assignment panel */}
      {mayEdit && <div className="card p-4 sm:p-5 space-y-4">
        <h3 className="font-semibold text-slate-900">Apply To</h3>

        {/* Type selector */}
        {policy.for_staff ? <p className="text-sm text-slate-600">Staff in an OU, and in every OU below it.</p> : <label className="block sm:max-w-sm"><span className="sr-only">Type</span>
          <select className="input" value={addType} onChange={e => { setAddType(e.target.value); setAddError(''); }}>
            {Object.entries(ASSIGN_TYPE_LABEL).filter(([type]) => type !== 'staff_ou').map(([type, label]) => <option key={type} value={type}>{label}</option>)}
          </select>
        </label>}

        {/* OU input */}
        {addType === 'ou' && (
          <div className="space-y-2">
            <label className="label">
              OU Path
            </label>
            <div className="flex gap-2">
              <div className="flex-1 relative">
                <input className="input" placeholder={policy.for_staff ? '/Staff' : '/Students/9th Grade'}
                  list="ou-datalist"
                  value={ouPath} onChange={e => setOuPath(e.target.value)}
                  onKeyDown={e => e.key === 'Enter' && handleAdd()} />
                <datalist id="ou-datalist">
                  {ouTree.map(p => <option key={p} value={p} />)}
                </datalist>
              </div>
              <button className="btn-primary flex-shrink-0" onClick={handleAdd}
                disabled={addAssignment.isPending}>
                Assign
              </button>
            </div>
            <LocationPicker/>
            {ouTree.length > 0 ? (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 text-xs font-semibold text-slate-500">
                  Known OUs {ouTree.length > 0 && `(${ouTree.length})`}
                </div>
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {ouTree.map(p => {
                    const depth   = (p.match(/\//g) || []).length - 1;
                    const already = assignments.some(a => a.target_ou === p && (a.location || 'any') === location);
                    return (
                      <button key={p} disabled={already}
                        onClick={() => { setOuPath(p); }}
                        className={`w-full text-left px-3 py-2 text-sm transition-colors flex flex-wrap items-center gap-1 ${
                          already ? 'text-slate-500 cursor-default' : 'hover:bg-primary-50 text-slate-700'
                        }`}>
                        <span className="text-slate-300 select-none" style={{ marginLeft: depth * 12 }}>
                          {depth > 0 ? '└ ' : ''}
                        </span>
                        <span>{p.split('/').pop()}</span>
                        <span className="text-slate-500 ml-1 break-all">{p}</span>
                        {already && <span className="ml-auto text-xs text-slate-500">already assigned for this location</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                No OUs synced yet. Enter a path, such as <code className="bg-slate-100 px-1 rounded">/Students</code> or <code className="bg-slate-100 px-1 rounded">/Students/Grade 9</code>
              </p>
            )}
          </div>
        )}

        {/* Subnet input */}
        {addType === 'subnet' && (
          <div className="space-y-2">
            <label className="label">
              Network
            </label>
            <div className="flex gap-2">
              <input className="input" placeholder="10.0.20.0/24" aria-label="Network"
                value={subnet} onChange={e => setSubnet(e.target.value)}
                onKeyDown={e => e.key === 'Enter' && handleAdd()} />
              <button className="btn-primary flex-shrink-0" onClick={handleAdd}
                disabled={addAssignment.isPending}>
                Assign
              </button>
            </div>
            {whole?.subnets.length > 0 && (
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-3 py-2 bg-slate-50 text-xs font-semibold text-slate-500">Networks in IP Address Management</div>
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100">
                  {whole.subnets.map(n => (
                    <button key={n.subnet} type="button" onClick={() => setSubnet(n.subnet)} style={{ paddingLeft: 12 + n.depth * 16 }}
                      className={`w-full text-left pr-3 py-2 text-sm hover:bg-primary-50 flex flex-wrap gap-x-3 ${subnet === n.subnet ? 'bg-primary-50' : ''}`}>
                      <span className="font-medium text-slate-800">{n.name || 'No Name'}</span>
                      <span className="text-slate-600">{n.subnet}</span>
                      {n.policies.length > 0 && <span className="ml-auto text-xs text-slate-600">{n.policies.map(p => p.name).join(', ')}</span>}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Every network */}
        {addType === 'network' && (
          <div className="space-y-2">
            <p className="text-sm text-slate-600">
              For every device that uses the school's DNS, staff and guests included. Only one policy can have this place.
              {others && ` This replaces ${others.name}.`}
            </p>
            <button className="btn-primary" disabled={policy.is_network_policy || setNetwork.isPending} onClick={() => setNetwork.mutate(true)}>Assign</button>
          </div>
        )}

        {/* Student picker */}
        {addType === 'student' && (
          <div className="space-y-2">
            <label className="label">
              Student
            </label>
            <div className="flex gap-2">
              <select className="input" value={studentId} onChange={e => setStudentId(e.target.value)}>
                <option value="">Select Student</option>
                {users.map(u => (
                  <option key={u.id} value={u.id}>
                    {u.full_name || u.email}
                    {u.google_ou ? ` (${u.google_ou.split('/').filter(Boolean).pop()})` : ''}
                  </option>
                ))}
              </select>
              <button className="btn-primary flex-shrink-0" onClick={handleAdd}
                disabled={addAssignment.isPending}>
                Assign
              </button>
            </div>
            <LocationPicker/>
          </div>
        )}

        {/* Group picker */}
        {addType === 'group' && (
          <div className="space-y-2">
            <label className="label">
              Group
            </label>
            <div className="flex gap-2">
              <select className="input" value={groupId} onChange={e => setGroupId(e.target.value)}>
                <option value="">Select Group</option>
                {groups.map(g => (
                  <option key={g.id} value={g.id}>{g.name}</option>
                ))}
              </select>
              <button className="btn-primary flex-shrink-0" onClick={handleAdd}
                disabled={addAssignment.isPending}>
                Assign
              </button>
            </div>
            <LocationPicker/>
          </div>
        )}

        {addError && <p className="text-red-600 text-sm">{addError}</p>}
      </div>}

      {/* Current assignments */}
      <section>
        <h3 className="font-semibold text-slate-900 mb-3">Applied To ({places.toLocaleString()})</h3>
        {(removeAssignment.error || setNetwork.error) && <p role="alert" className="text-red-600 text-sm mb-3">{(removeAssignment.error || setNetwork.error).message}</p>}
        <div className="table-card table-stack">
          <table>
            <thead><tr><th>Target</th><th>Type</th><th>Location</th><th>Assigned</th><th /></tr></thead>
            <tbody>
              {!places && <EmptyRow columns={5}>{map?.district ? 'Every Network, Every Student and Staff With a Policy' : 'Not Applied Yet'}</EmptyRow>}
              {policy.is_network_policy && (
                <tr>
                  <td className="font-medium text-slate-900">All School Networks</td>
                  <td data-label="Type">Network</td>
                  <td data-label="Location">On-Campus</td>
                  <td />
                  <td className="text-right">{remove('All School Networks', setNetwork.isPending, () => setNetwork.mutate(false))}</td>
                </tr>
              )}
              {assignments.map((a) => {
                const subnet = a.target_type === 'subnet' && (a.target_subnet_str || a.target_name);
                const name = subnet || a.target_name || a.target_ou || a.target_id;
                return (
                  <tr key={a.id}>
                    <td>
                      <span className="font-medium text-slate-900 break-words">{name}</span>
                      {['ou', 'staff_ou'].includes(a.target_type) && <span className="block text-slate-500">Applies to this OU and all sub-OUs below it</span>}
                      {subnet && <span className="block text-slate-500">{whole?.subnets.find(n => n.subnet === subnet)?.name || 'Filtered by DNS, for every device'}</span>}
                    </td>
                    <td data-label="Type">{ASSIGN_TYPE_LABEL[a.target_type] || a.target_type}</td>
                    <td data-label="Location">{subnet || a.location === 'on_campus' ? 'On-Campus' : a.location === 'off_campus' ? 'Off-Campus' : 'Any'}</td>
                    <td data-label="Assigned">{a.assigned_at ? new Date(a.assigned_at).toLocaleDateString() : '—'}</td>
                    <td className="text-right">{remove(name, removeAssignment.isPending, () => removeAssignment.mutate(a.id))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Main PolicyEditor
// ---------------------------------------------------------------------------
export default function PolicyEditor() {
  const { policyId } = useParams();
  const [tab, setTab] = useState('Settings');
  const mayEdit = useAuth().can('policies.edit');
  const number = n => (n ? ` (${n})` : '');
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

  if (isLoading || mapLoading) return <div className="p-4 sm:p-6 text-slate-500 text-sm">Loading policy…</div>;
  if (error)     return <div className="p-4 sm:p-6 text-red-600 text-sm">Policy not found.</div>;
  const place = map?.assignments.find(a => a.id === map.assignment);
  const places = (policy.assignments?.length || 0) + (policy.is_network_policy ? 1 : 0);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <p className="text-sm mb-1"><Link to="/admin/policies" className="inline-flex items-center pointer-coarse:min-h-11 text-primary-700 hover:underline">All Policies</Link></p>
      <PageHeader title={(
        <span className="flex flex-wrap items-center gap-2">
          {policy.name}
          {policy.is_default && <span className="badge-blue">District</span>}
          {policy.is_network_policy && <span className="badge-slate">All School Networks</span>}
          {policy.for_staff && <span className="badge-purple">Staff</span>}
        </span>
      )} actions={(
        <>
          <Link to="/admin/policy-map?tab=check" className="btn-secondary">Check a Website</Link>
          <Link to={`/admin/policy-map${place?.kind === 'ou' ? `?tab=units&ou=${encodeURIComponent(place.name)}${policy.for_staff ? '&for=staff' : ''}` : ['network', 'subnet'].includes(place?.kind) ? `?tab=networks&network=${encodeURIComponent(place.id)}` : ''}`} className="btn-secondary">Show on the Map</Link>
        </>
      )}>{policy.description}</PageHeader>
      {map && (
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600 mb-5 -mt-2">
          {map.on && map.start > 0 && (<>
            Inherits From
            {map.levels.slice(0, map.start).map((l, i) => (
              <span key={i} className="flex items-center gap-2">
                {i > 0 && <Icon path={mdiChevronRight} size={0.6} />}<Link to={`/admin/policies/${l.id}`} className="badge-slate hover:underline">{l.name}</Link>
              </span>
            ))}
          </>)}
          {map.on && map.assignments.length > 1 && !map.district && (
            <select aria-label="Show Levels For" className="input w-auto!" value={map.assignment} onChange={e => setAssignment(e.target.value)}>
              {map.assignments.map(a => <option key={a.id} value={a.id}>{a.name}{a.place !== 'any' ? ` (${PLACES[a.place]})` : ''}</option>)}
            </select>
          )}
          {map.on && !['network', 'subnet'].includes(place?.kind) && <span>Reaches {map.for_staff ? `${map.students.toLocaleString()} staff` : count(map.students, 'student')}</span>}
        </div>
      )}
      {mapError && <p role="alert" className="text-sm text-red-600 mb-4">The levels above couldn’t be loaded: {mapError.message}</p>}

      <Tabs value={tab} onChange={setTab} tabs={[
        'Settings', ['Websites', `Websites${number(policy.domainRules?.length)}`], ['Categories', `Categories${number(policy.categoryRules?.length)}`],
        'YouTube', ['Applied To', `Applied To${number(places)}`],
      ]} />
      <div className="max-w-5xl">
        {tab === 'Settings' && <SettingsTab key={policyId} policy={policy} policyId={policyId} map={map} mayEdit={mayEdit} />}
        {tab === 'Websites' && <PolicyWebsites key={policyId} policy={policy} policyId={policyId} map={map} />}
        {tab === 'Categories' && <CategoriesTab key={policyId} policy={policy} policyId={policyId} map={map} mayEdit={mayEdit} />}
        {tab === 'YouTube' && <YouTubeTab key={policyId} policy={policy} policyId={policyId} map={map} mayEdit={mayEdit} />}
        {tab === 'Applied To' && <AssignmentsTab key={policyId} policy={policy} policyId={policyId} map={map} mayEdit={mayEdit} />}
      </div>
    </div>
  );
}
