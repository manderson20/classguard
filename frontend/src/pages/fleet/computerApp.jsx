// What the Mac App and Windows & Linux App pages share.

export function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hrs = Math.round(mins / 60);
  return hrs < 48 ? `${hrs} h ago` : `${Math.round(hrs / 24)} days ago`;
}

export const isOlder = (a, b) => a.localeCompare(b, 'en', { numeric: true }) < 0;

// A checkbox with a name and a line about it.
export function Check({ title, children, ...input }) {
  return (
    <label className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <input type="checkbox" className="mt-1" {...input} />
      <span>
        <span className="block text-sm font-medium text-slate-900">{title}</span>
        <span className="block text-sm text-slate-500">{children}</span>
      </span>
    </label>
  );
}

// Save, and how it went.
export function SaveRow({ save, disabled }) {
  return (
    <>
      {save.isError && <p className="text-sm text-red-600" role="alert">{save.error.message}</p>}
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={disabled || save.isPending}>{save.isPending ? 'Saving…' : 'Save'}</button>
        {save.isSuccess && <span className="text-sm text-green-700" role="status">Saved</span>}
      </div>
    </>
  );
}
