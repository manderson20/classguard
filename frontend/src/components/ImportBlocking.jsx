import { Fragment, useState } from 'react';
import SiteLink from './SiteLink';
import { EMPTY, categoryBlocked, siteBlocked, reach } from '../lib/importBlocking';

const SELECT = 'border border-slate-300 rounded-lg px-2 py-1 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-primary-500';
const SHOWN = 50;
const n = v => v.toLocaleString();
const sites = v => `${n(v)} site${v === 1 ? '' : 's'}`;

function Choice({ value, blocked, none, label, onChange }) {
  return (
    <div className="flex items-center gap-2">
      <span className={`w-2 h-2 rounded-full shrink-0 ${blocked ? 'bg-red-600' : 'bg-green-600'}`} />
      <select className={SELECT} aria-label={label} value={value || ''} onChange={e => onChange(e.target.value)}>
        <option value="">{none}</option>
        <option value="block">Block</option>
        <option value="allow">Don’t Block</option>
      </select>
      <span className="sr-only">{blocked ? 'Will be blocked' : 'Will not be blocked'}</span>
    </div>
  );
}

function SiteRows({ rows, policies, choices, choose }) {
  const [search, setSearch] = useState('');
  const [limit, setLimit] = useState(SHOWN);
  const found = rows.filter(r => r.host.includes(search.trim().toLowerCase()));
  return (
    <>
      {rows.length > 10 && (
        <tr className="bg-slate-50"><td colSpan={policies.length + 1} className="pl-10 pr-4 py-2">
          <input className="input !w-56" placeholder="Search these sites" aria-label="Search these sites" value={search} onChange={e => setSearch(e.target.value)} />
        </td></tr>
      )}
      {found.slice(0, limit).map(r => (
        <tr key={r.host} className="bg-slate-50">
          <td className="pl-10 pr-4 py-1.5"><SiteLink host={r.host} /></td>
          {policies.map(p => (
            <td key={p.id} className="px-4 py-1.5">
              <Choice label={`${r.host} in ${p.name}`} value={choices[p.id]?.sites[r.host]} blocked={siteBlocked(p, r, choices)}
                none="Same as category" onChange={v => choose(p.id, 'sites', r.host, v)} />
            </td>
          ))}
        </tr>
      ))}
      {found.length > limit && (
        <tr className="bg-slate-50"><td colSpan={policies.length + 1} className="pl-10 pr-4 py-2">
          <button className="btn-secondary btn-sm" onClick={() => setLimit(l => l + SHOWN * 4)}>Show more ({n(found.length - limit)} left)</button>
        </td></tr>
      )}
    </>
  );
}

