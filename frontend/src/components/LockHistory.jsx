import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '../lib/api';

const when = iso => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
const SYSTEMS = { cros: 'Chromebook', win: 'Windows PC', mac: 'Mac', linux: 'Linux PC' };
const PLACES  = { chrome: 'Chrome', mac_app: 'ClassGuard app' };

const person = (name, admin) => (admin ? `${name || 'Unknown'} (${admin} viewing as them)` : name);

function Ending({ entry: e }) {
  const by = person(e.ended_by, e.ended_admin);
  const text = {
    teacher:     `Unlocked by ${by || 'a teacher'}`,
    override:    `Override code of ${by || 'a staff member'}`,
    class_ended: by ? `${by} ended the class` : 'The class ended',
    classpulse:  `ClassPulse lock ended by ${by || 'a teacher'}`,
    again:       `Locked again by ${by || 'a teacher'}`,
    unknown:     'How it ended wasn\'t recorded',
  }[e.ended_how] || 'Still locked';
  return <><div>{text}</div>{e.ended_at && <div className="text-xs text-slate-500">{when(e.ended_at)}</div>}</>;
}

const Device = ({ device: d }) => (
  <div>
    <div>{d.name || SYSTEMS[d.system] || 'Unknown device'}</div>
    <div className="text-xs text-slate-500">{[d.name && SYSTEMS[d.system], d.serial, PLACES[d.place], d.ip].filter(Boolean).join(' · ')}</div>
  </div>
);

// Every lock and every override code. With studentId, only that student's.
export default function LockHistory({ studentId }) {
  const [filters, setFilters] = useState({ student: '', staff: '', from: '', until: '' });
  const [page, setPage] = useState(1);
  const [problem, setProblem] = useState(null);
  const set = key => e => { setFilters({ ...filters, [key]: e.target.value }); setPage(1); };

  // Days as the person reading this sees them.
  const day = (text, add = 0) => { const [y, m, d] = text.split('-').map(Number); return new Date(y, m - 1, d + add).toISOString(); };
  const params = new URLSearchParams(Object.entries({
    student_id: studentId, student: filters.student.trim(), staff: filters.staff.trim(),
    from: filters.from && day(filters.from), until: filters.until && day(filters.until, 1),
  }).filter(([, v]) => v));

  const { data, error } = useQuery({
    queryKey: ['lock-history', params.toString(), page],
    queryFn: () => api.get(`/lock-history?${params}&page=${page}`),
    placeholderData: keepPreviousData, refetchInterval: 30_000,
  });
  const entries = data?.entries || [];

  const download = async () => {
    setProblem(null);
    try {
      const res = await fetch(`/api/v1/lock-history/export.csv?${params}`, { headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}` } });
      if (!res.ok) throw new Error('The export didn\'t work. Try again.');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'classguard-locks-and-overrides.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) { setProblem(err.message); }
  };

  const field = (key, label, type = 'search') => (
    <label className="text-xs text-slate-500 space-y-1">
      <span className="block">{label}</span>
      <input type={type} className="input text-sm" value={filters[key]} onChange={set(key)} />
    </label>
  );

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4 space-y-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-semibold text-slate-900">Lock and override history</h2>
            <p className="text-sm text-slate-500">
              Every time {studentId ? 'this student\'s' : 'a student\'s'} screen was locked, and every override code that was typed. Nobody can change or delete an entry. Kept for a year.
            </p>
          </div>
          <button type="button" className="btn-secondary btn-sm whitespace-nowrap" onClick={download}>Export</button>
        </div>
        <div className="flex flex-wrap gap-3">
          {!studentId && field('student', 'Student')}
          {field('staff', 'Staff member')}
          {field('from', 'From', 'date')}
          {field('until', 'Until', 'date')}
        </div>
        {(problem || error) && <p className="text-sm text-red-600" role="alert">{problem || error.message}</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
              {['When', ...(studentId ? [] : ['Student']), 'What happened', 'Device', 'How it ended'].map(c => (
                <th key={c} className="px-5 py-2 font-medium whitespace-nowrap">{c}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {entries.map(e => (
              <tr key={e.id}>
                <td className="px-5 py-2 whitespace-nowrap">
                  {when(e.at)}
                  {e.received_at && new Date(e.received_at) - new Date(e.at) > 5 * 60_000 && <div className="text-xs text-slate-500">Reported {when(e.received_at)}</div>}
                </td>
                {!studentId && (
                  <td className="px-5 py-2">
                    {e.student_id ? <Link className="text-blue-600 hover:underline" to={`/admin/users/${e.student_id}`}>{e.student}</Link> : 'Not known'}
                  </td>
                )}
                <td className="px-5 py-2">
                  {e.kind === 'lock' ? (
                    <>
                      <div><span className="badge-blue mr-2">Locked</span>{person(e.staff, e.admin) || 'Not known'}</div>
                      <div className="text-xs text-slate-500">{[e.class_name, e.classpulse && 'ClassPulse'].filter(Boolean).join(' · ')}</div>
                      {e.message && <div className="text-xs text-slate-500">“{e.message}”</div>}
                    </>
                  ) : (
                    <>
                      <div>
                        {e.ok ? <><span className="badge-green mr-2">Code used</span>{e.staff || 'Unknown code'}</> : <span className="badge-yellow">Wrong code</span>}
                      </div>
                      <div className="text-xs text-slate-500">{e.screen === 'setup' ? 'On the setup screen' : 'On the lock screen'}</div>
                    </>
                  )}
                </td>
                <td className="px-5 py-2 space-y-1">
                  {e.devices.length ? e.devices.map((d, i) => <Device key={i} device={d} />) : <span className="text-slate-500">None was online</span>}
                </td>
                <td className="px-5 py-2">{e.kind === 'lock' && <Ending entry={e} />}</td>
              </tr>
            ))}
            {data && !entries.length && <tr><td className="px-5 py-4 text-slate-500" colSpan={5}>Nothing found.</td></tr>}
          </tbody>
        </table>
      </div>
      {(page > 1 || data?.more) && (
        <div className="flex justify-between px-5 py-3 border-t border-slate-100">
          <button type="button" className="btn-secondary btn-sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          <button type="button" className="btn-secondary btn-sm" disabled={!data?.more} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
    </div>
  );
}
