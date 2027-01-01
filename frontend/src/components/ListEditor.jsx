import { useState } from 'react';

// A list typed as one line with commas, such as servers or subnets. Show it
// once the values are loaded: it only reads them when it appears.
export default function ListEditor({ label, hint, values, onChange, placeholder }) {
  const [text, setText] = useState((values || []).join(', '));
  return (
    <label className="block text-xs font-medium text-slate-600">
      {label}
      {hint && <span className="block font-normal text-slate-500 mt-0.5">{hint}</span>}
      <input
        className="input mt-1"
        value={text}
        placeholder={placeholder}
        onChange={e => setText(e.target.value)}
        onBlur={() => onChange(text.split(',').map(s => s.trim()).filter(Boolean))}
      />
    </label>
  );
}
