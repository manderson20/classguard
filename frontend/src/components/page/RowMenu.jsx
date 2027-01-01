import { useId, useRef } from 'react';
import { Icon } from '@mdi/react';
import { mdiChevronDown, mdiDotsHorizontal } from '@mdi/js';

// What you can do with a table row, behind a "⋯" button.
// items: [{ label, onClick, danger, disabled }], and empty entries are left out.
// Put the one that deletes last, with danger. It is a popover, so a table that
// scrolls doesn't cut it off, and a click elsewhere or Escape closes it. With
// text, it is a normal button with that text instead.
export default function RowMenu({ label, text, items }) {
  const id = useId();
  const button = useRef(null);
  const list = useRef(null);
  const shown = items.filter(Boolean);
  if (!shown.length) return null;

  const place = e => {
    if (e.newState !== 'open') return;
    const at = button.current.getBoundingClientRect();
    const { offsetHeight: height, offsetWidth: width } = list.current;
    const below = at.bottom + 4 + height <= window.innerHeight;
    list.current.style.top = `${Math.max(8, below ? at.bottom + 4 : at.top - 4 - height)}px`;
    list.current.style.left = `${Math.max(8, at.right - width)}px`;
    const close = () => list.current?.hidePopover();
    window.addEventListener('scroll', close, { capture: true, once: true });
  };

  return (
    <>
      {text ? (
        <button ref={button} type="button" popoverTarget={id} className="btn-secondary">
          {text}<Icon path={mdiChevronDown} size={0.7} className="-mr-1" />
        </button>
      ) : (
        <button ref={button} type="button" popoverTarget={id} aria-label={`Actions for ${label}`} title="Actions"
          className="p-1.5 -my-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 align-middle">
          <Icon path={mdiDotsHorizontal} size={0.85} />
        </button>
      )}
      <div ref={list} id={id} popover="auto" onToggle={place}
        className="fixed m-0 inset-auto min-w-40 bg-white border border-slate-200 rounded-xl shadow-xl p-1.5 text-sm text-left">
        {shown.map((item, i) => (
          <button key={item.label} type="button" disabled={item.disabled}
            onClick={() => { list.current.hidePopover(); item.onClick(); }}
            className={`block w-full text-left px-3 py-2 rounded-lg whitespace-nowrap disabled:opacity-40
              ${item.danger ? `text-red-700 hover:bg-red-50 ${i && !shown[i - 1].danger ? 'mt-3 relative before:absolute before:inset-x-0 before:-top-1.5 before:border-t before:border-slate-200' : ''}` : 'text-slate-800 hover:bg-slate-100'}`}>
            {item.label}
          </button>
        ))}
      </div>
    </>
  );
}
