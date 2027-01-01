import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import Choice from '../../components/page/Choice';
import PageHeader from '../../components/page/PageHeader';
import Status from '../../components/page/Status';
import EmptyRow from '../../components/page/EmptyRow';

// Keys from backend/src/services/deviceProtection.js. help: what to do about it.
const REASONS = {
  never_seen:       { label: 'ClassGuard Never Seen',  kind: 'bad',  help: 'Students use it, but the extension never checked in. See whether Google Admin installs it for this student.' },
  no_app:           { label: 'No ClassGuard App',      kind: 'bad',  help: 'Push the ClassGuard profile and app to it with Mosyle.' },
  stopped:          { label: 'Stopped Checking In',    kind: 'bad',  help: 'The device is in use, but ClassGuard no longer hears from it.' },
  site_filter:      { label: 'Website Filter Off',     kind: 'bad',  help: 'Websites aren’t filtered outside Chrome on this Mac. See Mac App for the reason it gives.' },
  screen_recording: { label: 'Screen Recording Off',   kind: 'warn', help: 'Teachers can’t see this screen until the student turns it on.' },
  location:         { label: 'Location Off',           kind: 'warn', help: 'This Mac can’t be found when it goes missing.' },
  old_version:      { label: 'Old Version',            kind: 'warn', help: 'It updates by itself when it’s online. Restart it if this stays.' },
  idle:             { label: 'Not Used Lately',        kind: 'off',  help: 'Nobody saw it, so it’s probably in a drawer or in repair.' },
};
const KINDS = { chromebook: 'Chromebook', mac: 'Mac' };
const IDLE_CHOICES = [7, 14, 30, 60];
const SHOWN = 200;

