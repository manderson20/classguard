import { Fragment, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiChevronDown, mdiChevronRight } from '@mdi/js';
import api from '../../lib/api';
import Avatar from '../../components/Avatar';
import EmptyRow from '../../components/page/EmptyRow';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';

function formatDuration(seconds) {
  const minutes = Math.round(seconds / 60);
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (h === 0) return `${m}m`;
  return m ? `${h}h ${m}m` : `${h}h`;
}

function UsageBar({ value, max }) {
  const pct = max ? Math.round((value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div className="h-full bg-primary-500 rounded-full" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-sm text-slate-700 w-16 text-right">{formatDuration(value)}</span>
    </div>
  );
}

function toLocalInput(date) {
  const d = new Date(date);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

// 'other' is time from before ClassGuard noted the type of device.
const DEVICES = { chromebook: 'Chromebook', mac: 'Mac', windows: 'Windows PC', linux: 'Linux PC', other: 'Type Not Known' };
const byDevice = (types = {}) => Object.entries(types).sort((a, b) => b[1] - a[1])
  .map(([type, seconds]) => `${DEVICES[type] || type} ${formatDuration(seconds)}`).join(' · ');

function Days({ studentId, query }) {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['screen-time-daily', studentId, query],
    queryFn:  () => api.get(`/screen-time/daily?student_id=${studentId}&${query}`),
  });
  if (isLoading) return <p className="text-xs text-slate-500">Loading…</p>;
  if (isError)   return <p className="text-xs text-red-600">The days couldn&apos;t be loaded.</p>;
  const max = Math.max(1, ...data.days.map(d => d.active_seconds));
  return (
    <ul className="space-y-2">
      {data.days.map(d => (
        <li key={d.day} className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="text-xs font-medium text-slate-600 w-28">
            {new Date(`${d.day}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })}
          </span>
          <div className="w-56"><UsageBar value={d.active_seconds} max={max} /></div>
          <span className="text-xs text-slate-500">{byDevice(d.device_types)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function ScreenTimePage() {
  const [open, setOpen] = useState(null);
  const [range, setRange] = useState({
    from: toLocalInput(Date.now() - 7 * 86400_000),
    to:   toLocalInput(Date.now()),
  });

  const query = `from=${new Date(range.from).toISOString()}&to=${new Date(range.to).toISOString()}`;
  const { data, isLoading } = useQuery({
    queryKey: ['screen-time-summary', range],
    queryFn:  () => api.get(`/screen-time/summary?${query}&limit=200`),
    refetchInterval: 60_000,
  });

  const students = data?.students ?? [];
  const max       = Math.max(1, ...students.map(s => s.active_seconds));
  const totalSecs = students.reduce((sum, s) => sum + s.active_seconds, 0);
  const avgSecs   = students.length ? Math.round(totalSecs / students.length) : 0;
  const heaviest  = students[0];

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Screen Time">
        How long each student used Chromebooks, Macs and Chrome on PCs. Time on two devices at once counts once.
        Nothing is limited from this page.
      </PageHeader>

      <div className="flex flex-wrap items-end gap-3 mb-5">
        {[['from', 'From'], ['to', 'To']].map(([key, name]) => (
          <label key={key} className="max-sm:w-full">
            <span className="label">{name}</span>
            <input type="datetime-local" className="input sm:w-56!" value={range[key]}
              onChange={e => e.target.value && setRange(r => ({ ...r, [key]: e.target.value }))} />
          </label>
        ))}
      </div>

      <Numbers items={[
        ['Students with Activity', students.length, { note: 'in this range' }],
        ['Average Active Time', formatDuration(avgSecs), { note: 'per student' }],
        ['Heaviest User', heaviest ? formatDuration(heaviest.active_seconds) : '—', { note: heaviest?.full_name }],
      ]} />

      <h2 className="text-lg font-bold text-slate-900 mb-4">Active Time by Student</h2>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>Student</th><th>OU</th><th className="w-96">Active Time</th></tr>
          </thead>
          <tbody>
            {!students.length && <EmptyRow loading={isLoading} columns={3}>No screen-time data in this range yet.</EmptyRow>}
            {students.map(s => (
              <Fragment key={s.id}>
                <tr className="cursor-pointer" onClick={() => setOpen(open === s.id ? null : s.id)}>
                  <td>
                    <div className="flex items-center gap-3">
                      <Icon path={open === s.id ? mdiChevronDown : mdiChevronRight} size={0.8} className="text-slate-500 flex-shrink-0 -mr-1" />
                      <Avatar name={s.full_name} email={s.email} />
                      <div className="min-w-0">
                        <button type="button" aria-expanded={open === s.id} className="font-medium text-slate-900 hover:underline text-left">
                          {s.full_name || s.email}
                        </button>
                        <div className="text-xs text-slate-500 break-all">{s.email}</div>
                      </div>
                    </div>
                  </td>
                  <td data-label="OU" className="text-slate-500 truncate max-w-64" title={s.google_ou}>{s.google_ou || '—'}</td>
                  <td>
                    <UsageBar value={s.active_seconds} max={max} />
                    <div className="text-xs text-slate-500 mt-1">{byDevice(s.device_types)}</div>
                  </td>
                </tr>
                {open === s.id && <tr className="bg-slate-50"><td colSpan={3}><Days studentId={s.id} query={query} /></td></tr>}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
