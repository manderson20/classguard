import Status from '../../../components/page/Status';

// What the Infosec IQ pages have in common.

export const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString() : '—');

// A number with an icon for how bad it is. Above the first limit is a warning, above the second is bad.
function Level({ value, limits: [some, many], children }) {
  if (value == null) return '—';
  return <Status kind={value > many ? 'bad' : value > some ? 'warn' : 'good'}>{children}</Status>;
}
export const Risk = ({ score }) => <Level value={score} limits={[30, 60]}>{score}</Level>;
export const ClickRate = ({ rate }) => <Level value={rate} limits={[10, 25]}>{percent(rate)}</Level>;
export const percent = n => (n == null ? '—' : `${Number(n).toFixed(1)}%`);

export function CampaignStatus({ status }) {
  if (!status) return '—';
  return <Status kind={status === 'active' || status === 'running' ? 'info' : 'off'}>{status.replace(/^./, c => c.toUpperCase())}</Status>;
}

export function Progress({ value }) {
  const pct = Math.min(100, Math.max(0, Math.round(value || 0)));
  return (
    <span className="flex items-center gap-2 min-w-28 max-w-60">
      <span className="flex-1 bg-slate-200 rounded-full h-1.5 overflow-hidden">
        <span className="block h-full rounded-full bg-primary-600" style={{ width: `${pct}%` }} />
      </span>
      <span className="w-10 text-right">{pct}%</span>
    </span>
  );
}

// A column heading that sorts the table.
export function SortHeader({ field, sort, order, onSort, children }) {
  const active = sort === field;
  return (
    <th aria-sort={active ? (order === 'asc' ? 'ascending' : 'descending') : undefined}>
      <button type="button" className="font-semibold hover:text-slate-900" onClick={() => onSort(field)}>
        {children}{active && (order === 'asc' ? ' ↑' : ' ↓')}
      </button>
    </th>
  );
}
