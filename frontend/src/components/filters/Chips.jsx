import { useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiClose } from '@mdi/js';

// A list you add to by typing or pasting. Several at once work too, one per
// line or with commas between them.
export default function Chips({ label, value, onChange, clean, show = v => v, placeholder, marked = [], markedText }) {
  const [text, setText] = useState('');

  const add = (raw) => {
    const next = raw.split(/[\s,]+/).filter(Boolean).map(clean).filter(Boolean);
    if (next.length) onChange([...new Set([...value, ...next])]);
    setText('');
  };

  return (
    <div className="border border-slate-300 rounded-lg p-2 flex flex-wrap gap-1.5 bg-white focus-within:ring-2 focus-within:ring-primary-500">
      {value.map(v => (
        <span key={v} title={marked.includes(v) ? markedText : undefined}
          className={`text-sm rounded-md pl-2.5 pr-1 py-1 flex items-center gap-1 max-w-full ${marked.includes(v) ? 'bg-amber-100 text-amber-900' : 'bg-slate-100 text-slate-800'}`}>
          <span className="truncate">{show(v)}</span>
          <button type="button" aria-label={`Remove ${show(v)}`} onClick={() => onChange(value.filter(x => x !== v))} className="text-slate-400 hover:text-rose-600 p-0.5 pointer-coarse:p-3">
            <Icon path={mdiClose} size={0.5} />
          </button>
        </span>
      ))}
      <input
        aria-label={label} className="flex-1 min-w-[10rem] text-sm px-1 py-1 pointer-coarse:py-2 outline-none bg-transparent placeholder:text-slate-400"
        placeholder={placeholder} value={text}
        onChange={e => (/[\s,]/.test(e.target.value) ? add(e.target.value) : setText(e.target.value))}
        onPaste={(e) => { e.preventDefault(); add(text + e.clipboardData.getData('text')); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); add(text); }
          if (e.key === 'Backspace' && !text && value.length) onChange(value.slice(0, -1));
        }}
        onBlur={() => add(text)}
      />
    </div>
  );
}
