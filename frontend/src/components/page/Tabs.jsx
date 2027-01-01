// Up to five parts of one page. tabs: ['Name', …] or [[key, 'Name'], …].
export default function Tabs({ tabs, value, onChange }) {
  return (
    <div role="tablist" className="flex gap-6 border-b border-slate-200 mb-5 overflow-x-auto">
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
