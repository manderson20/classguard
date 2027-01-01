import { Link } from 'react-router';
import Status from '../../components/page/Status';

// What the Device Fleet pages have in common.

export const SOURCE_LABEL = { google_admin: 'Google', mosyle: 'Mosyle', snipeit: 'Snipe-IT' };

export const fmtDate = iso => (iso ? new Date(iso).toLocaleDateString() : '—');

const AUP = { expired: ['bad', 'Expired'], expiring: ['warn', 'Expiring Soon'], ok: ['good', 'Current'], unknown: ['off', 'Unknown'] };

export function AupStatus({ status }) {
  const [kind, text] = AUP[status] || AUP.unknown;
  return <Status kind={kind}>{text}</Status>;
}

// A device's name with its serial number below.
export function DeviceName({ device, children }) {
  return (
    <>
      <span className="font-semibold text-slate-900 break-words">{device.deviceName || device.serialNumber || '—'}</span>
      {device.deviceName && device.serialNumber && <span className="block font-mono text-xs text-slate-500">{device.serialNumber}</span>}
      {children}
    </>
  );
}

// The row that stands in for a table's lines while it loads or has none.
export function EmptyRow({ loading, columns, children }) {
  return <tr><td colSpan={columns} className="py-8! text-center! text-slate-500">{loading ? 'Loading…' : children}</td></tr>;
}

// A few numbers in one strip. items: [[label, number, { note, tone, to }], …].
export function Numbers({ items }) {
  return (
    <div className={`grid grid-cols-2 gap-px bg-slate-200 border border-slate-200 rounded-xl shadow-sm overflow-hidden mb-5 ${items.length === 3 ? 'lg:grid-cols-3' : 'lg:grid-cols-4'}`}>
      {items.map(([label, value, { note, tone = 'text-slate-900', to } = {}]) => {
        const Part = to ? Link : 'div';
        return (
          <Part key={label} to={to} className={`bg-white px-4 py-3 max-lg:last:odd:col-span-2 ${to ? 'hover:bg-slate-50' : ''}`}>
            <span className="block text-sm text-slate-600">{label}</span>
            <span className={`block text-2xl font-bold ${tone}`}>{value?.toLocaleString() ?? '—'}</span>
            {note && <span className="block text-xs text-slate-500">{note}</span>}
          </Part>
        );
      })}
    </div>
  );
}
