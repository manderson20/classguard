import { useEffect, useRef } from 'react';

// Up to five parts of one page. tabs: ['Name', …] or [[key, 'Name'], …].
export default function Tabs({ tabs, value, onChange }) {
  const row = useRef(null);
  // On a phone the chosen one can be out of view. Only the row may move, not the page.
  useEffect(() => {
    const at = row.current.querySelector('[aria-selected=true]');
    if (at) row.current.scrollLeft = at.offsetLeft - row.current.offsetLeft - 24;
  }, [value]);
  return (
    <div ref={row} role="tablist" className="flex gap-6 border-b border-slate-200 mb-5 overflow-x-auto">
      {tabs.map(t => (Array.isArray(t) ? t : [t, t])).map(([key, text]) => (
        <button key={key} type="button" role="tab" aria-selected={value === key} onClick={() => onChange(key)}
          className={`pb-2.5 text-sm font-semibold border-b-2 whitespace-nowrap
            ${value === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}
