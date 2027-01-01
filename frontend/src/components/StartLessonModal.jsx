import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import api from '../lib/api';
import { toSite } from '../lib/filters';
import { useAuth } from '../contexts/AuthContext';
import Chips from './filters/Chips';
import { Kind } from './filters/FilterCard';

const GROUPS = [['mine', 'My filters'], ['shared', 'Shared with me'], ['school', 'School filters']];

function Choice({ on, pick, title, text, children }) {
  return (
    <div className={`rounded-xl border-2 ${on ? 'border-primary-600 bg-primary-50/50' : 'border-slate-200 hover:border-slate-300'}`}>
      <label className="flex items-start gap-3 p-3 cursor-pointer">
        <input type="radio" name="choice" checked={on} onChange={pick} className="mt-0.5" />
        <span>
          <span className="block text-sm font-semibold text-slate-800">{title}</span>
          <span className="block text-xs text-slate-500">{text}</span>
        </span>
      </label>
      {on && children && <div className="px-3 pb-3 space-y-3">{children}</div>}
    </div>
  );
}

// Start a class, or (with `initial`) change the filter of the one going on.
// onStart gets what the server takes: { filter_id } for a saved filter, or a
// restriction_mode (monitor, focus or block) with its list.
export default function StartLessonModal({ who = null, onStart, onClose, loading, error, initial = null, startWith = 'none' }) {
  const { can } = useAuth();
  const editing = !!initial;
  const was = initial?.restriction_mode || 'monitor';
  const [name, setName] = useState('');
  const [choice, setChoice] = useState(!editing ? startWith : was === 'monitor' ? 'none' : initial.filter_id ? 'saved' : 'own');
  const [filterId, setFilterId] = useState(initial?.filter_id || '');
  const [mode, setMode] = useState(was === 'block' ? 'block' : 'focus');
  const [sites, setSites] = useState((was === 'block' ? initial.blocked_domains : initial?.allowed_domains) || []);

  const mayUse = can('my_filters.view');
  const { data: filters = [] } = useQuery({ queryKey: ['teacher-scenes'], queryFn: () => api.get('/scenes'), enabled: mayUse });
  const filter = filters.find(f => f.id === filterId);

  const submit = (e) => {
    e.preventDefault();
    onStart({
      ...(!editing && { name: name.trim() || null }),
      ...(choice === 'none' ? { restriction_mode: 'monitor' }
        : choice === 'saved' ? { filter_id: filterId }
        : { restriction_mode: mode, [mode === 'block' ? 'blocked_domains' : 'allowed_domains']: sites }),
    });
  };
  const ready = choice === 'none' || (choice === 'saved' ? !!filter : mode === 'focus' || sites.length > 0);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div role="dialog" aria-modal="true" aria-label={editing ? 'Change filter' : 'Start Class'} className="bg-white rounded-2xl shadow-2xl w-full max-w-md max-h-[90vh] overflow-y-auto">
        <div className="px-6 py-5 border-b border-slate-100">
          <h2 className="text-lg font-bold text-slate-900">{editing ? 'Change Filter' : 'Start Class'}</h2>
          <p className="text-sm text-slate-500 mt-0.5">{who ? `Only for ${who}, until the class ends. Blocked Mac apps stay as they are.` : editing ? 'This changes the class right away.' : 'You can change the filter at any time during class.'}</p>
        </div>
        <form onSubmit={submit} className="px-6 py-5 space-y-3">
          <Choice on={choice === 'none'} pick={() => setChoice('none')} title="School filtering only" text="You see what students do. Nothing extra is blocked." />
          {mayUse && (
            <Choice on={choice === 'saved'} pick={() => setChoice('saved')} title="Use a filter" text="One of yours, one shared with you, or a school filter.">
              {filters.length === 0
                ? <p className="text-xs text-slate-600">You have no filters yet. Make one on <Link to="/filters" className="text-primary-700 underline">My Filters</Link>.</p>
                : (
                  <>
                    <select className="input" aria-label="Filter" value={filterId} onChange={e => setFilterId(e.target.value)}>
                      <option value="">Choose a filter</option>
                      {GROUPS.map(([scope, label]) => {
                        const some = filters.filter(f => f.scope === scope);
                        return some.length > 0 && <optgroup key={scope} label={label}>{some.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>;
                      })}
                    </select>
                    {filter && (
                      <p className="text-xs text-slate-600 flex items-center gap-2 flex-wrap">
                        <Kind kind={filter.kind} />
                        {(filter.kind === 'allow' ? filter.allowed_domains : [...filter.blocked_domains, ...filter.blocked_categories]).slice(0, 4).join(', ')}
                      </p>
                    )}
                  </>
                )}
            </Choice>
          )}
          <Choice on={choice === 'own'} pick={() => setChoice('own')} title="Just for this class" text="List websites now, without saving a filter.">
            <select className="input" aria-label="What the list does" value={mode} onChange={e => setMode(e.target.value)}>
              <option value="focus">Allow only these websites</option>
              <option value="block">Block these websites</option>
            </select>
            <Chips label="Websites" placeholder="Add a website…" clean={toSite} value={sites} onChange={setSites} />
            {mode === 'focus' && sites.length === 0 && <p className="text-xs text-amber-800">With no websites listed, students can’t open anything.</p>}
            {mode === 'focus' && <p className="text-xs text-slate-500">Sites your school blocks stay blocked, even if they are on this list.</p>}
          </Choice>
          {!editing && (
            <div className="pt-1">
              <label className="text-sm font-semibold text-slate-700" htmlFor="session-name">Session name <span className="font-normal text-slate-400">(optional)</span></label>
              <input id="session-name" className="input mt-1.5" maxLength={255} placeholder="Chapter 7 research" value={name} onChange={e => setName(e.target.value)} />
            </div>
          )}
          {error && <p role="alert" className="text-sm text-rose-700">{error.message}</p>}
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="btn-secondary flex-1 justify-center" disabled={loading}>Cancel</button>
            <button type="submit" className="btn-primary flex-1 justify-center" disabled={loading || !ready}>
              {loading ? (editing ? 'Changing…' : 'Starting…') : (editing ? 'Change Filter' : 'Start Class')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
