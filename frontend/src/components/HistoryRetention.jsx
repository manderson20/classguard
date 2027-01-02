import KeepTime from './KeepTime';
import { formatBytes } from '../pages/admin/ha/parts';

// What the chosen time takes on the disk, from the busiest days so far.
function Space({ storage, days }) {
  if (!storage) return null;
  const { estimates, now_bytes: now, students, students_seen: seen, servers, restore_points: copies } = storage;
  const size = estimates?.[days];
  // History, and the copy of it in each restore point, on top of what is there now.
  const more  = size == null ? 0 : Math.max(0, size - now) * (1 + copies);
  const short = servers.filter(s => s.room_bytes < more);
  return (
    <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-700">
      <div className="font-medium text-slate-900">Disk Space</div>
      <dl className="mt-2 grid grid-cols-1 sm:grid-cols-3 gap-x-6 gap-y-3">
        <div><dt className="text-xs text-slate-500">History now</dt><dd className="font-medium">{formatBytes(now)}</dd></div>
        <div>
          <dt className="text-xs text-slate-500">{days === 0 ? 'Added every year, about' : 'With this choice, about'}</dt>
          <dd className="font-medium">{size == null ? 'Not known yet' : formatBytes(size)}</dd>
        </div>
        {servers.length > 0 && (
          <div>
            <dt className="text-xs text-slate-500">Room left on {servers.length === 1 ? 'the server' : 'each server'}</dt>
            {servers.map(s => <dd key={s.name} className="font-medium">{formatBytes(s.room_bytes)}{servers.length > 1 && <span className="font-normal text-slate-500"> {s.name}</span>}</dd>)}
          </div>
        )}
      </dl>
      <p className="text-xs text-slate-500 mt-3">
        {size == null
          ? 'An estimate shows after about a week of use.'
          : `Worked out from your busiest days of the last 90, when ClassHawk saw ${seen.toLocaleString()} of your ${students.toLocaleString()} students.${seen < students ? ' Expect more as more students use it.' : ''}`}
        {' '}Each of the {copies} automatic restore points holds a copy of the history too.
      </p>
      {short.length > 0 && (
        <p role="alert" className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 mt-3">
          {short.map(s => s.name).join(' and ')} may run out of room{days === 0 ? ' within a year' : ''}. With the restore points, this choice needs about {formatBytes(more)} more.
        </p>
      )}
    </div>
  );
}

// How long the pages opened in Chrome and the website lookups are kept.
export default function HistoryRetention() {
  return (
    <KeepTime path="history-retention" label="Keep Browsing History For" what="history is"
      hint="Covers the Browser History and DNS Logs pages, reports and exports of a student's history.">
      {(data, days) => (
        <>
          <p className="text-sm text-slate-600 mt-2">The monthly filtering reports for E-Rate stay for 10 years, whatever you choose here.</p>
          <Space storage={data.storage} days={days} />
        </>
      )}
    </KeepTime>
  );
}
