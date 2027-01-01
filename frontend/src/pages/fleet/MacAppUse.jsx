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
  if (!seconds) return '–';
  if (seconds < 60) return 'under 1m';
  const mins = Math.round(seconds / 60);
  return mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

function Bar({ value, max, muted }) {
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden" aria-hidden="true">
        <div className={`h-full rounded-full ${muted ? 'bg-slate-400' : 'bg-primary-500'}`} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
      </div>
      <span className="text-xs text-slate-600 w-16 text-right whitespace-nowrap">{duration(value)}</span>
    </div>
  );
}

const time = seconds => new Date(seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const dayName = day => new Date(`${day}T12:00:00`).toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });

const InUse = ({ app }) => (
  <span className={`badge ${app.seconds ? 'badge-green' : 'badge-slate'}`}>{app.seconds ? 'In use' : 'Background'}</span>
);

const SORTS = {
  app_name:           (a, b) => a.app_name.localeCompare(b.app_name),
  kind:               (a, b) => (a.seconds > 0) - (b.seconds > 0),
  people:             (a, b) => a.people - b.people,
  seconds:            (a, b) => a.seconds - b.seconds,
  background_seconds: (a, b) => a.background_seconds - b.background_seconds,
};

// Every app, with its time in front and its time behind other apps.
function Apps({ apps, everyone }) {
  const [show, setShow] = useState('all');
  const [find, setFind] = useState('');
  const [sort, setSort] = useState({ key: 'seconds', down: true });
  const shown = apps
    .filter(a => (show === 'all' || (show === 'used') === a.seconds > 0) && `${a.app_name} ${a.app_id}`.toLowerCase().includes(find.trim().toLowerCase()))
    .sort((a, b) => (SORTS[sort.key](a, b) || SORTS.background_seconds(a, b)) * (sort.down ? -1 : 1));
  const most = key => Math.max(...apps.map(a => a[key]));
  const columns = [['app_name', 'App'], ['kind', 'Type'], ...(everyone ? [['people', 'People']] : []), ['seconds', 'In use'], ['background_seconds', 'In the background']];
  return (
    <Table title="Apps"
      note="In use: in front, while someone was using the computer. In the background: open behind another app in that time. It isn't part of screen time."
      tools={(
        <div className="flex flex-wrap items-center gap-2">
          <input type="search" className="input text-sm w-40" placeholder="Find an app" aria-label="Find an app" value={find} onChange={e => setFind(e.target.value)} />
          <select className="input text-sm w-auto" aria-label="Which apps to show" value={show} onChange={e => setShow(e.target.value)}>
            <option value="all">All apps</option>
            <option value="used">In use</option>
            <option value="background">Only in the background</option>
          </select>
        </div>
      )}
      columns={columns.map(([key, label]) => (
        <button key={key} type="button" className="font-medium hover:text-slate-800 whitespace-nowrap"
          onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key !== 'app_name' })}>
          {label}<span aria-hidden="true">{sort.key === key ? (sort.down ? ' ↓' : ' ↑') : ''}</span>
        </button>
      ))}
      sorted={[columns.findIndex(([key]) => key === sort.key), sort.down ? 'descending' : 'ascending']}>
      {shown.map(a => (
        <tr key={a.app_id}>
          <td className="px-5 py-2">
            <div className="font-medium text-slate-800">{a.app_name}</div>
            <div className="text-xs text-slate-500">{a.app_id}</div>
          </td>
          <td className="px-5 py-2"><InUse app={a} /></td>
          {everyone && <td className="px-5 py-2">{a.people}</td>}
          <td className="px-5 py-2 w-56"><Bar value={a.seconds} max={most('seconds')} /></td>
          <td className="px-5 py-2 w-56"><Bar value={a.background_seconds} max={most('background_seconds')} muted /></td>
        </tr>
      ))}
      {shown.length === 0 && <tr><td className="px-5 py-4 text-slate-500" colSpan={columns.length}>No apps match.</td></tr>}
    </Table>
  );
}

