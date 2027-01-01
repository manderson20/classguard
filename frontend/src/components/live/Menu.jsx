import { useEffect, useRef, useState } from 'react';

// A button with a list of actions. items: [{ label, onClick, disabled, note }],
// and empty entries are left out. A note says why an action is grayed out.
export default function Menu({ label, children, className = '', items, align = 'right' }) {
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const away = e => !box.current?.contains(e.target) && setOpen(false);
    const esc = e => { if (e.key === 'Escape') { setOpen(false); box.current?.querySelector('button')?.focus(); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button type="button" className={className} aria-label={label} title={label} aria-expanded={open} onClick={() => setOpen(v => !v)}>{children}</button>
      {open && (
        <ul className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-full mt-1 z-30 w-56 bg-white border border-slate-200 rounded-xl shadow-xl p-1.5 text-sm`}>
          {items.filter(Boolean).map(i => (
            <li key={i.label}>
              <button type="button" disabled={i.disabled} onClick={() => { setOpen(false); i.onClick(); }}
                className="w-full text-left px-3 py-2 rounded-lg text-slate-800 hover:bg-slate-100 disabled:text-slate-400 disabled:hover:bg-transparent">{i.label}{i.note && <span className="block text-xs text-slate-500">{i.note}</span>}</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
