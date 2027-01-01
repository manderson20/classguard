import { Link } from 'react-router';

// A few numbers in one strip. items: [[label, number, { note, tone, to }], …].
export default function Numbers({ items }) {
  return (
    <div className={`grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-5 ${items.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
      {items.map(([label, value, { note, tone = 'text-slate-900', to } = {}]) => {
        const Part = to ? Link : 'div';
        return (
          <Part key={label} to={to} className={`bg-white px-4 py-3 max-lg:last:odd:col-span-2 ${to ? 'hover:bg-slate-50' : ''}`}>
            <span className="block text-sm text-slate-600">{label}</span>
            <span className={`block text-2xl font-bold ${tone}`}>{value?.toLocaleString() ?? '—'}</span>
            {note && <span className="block text-xs text-slate-500">{note}</span>}
          </Part>
        );
      })}
    </div>
  );
}