// When each app was in front on one day: a picture of the day, and a list.
function Day({ day, query }) {
  const { data: sessions, error } = useQuery({
    queryKey: ['mac-app-use', 'timeline', day, query],
    queryFn: () => api.get(`/mac-app-use/timeline?day=${day}&${query}`),
  });
  if (error) return <p className="text-sm text-red-600" role="alert">{error.message}</p>;
  if (!sessions) return <p className="text-sm text-slate-500">Loading…</p>;
  if (!sessions.length) return <p className="text-sm text-slate-500">No times were recorded on {dayName(day)}.</p>;

  const from = Math.floor(sessions[0].started / 3600) * 3600;
  const to   = Math.ceil(Math.max(...sessions.map(s => s.ended)) / 3600) * 3600;
  const at   = seconds => `${((seconds - from) / (to - from)) * 100}%`;
  const hours = (to - from) / 3600;
  const marks = [];
  for (let t = from; t <= to; t += Math.ceil(hours / 8) * 3600) marks.push(t);
  const apps = new Map();
  for (const s of sessions) apps.set(s.app_id, [...(apps.get(s.app_id) || []), s]);
  const length = list => list.reduce((sum, s) => sum + s.ended - s.started, 0);
  const rows = [...apps.values()].sort((a, b) => length(b) - length(a)).slice(0, 12);

  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4">
        <h2 className="text-sm font-semibold text-slate-800">{dayName(day)}</h2>
        <p className="text-xs text-slate-500">When each app was in front, to the minute. In each minute, only the app that was in front longest is shown.</p>
      </div>
      <div className="px-5 pb-4 overflow-x-auto">
        <div className="min-w-[36rem]" aria-hidden="true">
          {rows.map(list => (
            <div key={list[0].app_id} className="flex items-center gap-3 py-1">
              <span className="w-36 truncate text-xs text-slate-600 text-right">{list[0].app_name}</span>
              <div className="relative flex-1 h-4 bg-slate-100 rounded">
                {list.map(s => (
                  <div key={`${s.serial_number} ${s.started}`} className="absolute inset-y-0 bg-primary-500 rounded-sm min-w-px"
                    title={`${s.app_name}, ${time(s.started)} to ${time(s.ended)}`}
                    style={{ left: at(s.started), width: `${((s.ended - s.started) / (to - from)) * 100}%` }} />
                ))}
              </div>
            </div>
          ))}
          <div className="flex gap-3">
            <span className="w-36" />
            <div className="relative flex-1 h-5 text-xs text-slate-500">
              {marks.map(t => (
                <span key={t} className={`absolute whitespace-nowrap ${t === from ? '' : t === to ? '-translate-x-full' : '-translate-x-1/2'}`} style={{ left: at(t) }}>{time(t)}</span>
              ))}
            </div>
          </div>
        </div>
      </div>
      <div className="max-h-80 overflow-y-auto border-t border-slate-100">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500">
              {['From', 'To', 'App', 'Time'].map(c => <th key={c} className="px-5 py-2 font-medium sticky top-0 bg-white">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {sessions.map(s => (
              <tr key={`${s.serial_number} ${s.app_id} ${s.started}`}>
                <td className="px-5 py-1.5 whitespace-nowrap">{time(s.started)}</td>
                <td className="px-5 py-1.5 whitespace-nowrap">{time(s.ended)}</td>
                <td className="px-5 py-1.5">{s.app_name}</td>
                <td className="px-5 py-1.5 whitespace-nowrap">{duration(s.ended - s.started)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Table({ title, note, tools, columns, sorted = [], children }) {
  return (
    <div className="card overflow-hidden">
      <div className="px-5 py-4 flex flex-wrap items-start justify-between gap-3">
        <div className="flex-1 min-w-60">
          <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
          {note && <p className="text-xs text-slate-500">{note}</p>}
        </div>
        {tools}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-y border-slate-100">
              {columns.map((c, i) => <th key={c.key || c} aria-sort={sorted[0] === i ? sorted[1] : undefined} className="px-5 py-2 font-medium">{c}</th>)}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">{children}</tbody>
        </table>
      </div>
    </div>
  );
}

// Which apps are used on Macs and on Windows and Linux computers. Teachers get the same page for their own students.
export default function MacAppUse() {
  const { can } = useAuth();
  const [range, setRange]   = useState({ from: localDate(6), to: localDate() });
  const [school, setSchool] = useState('');
  const [classId, setClass] = useState('');
  const [person, setPerson] = useState(null);
  const [day, setDay]       = useState(null);
  const choose = p => { setPerson(p); setDay(null); };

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
  const shownDay = data?.days.some(d => d.day === day) ? day : data?.days[0]?.day;
  const nameOf = p => p.full_name || p.email || p.computer_name || p.serial_number;

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 mb-1">App Use</h1>
        <p className="text-slate-500 text-sm">
          Which apps {everyone ? 'students' : 'your students'} use on Macs, Windows and Linux computers, and when. Counts only while
          someone is using the computer, or watching a video on it.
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
          <button className="btn-secondary btn-sm" onClick={() => choose(null)}>Show everyone</button>
        </div>
      )}
      {data && data.apps.length === 0 && (
        <div className="card p-8 text-center text-sm text-slate-500">
          No app use in this period. Computers need the ClassGuard app (on Macs, version 0.5.0), and app use has to be on under
          Device Fleet &gt; Mac App.
        </div>
      )}
      {data && data.apps.length > 0 && (
        <>
          <p className="text-sm text-slate-600">
            {duration(data.total.seconds)} of screen time{!person && `, on computers of ${data.total.people} ${data.total.people === 1 ? 'person' : 'people'}`}.
          </p>
          {person && (
            <Table title="Days" note="Screen time on each day. Click a day to see when each app was used." columns={['Day', 'Screen time']}>
              {data.days.map(d => (
                <tr key={d.day} className={d.day === shownDay ? 'bg-slate-50' : ''}>
                  <td className="px-5 py-2">
                    <button className="font-medium text-blue-600 hover:underline text-left" aria-pressed={d.day === shownDay} onClick={() => setDay(d.day)}>{dayName(d.day)}</button>
                  </td>
                  <td className="px-5 py-2 w-72"><Bar value={d.seconds} max={Math.max(...data.days.map(x => x.seconds))} /></td>
                </tr>
              ))}
            </Table>
          )}
          {person && shownDay && <Day day={shownDay} query={person.user_id ? `student_id=${person.user_id}` : `serial=${encodeURIComponent(person.serial_number)}`} />}
          <Apps apps={data.apps} everyone={!person} />
          {!person && (
            <Table title="People" note={data.people.length === 200 ? 'The 200 with the most time.' : null} columns={['Name', 'Days', 'Screen time']}>
              {data.people.map(p => (
                <tr key={p.user_id || p.serial_number}>
                  <td className="px-5 py-2">
                    <button className="font-medium text-blue-600 hover:underline text-left" onClick={() => choose(p)}>{nameOf(p)}</button>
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
