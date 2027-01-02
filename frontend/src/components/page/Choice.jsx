// One of a few choices, such as All, Pending, Approved.
// options: [[value, 'Label'], …].
export default function Choice({ label, options, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="inline-flex max-md:flex-wrap max-w-full overflow-x-auto bg-white border border-slate-300 rounded-lg p-0.5">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={`px-3 py-1.5 rounded-md text-sm font-medium whitespace-nowrap
            ${value === key ? 'bg-primary-600 text-white' : 'text-slate-700 hover:bg-slate-100'}`}>
          {text}
        </button>
      ))}
    </div>
  );
}
