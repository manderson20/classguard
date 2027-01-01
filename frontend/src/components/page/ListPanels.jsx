// A list on the left and what was chosen on the right, such as groups and their
// members. On a phone you see one of them at a time.
// items: [{ id, title, note, more }].
export default function ListPanels({ label, items, loading, empty, selected, onSelect, hint, back, children }) {
  return (
    <div className="grid lg:grid-cols-[20rem_1fr] gap-5 items-start">
      <div className={`card overflow-hidden ${selected ? 'max-lg:hidden' : ''}`}>
        {!items.length && <p className="p-6 text-center text-sm text-slate-500">{loading ? 'Loading…' : empty}</p>}
        <ul aria-label={label} className="divide-y divide-slate-100 lg:max-h-[70vh] lg:overflow-y-auto">
          {items.map(item => (
            <li key={item.id}>
              <button type="button" aria-current={selected === item.id || undefined} onClick={() => onSelect(item.id)}
                className={`block w-full text-left px-4 py-3 text-sm border-l-4 ${selected === item.id ? 'bg-primary-50 border-primary-600' : 'border-transparent hover:bg-slate-50'}`}>
                <span className="block font-semibold text-slate-900 break-words">{item.title}</span>
                {item.more}
                <span className="block text-slate-500">{item.note}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
      {selected ? (
        <div className="min-w-0">
          <button type="button" className="lg:hidden text-sm text-primary-700 hover:underline pointer-coarse:min-h-11 mb-2" onClick={() => onSelect(null)}>{back}</button>
          {children}
        </div>
      ) : items.length > 0 && <p className="card p-10 text-center text-sm text-slate-500 max-lg:hidden">{hint}</p>}
    </div>
  );
}
