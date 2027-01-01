import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '../lib/api';
import { downloadFile } from '../lib/download';
import { SectionHeader } from './page/PageHeader';
import Status from './page/Status';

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

  const download = () => {
    setProblem(null);
    downloadFile(`/lock-history/export.csv?${params}`, 'classguard-locks-and-overrides.csv').catch(err => setProblem(err.message));
  };

  const field = (key, label, type = 'search') => (
    <label className="sm:w-44">
      <span className="label">{label}</span>
      <input type={type} className="input" value={filters[key]} onChange={set(key)} />
    </label>
  );

  return (
    <section>
      <SectionHeader title="Lock and Override History" actions={<button type="button" className="btn-secondary" onClick={download}>Export</button>}>
        Every time {studentId ? 'this student\'s' : 'a student\'s'} screen was locked, and every override code that was typed. Nobody can change or delete an entry. Kept for a year.
      </SectionHeader>
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-3 mb-4">
        {!studentId && field('student', 'Student')}
        {field('staff', 'Staff Member')}
        {field('from', 'From', 'date')}
        {field('until', 'Until', 'date')}
      </div>
      {(problem || error) && <p className="text-sm text-red-600 mb-3" role="alert">{problem || error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead>
            <tr><th>When</th>{!studentId && <th>Student</th>}<th>What Happened</th><th>Device</th><th>How It Ended</th></tr>
          </thead>
          <tbody className="align-top">
            {entries.map(e => (
              <tr key={e.id}>
                <td className="whitespace-nowrap">
                  {when(e.at)}
                  {e.received_at && new Date(e.received_at) - new Date(e.at) > 5 * 60_000 && <div className="text-xs text-slate-500">Reported {when(e.received_at)}</div>}
                </td>
                {!studentId && (
                  <td>
                    {e.student_id ? <Link className="text-primary-700 hover:underline" to={`/admin/users/${e.student_id}`}>{e.student}</Link> : 'Not known'}
                  </td>
                )}
                <td>
                  {e.kind === 'lock' ? (
                    <>
                      <div className="flex flex-wrap gap-x-2"><Status kind="info">Locked</Status><span className="text-slate-900">{person(e.staff, e.admin) || 'Not known'}</span></div>
                      <div className="text-xs text-slate-500">{[e.class_name, e.classpulse && 'ClassPulse'].filter(Boolean).join(' · ')}</div>
                      {e.message && <div className="text-xs text-slate-500">“{e.message}”</div>}
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap gap-x-2">
                        {e.ok ? <><Status kind="good">Code Used</Status><span className="text-slate-900">{e.staff || 'Unknown code'}</span></> : <Status kind="warn">Wrong Code</Status>}
                      </div>
                      <div className="text-xs text-slate-500">{e.screen === 'setup' ? 'On the setup screen' : 'On the lock screen'}</div>
                    </>
                  )}
                </td>
                <td className="space-y-1">
                  {e.devices.length ? e.devices.map((d, i) => <Device key={i} device={d} />) : <span className="text-slate-500">None was online</span>}
                </td>
                <td>{e.kind === 'lock' && <Ending entry={e} />}</td>
              </tr>
            ))}
            {data && !entries.length && <tr><td className="py-8! text-center! text-slate-500" colSpan={studentId ? 4 : 5}>Nothing found.</td></tr>}
          </tbody>
        </table>
      </div>
      {(page > 1 || data?.more) && (
        <div className="flex justify-between mt-4">
          <button type="button" className="btn-secondary btn-sm" disabled={page === 1} onClick={() => setPage(page - 1)}>Newer</button>
          <button type="button" className="btn-secondary btn-sm" disabled={!data?.more} onClick={() => setPage(page + 1)}>Older</button>
        </div>
      )}
    </section>
  );
}
