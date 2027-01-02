export const ROLE_LABEL = { primary: 'Primary', standby: 'Standby', replica: 'Read Replica' };

export function Field({ label, hint, children }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-slate-700">
      {label}{children}
      {hint && <span className="text-xs text-slate-500 font-normal">{hint}</span>}
    </label>
  );
}

export const Failed = ({ error }) => error && <p role="alert" className="text-sm text-red-700">{error.message || error}</p>;

// Only super admins change anything here. Others see the values, without the buttons.
export const Form = ({ may, children }) => <fieldset disabled={!may} className="card p-5 min-w-0 flex flex-col gap-5">{children}</fieldset>;

export function formatBytes(n) {
  if (n == null) return 'Unknown';
  if (n === 0) return 'None';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(1)} GB`;
}

export const daysUntil = date => (date ? Math.round((new Date(date) - Date.now()) / 86_400_000) : null);
