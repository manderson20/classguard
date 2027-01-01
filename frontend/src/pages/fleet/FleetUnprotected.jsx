import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon as MdiIcon } from '@mdi/react';
import { mdiShieldAlertOutline } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

// Keys from backend/src/services/deviceProtection.js. help: what to do about it.
const REASONS = {
  never_seen:       { label: 'ClassGuard never seen',  style: 'badge-red',    help: 'Students use it, but the extension never checked in. See whether Google Admin installs it for this student.' },
  no_app:           { label: 'No ClassGuard app',      style: 'badge-red',    help: 'Push the ClassGuard profile and app to it with Mosyle.' },
  stopped:          { label: 'Stopped checking in',    style: 'badge-red',    help: 'The device is in use, but ClassGuard no longer hears from it.' },
  site_filter:      { label: 'Website filter off',     style: 'badge-red',    help: 'Websites aren’t filtered outside Chrome on this Mac. See Mac App for the reason it gives.' },
  screen_recording: { label: 'Screen Recording off',   style: 'badge-yellow', help: 'Teachers can’t see this screen until the student turns it on.' },
  location:         { label: 'Location off',           style: 'badge-yellow', help: 'This Mac can’t be found when it goes missing.' },
  old_version:      { label: 'Old version',            style: 'badge-yellow', help: 'It updates by itself when it’s online. Restart it if this stays.' },
  idle:             { label: 'Not used lately',        style: 'badge-slate',  help: 'Nobody saw it, so it’s probably in a drawer or in repair.' },
};
const KINDS = { chromebook: 'Chromebook', mac: 'Mac' };
const IDLE_CHOICES = [7, 14, 30, 60];
const SHOWN = 200;

const date = iso => (iso ? new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) : 'Never');

function Summary({ title, totals, active, onClick }) {
  const { students, problems, idle, waiting, staff } = totals;
  const working = students - problems - idle - waiting;
  return (
    <button className={`card p-5 text-left w-full border-2 ${active ? 'border-primary-600' : 'border-transparent'}`} aria-pressed={active} onClick={onClick}>
      <span className="block text-sm font-semibold text-slate-700">{title}</span>
      <span className={`block text-3xl font-bold mt-1 ${problems ? 'text-red-700' : 'text-slate-900'}`}>{problems.toLocaleString()}</span>
      <span className="block text-sm text-slate-600">in use with a ClassGuard problem</span>
      <span className="block text-xs text-slate-500 mt-2">
        {working.toLocaleString()} working{idle > 0 && `, ${idle.toLocaleString()} not used lately`}{waiting > 0 && `, ${waiting.toLocaleString()} not checked yet`}.
        {' '}{staff.toLocaleString()} of staff left out.
      </span>
    </button>
  );
}

function Devices({ devices, unknown, mayOpen }) {
  const [all, setAll] = useState(false);
  if (!devices.length) return <div className="card p-12 text-center text-sm text-slate-500">{unknown ? 'Every device has a known owner.' : 'Nothing found here.'}</div>;
  const shown = all ? devices : devices.slice(0, SHOWN);
  return (
    <div className="card overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500 uppercase tracking-wide text-left">
            {['Device', unknown ? 'Last Signed In' : 'Student', 'What’s Wrong', 'Last Used', 'ClassGuard Last Heard'].map(h => <th key={h} className="px-4 py-2">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {shown.map(d => (
            <tr key={`${d.kind}-${d.id}`} className="align-top">
              <td className="px-4 py-2">
                <span className="font-medium text-slate-900">{d.name || d.serial}</span>
                <span className="block text-xs text-slate-500">{KINDS[d.kind]}{d.model && ` · ${d.model}`}{d.serial && ` · ${d.serial}`}</span>
              </td>
              <td className="px-4 py-2 text-slate-700">
                {d.user_id && mayOpen ? <Link className="text-blue-600 hover:underline" to={`/admin/users/${d.user_id}`}>{d.person}</Link> : d.person || 'Not known'}
                {d.schools.length > 0 && <span className="block text-xs text-slate-500">{d.schools.join(', ')}</span>}
              </td>
              <td className="px-4 py-2">
                {d.reasons.length === 0 ? <span className="text-xs text-slate-500">Nothing found</span> : d.reasons.map(r => (
                  <span key={r} className="block mb-1">
                    <span className={`${REASONS[r].style} whitespace-nowrap`}>{REASONS[r].label}{r === 'old_version' && d.version && ` (${d.version})`}</span>
                    <span className="block text-xs text-slate-500 max-w-sm">{REASONS[r].help}</span>
                  </span>
                ))}
              </td>
              <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{date(d.used_at)}</td>
              <td className="px-4 py-2 text-slate-600 whitespace-nowrap">{date(d.seen_at)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {shown.length < devices.length && (
        <button className="w-full px-4 py-3 text-sm text-blue-600 hover:underline" onClick={() => setAll(true)}>Show all {devices.length.toLocaleString()}</button>
      )}
    </div>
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
  const pill = (key, label, n) => (
    <button key={key} aria-pressed={reason === key} onClick={() => setReason(key)}
      className={`px-3 py-1.5 rounded-full text-sm border ${reason === key ? 'bg-primary-600 text-white border-primary-600' : 'border-slate-200 text-slate-700 hover:bg-slate-50'}`}>
      {label} ({n.toLocaleString()})
    </button>
  );

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
        <MdiIcon path={mdiShieldAlertOutline} size="1.2em" className="text-primary-600" /> Unprotected Devices
      </h1>
      <p className="text-slate-500 text-sm mt-0.5 mb-6">
        Student Chromebooks and Macs that are in use while ClassGuard isn’t working on them. Devices of staff are left out.
      </p>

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

          <div className="flex flex-wrap gap-2 mb-3">
            {pill('', 'All problems', found.filter(d => !d.reasons.includes('idle')).length)}
            {counts.map(([key, n]) => pill(key, REASONS[key].label, n))}
            {(unknown.length > 0 || reason === 'unknown') && pill('unknown', 'Owner not known', unknown.length)}
          </div>
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <input className="input text-sm max-w-xs" type="search" aria-label="Search" placeholder="Name, student or serial number" value={search} onChange={e => setSearch(e.target.value)} />
            {schools.length > 1 && (
              <select className="input text-sm w-auto" aria-label="School" value={school} onChange={e => setSchool(e.target.value)}>
                <option value="">Every school</option>
                {schools.map(s => <option key={s}>{s}</option>)}
              </select>
            )}
            <label className="text-sm text-slate-600 flex items-center gap-2">
              Not used lately means
              <select className="input text-sm w-auto" value={idleDays} onChange={e => setIdleDays(Number(e.target.value))}>
                {IDLE_CHOICES.map(d => <option key={d} value={d}>{d} days</option>)}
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
