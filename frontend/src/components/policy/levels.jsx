import { Icon as Mdi } from '@mdi/react';
import { mdiCheckCircleOutline, mdiCloseCircleOutline, mdiLockOutline } from '@mdi/js';

// Shared by the Policy Map and the policy editor. `data` is what the server's
// services/policyMap.js gives: every item names its level by its place in data.levels.

export const Icon = ({ path, size = 0.75, className = '' }) => <Mdi path={path} size={size} className={`flex-shrink-0 ${className}`} aria-hidden="true" />;
export const count = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
export const PLACES = { any: 'Everywhere', on_campus: 'At School', off_campus: 'Away From School' };
export const levelKind = ({ kind, target }) => ({ district: 'District', ou: target ? `OU ${target}` : 'This Policy', group: `Group ${target}`, student: 'This Student', network: 'All School Networks', subnet: `Network ${target}` }[kind]);

// How strict a setting is, as in the server's policyLevels.js.
const RANK = {
  mode: v => (v.mode === 'open' ? 0 : 1),
  default_action: v => (v.default_action === 'block' ? 1 : 0),
  youtube_restricted: v => ['off', 'moderate', 'strict'].indexOf(v.youtube_restricted),
  youtube_categories: v => (v.youtube_categories?.mode && v.youtube_categories.mode !== 'off' ? 1 : 0),
};
export const isLooser = (name, values, above) => {
  const rank = RANK[name] || (v => (Object.values(v)[0] ? 1 : 0));
  return !!above && rank(values) < rank(above);
};

export function Verdict({ blocked }) {
  return (
    <span className={`inline-flex items-center gap-1 text-sm font-medium ${blocked ? 'text-red-700' : 'text-green-700'}`}>
      <Icon path={blocked ? mdiCloseCircleOutline : mdiCheckCircleOutline} size={0.65} />{blocked ? 'Blocked' : 'Allowed'}
    </span>
  );
}

// "Set Here", or the level it comes from.
export function From({ data, at, final = false, none = 'No Level Blocks It' }) {
  if (at === null || at === undefined) return <span className="text-xs text-slate-600">{final ? 'Always Blocked' : none}</span>;
  if (data.start !== null && at >= data.start) return <span className="badge-blue text-xs">Set Here</span>;
  return (
    <span className="text-xs text-slate-600 break-words">
      {final && <span className="inline-block align-[-2px] mr-1"><Icon path={mdiLockOutline} size={0.55} /></span>}From {data.levels[at].name}
    </span>
  );
}

const Heading = ({ children }) => <h3 className="px-4 pt-3 pb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">{children}</h3>;
const SHOWN = 100;

function Rows({ title, rows, data, onMove }) {
  if (!rows.length) return null;
  return (
    <section>
      <Heading>{title}</Heading>
      <ul>
        {rows.slice(0, SHOWN).map(r => (
          <li key={r.key} className={`flex flex-wrap sm:flex-nowrap items-center gap-x-3 px-4 py-2 border-t border-slate-100 ${!data.district && data.start !== null && r.from >= data.start && r.from !== null ? 'bg-blue-50/60' : ''}`}>
            <span className="text-sm text-slate-800 max-sm:basis-full flex-1 min-w-0 break-words">{r.name}{r.note && <span className="block text-xs text-slate-600">{r.note}</span>}</span>
            <span className="w-24 flex-shrink-0">{r.blocked === undefined ? <span className="text-sm font-medium text-slate-800 break-words">{r.shown}</span> : <Verdict blocked={r.blocked} />}</span>
            <span className="w-36 flex-shrink-0">
              {!data.district ? <From data={data} at={r.from} final={r.final} /> : onMove && r.move ? <button className="text-sm text-primary-700 hover:underline pointer-coarse:min-h-11" onClick={() => onMove(r.move)}>Move Down</button> : r.always && <span className="text-xs text-slate-600">Always Blocked</span>}
            </span>
          </li>
        ))}
        {rows.length > SHOWN && <li className="px-4 py-2 border-t border-slate-100 text-xs text-slate-600">And {(rows.length - SHOWN).toLocaleString()} more</li>}
      </ul>
    </section>
  );
}

