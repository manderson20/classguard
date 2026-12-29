import { useState } from 'react';
import { useQuery, keepPreviousData } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';

const localDate = (daysAgo = 0) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const PERIODS = [['Today', 0], ['7 days', 6], ['30 days', 29]];

function duration(seconds) {
  if (seconds < 60) return 'under 1m';
  const mins = Math.round(seconds / 60);
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function Bar({ value, max }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
        <div className="h-full bg-primary-500 rounded-full" style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
      </div>
      <span className="text-xs text-slate-600 w-16 text-right whitespace-nowrap">{duration(value)}</span>
    </div>
  );
}

function Table({ title, note, columns, children }) {
  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
        {note && <p className="text-xs text-slate-500">{note}</p>}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
              {columns.map(c => <th key={c} className="px-5 py-2 font-medium">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

// Which apps are used on Macs. Teachers get the same page for their own students.
export default function MacAppUse() {
  const { can } = useAuth();
  const [range, setRange]   = useState({ from: localDate(6), to: localDate() });
  const [school, setSchool] = useState('');
  const [classId, setClass] = useState('');
  const [person, setPerson] = useState(null);

  const everyone = can('mac_app_use.view');
  const { data: schools = [] } = useQuery({ queryKey: ['schools'], queryFn: () => api.get('/schools'), enabled: everyone });
  const { data: classes = [] } = useQuery({
    queryKey: ['classes'], queryFn: () => api.get('/classes'), enabled: can('classes.view') || can('my_classes.view'),
  });

  const params = new URLSearchParams(range);
  if (person?.user_id) params.set('student_id', person.user_id);
  else if (person) params.set('serial', person.serial_number);
  else {
    if (school) params.set('school_id', school);
    if (classId) params.set('class_id', classId);
  }
  const { data, isLoading, error } = useQuery({
    queryKey: ['mac-app-use', params.toString()],
    queryFn: () => api.get(`/mac-app-use/summary?${params}`),
    enabled: !!range.from && !!range.to,
    placeholderData: keepPreviousData,
  });
  const nameOf = p => p.full_name || p.email || p.computer_name || p.serial_number;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">Mac App Use</h1>
        <p className="text-slate-500 text-sm">
          Which apps {everyone ? 'students' : 'your students'} use on their Macs. Counts the app in front while the
          keyboard, mouse or trackpad was used in the last 5 minutes.
        </p>
      </div>

      <div className="card p-4 flex flex-wrap items-end gap-3">
        <div className="flex gap-1">
          {PERIODS.map(([label, days]) => {
            const active = range.from === localDate(days) && range.to === localDate();
            return (
              <button key={label} type="button" aria-pressed={active} className={`${active ? 'btn-primary' : 'btn-secondary'} btn-sm`}
                onClick={() => setRange({ from: localDate(days), to: localDate() })}>{label}</button>
            );
          })}
        </div>
        <label className="text-xs text-slate-500">From
          <input type="date" className="input block text-sm" value={range.from} max={range.to}
            onChange={e => setRange(r => ({ ...r, from: e.target.value }))} />
        </label>
        <label className="text-xs text-slate-500">To
          <input type="date" className="input block text-sm" value={range.to} min={range.from}
            onChange={e => setRange(r => ({ ...r, to: e.target.value }))} />
        </label>
        {!person && schools.length > 0 && (
          <label className="text-xs text-slate-500">School
            <select className="input block text-sm" value={school} onChange={e => setSchool(e.target.value)}>
              <option value="">All schools</option>
              {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
        )}
        {!person && classes.length > 0 && (
          <label className="text-xs text-slate-500">Class
            <select className="input block text-sm max-w-56" value={classId} onChange={e => setClass(e.target.value)}>
              <option value="">All classes</option>
              {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
        )}
      </div>

      {error && <p className="text-sm text-red-600" role="alert">{error.message}</p>}
      {isLoading && <p className="text-sm text-slate-500">Loading…</p>}
      {person && (
        <div className="flex items-center gap-3">
          <h2 className="text-lg font-semibold text-slate-900">{nameOf(person)}</h2>
          <button className="btn-secondary btn-sm" onClick={() => setPerson(null)}>Show everyone</button>
        </div>
      )}
      {data && data.total.seconds === 0 && (
        <div className="card p-8 text-center text-sm text-slate-500">
          No app use in this period. Macs need version 0.5.0 of the ClassGuard app, and app use has to be on under
          Device Fleet &gt; Mac App.
        </div>
      )}
      {data && data.total.seconds > 0 && (
        <>
          <p className="text-sm text-slate-600">
            {duration(data.total.seconds)} in total{!person && `, on Macs of ${data.total.people} ${data.total.people === 1 ? 'person' : 'people'}`}.
          </p>
          <Table title="Apps" note={data.apps.length === 100 ? 'The 100 most used.' : null} columns={person ? ['App', 'Time'] : ['App', 'Used by', 'Time']}>
            {data.apps.map(a => (
              <tr key={a.app_id}>
                <td className="px-5 py-2">
                  <div className="font-medium text-slate-800">{a.app_name}</div>
                  <div className="text-xs text-slate-500">{a.app_id}</div>
                </td>
                {!person && <td className="px-5 py-2">{a.people}</td>}
                <td className="px-5 py-2 w-72"><Bar value={a.seconds} max={data.apps[0].seconds} /></td>
              </tr>
            ))}
          </Table>
          {!person && (
            <Table title="People" note={data.people.length === 200 ? 'The 200 with the most time.' : null} columns={['Name', 'Days', 'Time']}>
              {data.people.map(p => (
                <tr key={p.user_id || p.serial_number}>
                  <td className="px-5 py-2">
                    <button className="font-medium text-blue-600 hover:underline text-left" onClick={() => setPerson(p)}>{nameOf(p)}</button>
                    <div className="text-xs text-slate-500">{p.user_id ? p.email : `${p.serial_number} · not assigned to anyone`}</div>
                  </td>
                  <td className="px-5 py-2">{p.days}</td>
                  <td className="px-5 py-2 w-72"><Bar value={p.seconds} max={data.people[0].seconds} /></td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
    </div>
  );
}