const date = iso => (iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never');

function Summary({ title, totals, active, onClick }) {
  const { students, problems, idle, waiting, staff } = totals;
  const working = students - problems - idle - waiting;
  return (
    <button type="button" className={`card p-4 sm:p-5 text-left w-full hover:border-primary-600 ${active ? 'border-primary-600! ring-1 ring-primary-600' : ''}`} aria-pressed={active} onClick={onClick}>
      <span className="block text-sm font-semibold text-slate-700">{title}</span>
      <span className={`block text-3xl font-bold mt-1 ${problems ? 'text-red-700' : 'text-slate-900'}`}>{problems.toLocaleString()} <span className="text-sm font-normal text-slate-600">in use with a ClassGuard problem</span></span>
      <span className="block text-xs text-slate-500 mt-2">
        {working.toLocaleString()} working{idle > 0 && `, ${idle.toLocaleString()} not used lately`}{waiting > 0 && `, ${waiting.toLocaleString()} not checked yet`}.
        {' '}{staff.toLocaleString()} of staff left out.
      </span>
    </button>
  );
}

function Devices({ devices, unknown, mayOpen }) {
  const [all, setAll] = useState(false);
  const shown = all ? devices : devices.slice(0, SHOWN);
  return (
    <>
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>{['Device', unknown ? 'Last Signed In' : 'Student', 'What’s Wrong', 'Last Used', 'ClassGuard Last Heard'].map(h => <th key={h}>{h}</th>)}</tr>
          </thead>
          <tbody className="align-top">
          {devices.length === 0 && <EmptyRow columns={5}>{unknown ? 'Every device has a known owner.' : 'Nothing found here.'}</EmptyRow>}
            {shown.map(d => (
              <tr key={`${d.kind}-${d.id}`}>
                <td>
                  <span className="font-semibold text-slate-900">{d.name || d.serial}</span>
                  <span className="block text-xs text-slate-500">{[KINDS[d.kind], d.model, d.serial !== d.name && d.serial].filter(Boolean).join(' · ')}</span>
                </td>
                <td>
                  {d.user_id && mayOpen ? <Link className="text-primary-700 hover:underline" to={`/admin/users/${d.user_id}`}>{d.person}</Link> : d.person || 'Not known'}
                  {d.schools.length > 0 && <span className="block text-xs text-slate-500">{d.schools.join(', ')}</span>}
                </td>
                <td>
                  {d.reasons.length === 0 ? <Status kind="off">Nothing Found</Status> : d.reasons.map(r => (
                    <span key={r} className="block mb-1.5 last:mb-0">
                      <Status kind={REASONS[r].kind}>{REASONS[r].label}{r === 'old_version' && d.version && ` (${d.version})`}</Status>
                      <span className="block text-xs text-slate-500 max-w-sm">{REASONS[r].help}</span>
                    </span>
                  ))}
                </td>
                <td data-label="Last Used" className="whitespace-nowrap">{date(d.used_at)}</td>
                <td data-label="Last Heard" className="whitespace-nowrap">{date(d.seen_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {shown.length < devices.length && (
        <button type="button" className="btn-secondary mt-4 mx-auto flex" onClick={() => setAll(true)}>Show All {devices.length.toLocaleString()}</button>
      )}
    </>
  );
}

export default function FleetUnprotected() {
  const { can } = useAuth();
  const [idleDays, setIdleDays] = useState(14);
  const [kind, setKind]     = useState('');
  const [reason, setReason] = useState('');
  const [school, setSchool] = useState('');
  const [search, setSearch] = useState('');
  const { data, error } = useQuery({
    queryKey: ['device-protection', idleDays],
    queryFn:  () => api.get(`/device-protection?idle_days=${idleDays}`),
    placeholderData: old => old,
  });

  const words = search.trim().toLowerCase();
  const matches = d => (!kind || d.kind === kind) && (!school || d.schools.includes(school))
    && (!words || [d.name, d.serial, d.person, d.model].some(v => v?.toLowerCase().includes(words)));
  const found   = (data?.devices || []).filter(matches);
  const unknown = (data?.unknown || []).filter(matches);
  const counts  = Object.keys(REASONS).map(key => [key, found.filter(d => d.reasons.includes(key)).length]).filter(([key, n]) => n || key === reason);
  const shown   = reason === 'unknown' ? unknown : reason ? found.filter(d => d.reasons.includes(reason)) : found.filter(d => !d.reasons.includes('idle'));
  const schools = [...new Set([...(data?.devices || []), ...(data?.unknown || [])].flatMap(d => d.schools))].sort();
  const choices = [
    ['', 'All Problems', found.filter(d => !d.reasons.includes('idle')).length],
    ...counts.map(([key, n]) => [key, REASONS[key].label, n]),
    ...(unknown.length > 0 || reason === 'unknown' ? [['unknown', 'Owner Not Known', unknown.length]] : []),
  ].map(([key, label, n]) => [key, `${label} (${n.toLocaleString()})`]);

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Unprotected Devices">
        Student Chromebooks and Macs that are in use while ClassGuard isn’t working on them. Devices of staff are left out.
      </PageHeader>

      {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Loading…</p>}
      {data && (
        <>
          <div className="grid sm:grid-cols-2 gap-4 mb-4">
            {[['chromebook', 'Chromebooks'], ['mac', 'Macs']].map(([key, title]) => (
              <Summary key={key} title={title} totals={data[key]} active={kind === key} onClick={() => setKind(kind === key ? '' : key)} />
            ))}
          </div>
          <div className="space-y-1 mb-5 text-sm text-slate-600">
            {data.passive && <p>Passive Mode is on, so ClassGuard blocks nothing on any device right now. This page shows whether it’s working.</p>}
            {data.chromebook.waiting > 0 && (
              <p>{data.chromebooks_from
                ? `Chromebooks that haven’t reported are checked from ${date(data.chromebooks_from)}, once they’ve been used after that day.`
                : 'No Chromebook has reported yet. They start once the ClassGuard extension has updated to 0.0.44 or later.'}</p>
            )}
            {!data.site_filter && data.mac.students > 0 && <p>The website filter for every app is off for all Macs, so this page doesn’t check it. You can turn it on under Mac App.</p>}
          </div>

          <div className="flex flex-wrap items-center gap-2 sm:gap-3 mb-4">
            <Choice label="Kind of problem" options={choices} value={reason} onChange={setReason} />
            <input className="input sm:w-64!" type="search" aria-label="Search name, student or serial number" placeholder="Search Name, Student or Serial" value={search} onChange={e => setSearch(e.target.value)} />
            {schools.length > 1 && (
              <select className="input sm:w-44!" aria-label="School" value={school} onChange={e => setSchool(e.target.value)}>
                <option value="">All Schools</option>
                {schools.map(s => <option key={s}>{s}</option>)}
              </select>
            )}
            <label className="text-sm text-slate-600 flex items-center gap-2 whitespace-nowrap">
              Not Used Lately Means
              <select className="input w-auto!" value={idleDays} onChange={e => setIdleDays(Number(e.target.value))}>
                {IDLE_CHOICES.map(d => <option key={d} value={d}>{d} Days</option>)}
              </select>
            </label>
          </div>
          {reason === 'unknown' && <p className="text-sm text-slate-600 mb-3">ClassGuard can’t tell whether a student uses these. Assign them in Mosyle or Google Admin.</p>}
          <Devices key={`${reason}-${kind}`} devices={shown} unknown={reason === 'unknown'} mayOpen={can('users.view')} />
        </>
      )}
    </div>
  );
}
