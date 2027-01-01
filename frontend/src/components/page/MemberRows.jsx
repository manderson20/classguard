// The people in a group, with a button to take one out.
export default function MemberRows({ members, empty, mayEdit, busy, onRemove }) {
  if (!members.length) return <p className="py-6 text-center text-sm text-slate-500">{empty}</p>;
  return (
    <ul className="divide-y divide-slate-100 border-t border-slate-100 text-sm">
      {members.map(m => (
        <li key={m.id} className="flex items-center justify-between gap-3 py-2">
          <span className="min-w-0">
            <span className="block font-medium text-slate-900">{m.full_name || '—'}</span>
            <span className="block text-slate-500 break-all">{m.email}</span>
          </span>
          {mayEdit && (
            <button type="button" className="font-medium text-slate-600 hover:text-red-700 hover:underline pointer-coarse:min-h-11 px-2" disabled={busy}
              aria-label={`Remove ${m.full_name || m.email}`} onClick={() => onRemove(m.id)}>Remove</button>
          )}
        </li>
      ))}
    </ul>
  );
}