// What these levels give together. onlyHere leaves out what is inherited.
export function Result({ data, onlyHere = false, onMove }) {
  const keep = r => !onlyHere || (r.from !== null && data.start !== null && r.from >= data.start);
  const says = (above, blocked) => (above && above.blocked !== blocked && above.from !== null ? `${data.levels[above.from].name} ${above.blocked ? 'blocks' : 'allows'} it` : null);
  const categories = data.categories.filter(c => c.blocked || c.from !== null).map(c => ({
    key: c.slug, name: c.name, blocked: c.blocked, from: c.from, final: c.final, always: c.always && c.blocked, note: says(c.above, c.blocked), move: !c.always && c.blocked && { kind: 'category', value: c.slug, name: c.name },
  }));
  const sites = [
    ...data.sites.map(s => ({
      key: s.host, name: s.host, blocked: !s.allow, from: s.from, final: s.final, move: !s.allow && { kind: 'site', value: s.host, name: s.host },
      note: s.always ? 'District Allow List' : says(s.above && { blocked: !s.above.allow, from: s.above.from }, !s.allow),
    })),
    ...(data.bookmarks?.total ? [{ key: 'bookmarks', name: 'Google Managed Bookmarks', shown: count(data.bookmarks.total, 'website'), from: data.settings.find(x => x.name === 'managed_bookmarks')?.from ?? null, note: `From ${data.bookmarks.unit} in Google Admin` }] : []),
    ...data.pages.map(p => ({ key: `page ${p.pattern}`, name: p.pattern, blocked: !p.allow, from: p.from })),
  ];
  const lists = data.blocklists.filter(l => l.from !== null).map(l => ({ key: l.id, name: l.name, blocked: true, from: l.from, move: { kind: 'blocklist', value: l.id, name: l.name } }));
  const settings = data.settings.map(s => ({ key: s.name, name: s.label, shown: s.shown, from: s.from, note: s.looser ? `Looser Than ${data.levels[s.above.from].name} (${s.above.shown})` : null }));
  const groups = [['Categories', categories], ['Websites', sites], ['Blocklists', lists], ['Settings', settings]].map(([title, rows]) => [title, rows.filter(keep)]);
  if (groups.every(([, rows]) => !rows.length)) return <p className="px-4 pb-4 text-sm text-slate-600">{onlyHere ? 'Inherits Everything' : 'No Rules Yet'}</p>;
  return <div className="pb-2">{groups.map(([title, rows]) => <Rows key={title} title={title} rows={rows} data={data} onMove={onMove} />)}</div>;
}

// How many items are set at this level.
export const setHere = data => (data.start === null ? 0 : [data.categories, data.sites, data.pages, data.blocklists, data.settings]
  .reduce((n, list) => n + list.filter(r => r.from !== null && r.from >= data.start).length, 0));

// Inherit / Block / Allow, and Inherit / Set Here.
const TONE = { block: 'bg-red-600 text-white', allow: 'bg-green-700 text-white' };
export function Choice({ label, value, options, disabled, onChange }) {
  return (
    <span role="group" aria-label={label} className={`inline-flex rounded-lg border border-slate-300 overflow-hidden ${disabled ? 'opacity-60' : ''}`}>
      {options.map(([id, text]) => (
        <button key={id} type="button" aria-pressed={id === value} disabled={disabled} onClick={() => id !== value && onChange(id)}
          className={`px-3 py-1.5 text-xs font-medium border-l first:border-l-0 border-slate-300 ${id === value ? TONE[id] || 'bg-slate-700 text-white' : 'bg-white text-slate-700 enabled:hover:bg-slate-50'}`}>
          {text}
        </button>
      ))}
    </span>
  );
}
