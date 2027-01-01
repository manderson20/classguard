import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiPlay } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { endChoices, startDefaults } from '../../lib/classes';
import StartLessonModal from '../StartLessonModal';

const GROUPS = [['mine', 'My filters'], ['shared', 'Shared with me'], ['school', 'School filters']];
const OWN = 'own';

export function useFilters() {
  const { can } = useAuth();
  const { data = [] } = useQuery({ queryKey: ['teacher-scenes'], queryFn: () => api.get('/scenes'), enabled: can('my_filters.view') });
  return data;
}

// Starting a class, for the cards on My Classes and the panel on the class page.
export function useStartClass(cls) {
  const filters = useFilters();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [picked, setPicked] = useState({});
  const [listing, setListing] = useState(false);
  const choice = { ...startDefaults(cls, filters), ...picked };
  // The bell may have rung since it was chosen.
  if (!endChoices(cls).some(c => c.value === choice.ends)) choice.ends = 'open';
  const filter = filters.find(f => f.id === choice.filterId);

  const start = useMutation({
    mutationFn: body => api.post(`/classes/${cls.id}/lessons`, body),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['classes'] });
      qc.invalidateQueries({ queryKey: ['class', cls.id] });
      navigate(`/classes/${cls.id}/lesson`);
    },
  });
  return {
    filters, filter, choice, start, listing, setListing,
    set: change => setPicked(p => ({ ...p, ...change })),
    go: (name = '') => start.mutate({ name: name.trim() || null, ends: choice.ends, ...(filter ? { filter_id: filter.id } : { restriction_mode: 'monitor' }) }),
  };
}

export function EndsSelect({ cls, value, onChange, id, tight }) {
  return (
    <select id={id} className={`input ${tight ? '!px-2' : ''}`} value={value} onChange={e => onChange(e.target.value)}>
      {endChoices(cls).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
    </select>
  );
}

export function FilterSelect({ state, id, tight }) {
  return (
    <select id={id} className={`input ${tight ? '!px-2' : ''}`} value={state.choice.filterId}
      onChange={e => (e.target.value === OWN ? state.setListing(true) : state.set({ filterId: e.target.value }))}>
      <option value="">School filtering only</option>
      {GROUPS.map(([scope, label]) => {
        const some = state.filters.filter(f => f.scope === scope);
        return some.length > 0 && <optgroup key={scope} label={label}>{some.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</optgroup>;
      })}
      <option value={OWN}>List websites now…</option>
    </select>
  );
}

export function StartButton({ state, name, primary = false, label = 'Start Class' }) {
  return (
    <>
      <button type="button" disabled={state.start.isPending} onClick={() => state.go(name)} aria-label={label}
        className={`w-full justify-center ${primary ? 'btn-primary' : 'btn bg-white border border-primary-600 text-primary-700 hover:bg-primary-50'}`}>
        <Icon path={mdiPlay} size={0.7} />{state.start.isPending ? 'Starting…' : 'Start Class'}
      </button>
      {state.start.error && !state.listing && <p role="alert" className="text-sm text-rose-700 mt-2">{state.start.error.message}</p>}
      {state.listing && (
        <StartLessonModal startWith="own" loading={state.start.isPending} error={state.start.error}
          onClose={() => state.setListing(false)} onStart={body => state.start.mutate({ ...body, ends: state.choice.ends })} />
      )}
    </>
  );
}