// Step 4 of the website list import. Every policy has its own choices, so a
// site can be blocked for students and stay open for staff.
export default function ImportBlocking({ rows, categories, policies, policyIds, choices, onChange, onBack, onNext }) {
  const [open, setOpen] = useState(null);
  const picked = policies.filter(p => policyIds.includes(p.id));
  const groups = categories.map(c => ({ ...c, rows: rows.filter(r => r.slug === c.slug) })).filter(c => c.rows.length)
    .sort((a, b) => b.rows.length - a.rows.length);

  const choose = (id, kind, key, value) => {
    const mine = choices[id] || EMPTY;
    const next = { ...mine[kind], [key]: value };
    if (!value) delete next[key];
    onChange({ policyIds, choices: { ...choices, [id]: { ...mine, [kind]: next } } });
  };
  const toggle = id => onChange({ choices, policyIds: policyIds.includes(id) ? policyIds.filter(x => x !== id) : [...policyIds, id] });

  // "Don't block" in one policy can't open a site that the network policy blocks.
  const network = policies.find(p => p.network);
  const networkBlocks = r => (network ? siteBlocked(network, r, choices) : categories.find(c => c.slug === r.slug)?.blocked_default);
  const stuck = picked.filter(p => !p.network).map(p => ({
    name: p.name,
    count: rows.filter(r => (choices[p.id]?.sites[r.host] || choices[p.id]?.categories[r.slug]) === 'allow' && networkBlocks(r)).length,
  })).filter(s => s.count);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-slate-600 max-w-3xl">
          Your {sites(rows.length)} have categories. Now decide which ones to really block, separately for each policy.
          Nothing is saved or blocked until you confirm in the last step.
          Only student accounts are filtered in Chrome. Staff are filtered only by the DNS Network Policy, so to block something for students and not staff, set it in a student policy.
        </p>
        <div className="flex gap-2 ml-auto">
          <button className="btn-secondary text-sm" onClick={onBack}>Back</button>
          <button className="btn-primary text-sm" onClick={onNext}>Continue</button>
        </div>
      </div>

      <fieldset>
        <legend className="font-semibold text-slate-800 mb-2">Which policies do you want to set?</legend>
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {policies.map(p => (
            <label key={p.id} className={`flex gap-3 rounded-lg border px-4 py-3 cursor-pointer ${policyIds.includes(p.id) ? 'border-primary-500 bg-primary-50' : 'border-slate-200 bg-white'}`}>
              <input type="checkbox" className="mt-1" checked={policyIds.includes(p.id)} onChange={() => toggle(p.id)} />
              <span className="min-w-0">
                <span className="block text-sm font-medium text-slate-800">{p.name}</span>
                <span className="block text-xs text-slate-600">{reach(p)}</span>
              </span>
            </label>
          ))}
        </div>
        {!policies.length && <p className="text-sm text-slate-500">There are no policies yet. You can still import the categories.</p>}
      </fieldset>

      {picked.some(p => p.default_action === 'block') && (
        <p className="text-sm text-slate-600">{picked.filter(p => p.default_action === 'block').map(p => p.name).join(' and ')} blocks every site that isn’t allowed, so “Don’t block” is the only choice that changes it.</p>
      )}
      {stuck.map(s => (
        <p key={s.name} role="status" className="bg-amber-50 border border-amber-200 text-amber-800 rounded-lg px-4 py-2.5 text-sm">
          {sites(s.count)} you won’t block in {s.name} will still be blocked on the school network,
          {network ? ` because ${network.name} covers every device there. Choose “Don’t block” for ${network.name} too to open ${s.count === 1 ? 'it' : 'them'}.` : ' because their category is blocked for everyone by default and no policy is set as the DNS Network Policy.'}
        </p>
      ))}

      {picked.length > 0 ? (
        <div className="card overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-left text-slate-600">
              <tr><th className="px-4 py-2">Category</th>{picked.map(p => <th key={p.id} className="px-4 py-2">{p.name}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {groups.map(g => (
                <Fragment key={g.slug}>
                  <tr>
                    <td className="px-4 py-2">
                      <button className="text-left font-medium text-slate-800 hover:underline" aria-expanded={open === g.slug} onClick={() => setOpen(o => (o === g.slug ? null : g.slug))}>
                        <span className="inline-block w-4 text-slate-500">{open === g.slug ? '▾' : '▸'}</span>{g.name}
                      </button>
                      <span className="text-slate-500 ml-2">{sites(g.rows.length)}</span>
                    </td>
                    {picked.map(p => (
                      <td key={p.id} className="px-4 py-2">
                        <Choice label={`${g.name} in ${p.name}`} value={choices[p.id]?.categories[g.slug]}
                          blocked={choices[p.id]?.categories[g.slug] !== 'allow' && categoryBlocked(p, g.slug, choices)}
                          none={p.blocked.includes(g.slug) ? 'No change (blocked now)' : 'No change (not blocked now)'}
                          onChange={v => choose(p.id, 'categories', g.slug, v)} />
                      </td>
                    ))}
                  </tr>
                  {open === g.slug && <SiteRows rows={g.rows} policies={picked} choices={choices} choose={choose} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      ) : policies.length > 0 && <p className="text-sm text-slate-500">Pick a policy above to set what it blocks, or continue to leave every policy as it is.</p>}

      <div className="text-sm text-slate-600 space-y-1">
        <p><strong>Block</strong> on a category blocks every site in it, including ones added later. Open a category to choose for a single site.</p>
        <p><strong>Don’t block</strong> opens only the sites in this list. The category’s other sites stay as they are, so opening one site never opens a whole category.</p>
        <p>A site a policy already allows stays open unless you choose <strong>Block</strong> for that site.</p>
      </div>
    </div>
  );
}
