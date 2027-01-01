import { useEffect, useId } from 'react';

export default function Modal({ title, onClose, children, footer, wide = false }) {
  const id = useId();
  useEffect(() => {
    const close = e => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', close);
    return () => document.removeEventListener('keydown', close);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={id} className={`bg-white rounded-2xl shadow-2xl w-full ${{ full: 'max-w-4xl', true: 'max-w-2xl', false: 'max-w-lg' }[wide]} max-h-full flex flex-col`}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 id={id} className="font-semibold text-slate-900 text-lg">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-500 hover:text-slate-800 text-xl leading-none">✕</button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
        {footer && <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-2">{footer}</div>}
      </div>
    </div>
  );
}
