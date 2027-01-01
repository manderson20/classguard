import { useEffect, useId, useRef, useState } from 'react';
import { onAsk } from '../../lib/ask';

// One per site, in App. A native dialog, so it lies over any other window and
// keeps the keyboard inside.
export default function AskWindow() {
  const id = useId();
  const dialog = useRef(null);
  const [question, setQuestion] = useState(null);
  useEffect(() => onAsk(setQuestion), []);
  useEffect(() => { if (question) dialog.current.showModal(); }, [question]);
  if (!question) return null;

  const { title, text, action, danger, only, resolve } = question;
  const answer = yes => { setQuestion(null); resolve(yes); };
  return (
    <dialog ref={dialog} aria-labelledby={id} onCancel={e => { e.preventDefault(); answer(false); }}
      onKeyDown={e => e.stopPropagation()} // Escape must not close the window below, too
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-2xl shadow-2xl p-6 backdrop:bg-black/40">
      <h2 id={id} className="text-lg font-semibold text-slate-900">{title}</h2>
      {text && <p className="text-sm text-slate-600 mt-2 whitespace-pre-line">{text}</p>}
      <div className="flex justify-end gap-2 mt-6">
        {!only && <button type="button" autoFocus className="btn-secondary" onClick={() => answer(false)}>Cancel</button>}
        <button type="button" autoFocus={only} className={danger ? 'btn-danger' : 'btn-primary'} onClick={() => answer(true)}>{action}</button>
      </div>
    </dialog>
  );
}
