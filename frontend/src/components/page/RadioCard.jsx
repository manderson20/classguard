// One of a few choices, with what belongs to it under it once it is picked.
export default function RadioCard({ on, pick, title, text, children }) {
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
