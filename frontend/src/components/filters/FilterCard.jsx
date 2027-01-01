import { Icon } from '@mdi/react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { many, shortPage } from '../../lib/filters';

export function Kind({ kind }) {
  return <span className={`${kind === 'block' ? 'badge-red' : 'badge-green'} flex-shrink-0`}>{kind === 'block' ? 'Blocks these' : 'Allows only these'}</span>;
}

// actions: [[icon, label, onClick, danger?]]
export default function FilterCard({ filter: f, footer, actions = [] }) {
  const { data: options } = useQuery({
    queryKey: ['filter-options'], queryFn: () => api.get('/scenes/options'), staleTime: 300_000, enabled: f.blocked_categories.length > 0,
  });
  const items = f.kind === 'allow' ? f.allowed_domains
    : [...f.blocked_categories.map(slug => options?.categories.find(c => c.slug === slug)?.name || slug), ...f.blocked_domains];
  const extras = [
    f.open_urls.length ? `Opens ${f.open_urls.length === 1 ? shortPage(f.open_urls[0]) : many(f.open_urls.length, 'website')} when class starts` : null,
    f.max_tabs ? `${many(f.max_tabs, 'tab')} at most` : null,
    f.mac_apps.length ? `Blocks ${f.mac_apps.length === 1 ? f.mac_apps[0].name : many(f.mac_apps.length, 'Mac app')}` : null,
  ].filter(Boolean);
  return (
    <div className="card p-5 flex flex-col">
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-base font-bold text-slate-900 min-w-0 break-words">{f.name}</h2>
        <Kind kind={f.kind} />
      </div>
      <div className="flex flex-wrap gap-1.5 mt-3">
        {items.slice(0, 5).map(d => <span key={d} className="text-xs bg-slate-100 text-slate-700 rounded-full px-2.5 py-1">{d}</span>)}
        {items.length > 5 && <span className="text-xs bg-slate-100 text-slate-700 rounded-full px-2.5 py-1">+{items.length - 5} more</span>}
      </div>
      {extras.length > 0 && <p className="text-xs text-slate-500 mt-3">{extras.join('. ')}.</p>}
      <div className="flex-1" />
      {footer && <div className="flex items-center gap-1.5 text-xs text-slate-600 mt-3">{footer}</div>}
      {actions.length > 0 && (
        <div className="flex flex-wrap gap-x-5 gap-y-2 mt-4 pt-3 border-t border-slate-100 text-sm font-semibold">
          {actions.map(([icon, label, onClick, danger]) => (
            <button key={label} type="button" onClick={onClick} aria-label={`${label}: ${f.name}`}
              className={`flex items-center gap-1.5 hover:underline ${danger ? 'text-slate-500 hover:text-rose-700' : 'text-primary-700'}`}>
              <Icon path={icon} size={0.65} />{label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
