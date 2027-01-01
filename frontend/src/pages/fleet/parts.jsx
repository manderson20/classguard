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
