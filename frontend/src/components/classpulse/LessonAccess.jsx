import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { toSite } from '../../lib/filters';
import { NAMES } from '../../lib/lessonAccess';
import { useAuth } from '../../contexts/AuthContext';
import Chips from '../filters/Chips';
import RadioCard from '../page/RadioCard';

// What students can do besides the lesson. inClass: websites come from the class's
// filter, so they need one that is in session.
export default function LessonAccess({ value, onChange, inClass }) {
  const { can } = useAuth();
  const { data: all = [] } = useQuery({ queryKey: ['teacher-scenes'], queryFn: () => api.get('/scenes'), enabled: can('my_filters.view') });
  const filters = all.filter(f => f.kind === 'allow');
  const filter = filters.find(f => f.id === value.filter_id);
  const card = access => ({ on: value.access === access, pick: () => onChange({ ...value, access }), title: NAMES[access] });

  return (
    <fieldset className="space-y-2">
      <legend className="label">Students Can Use</legend>
      <RadioCard {...card('lesson')} text="Everything else in Chrome is locked." />
      {inClass && (
        <RadioCard {...card('websites')} text="For a textbook or notes, until the lesson is over.">
          {filters.length > 0 && (
            <select className="input" aria-label="Websites" value={filter ? filter.id : ''} onChange={e => onChange({ ...value, filter_id: e.target.value })}>
              <option value="">List Websites Now</option>
              {filters.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
            </select>
          )}
          {filter
            ? <p className="text-xs text-slate-600 break-words">{filter.allowed_domains.slice(0, 6).join(', ')}{filter.allowed_domains.length > 6 && ` and ${filter.allowed_domains.length - 6} more`}</p>
            : <Chips label="Websites" placeholder="docs.google.com" clean={toSite} value={value.websites} onChange={websites => onChange({ ...value, filter_id: '', websites })} />}
        </RadioCard>
      )}
      <RadioCard {...card('tab')} text={inClass ? 'Other tabs stay open, with the class’s filter.' : 'Other tabs stay open.'} />
      {value.access !== 'tab' && <p className="text-sm text-slate-600">This works in Chrome. ClassGuard can’t keep an iPad on the lesson.</p>}
    </fieldset>
  );
}
