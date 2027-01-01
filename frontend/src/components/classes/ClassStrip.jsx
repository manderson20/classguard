import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiCalendarClock, mdiMagnify } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import { classTitle, clockTime, inWords, minutesUntil } from '../../lib/classes';

// Classroom pages that carry the strip.
const PAGES = ['/classes', '/filters', '/penalty-box', '/mac-app-use', '/lockdown', '/override-code', '/phone-directory'];

// The time, every half minute, for "31 minutes left".
export function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function StudentSearch({ everyone }) {
  const [text, setText] = useState('');
  const box = useRef(null);
  const term = text.trim();
  const label = everyone ? 'Search all students' : 'Search my students';
  const { data = [], isFetching } = useQuery({
    queryKey: ['my-students', term], queryFn: () => api.get(`/classes/students?search=${encodeURIComponent(term)}`), enabled: term.length >= 2,
  });
  useEffect(() => {
    const away = e => !box.current?.contains(e.target) && setText('');
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, []);
  return (
    <div ref={box} className="relative w-full sm:w-72" onKeyDown={e => e.key === 'Escape' && setText('')}>
      <Icon path={mdiMagnify} size={0.75} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
      <input type="search" className="input !pl-9" placeholder={label} aria-label={label} value={text} onChange={e => setText(e.target.value)} />
      {term.length >= 2 && (
        <div className="absolute right-0 top-full mt-1 w-80 max-w-full max-h-96 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-xl z-40 p-2">
          {data.map(s => (
            <div key={s.id} className="px-2 py-1.5">
              <p className="font-medium text-slate-900">{s.full_name || s.email}</p>
              {s.classes.map(c => (
                <Link key={c.id} to={c.in_session ? `/classes/${c.id}/lesson` : `/classes/${c.id}?tab=students`} onClick={() => setText('')}
                  className="block text-xs text-primary-700 hover:underline py-0.5">{classTitle(c)}{c.in_session && ', in session'}</Link>
              ))}
            </div>
          ))}
          {!data.length && <p className="px-2 py-1.5 text-slate-500">{isFetching ? 'Searching…' : everyone ? 'No student in a class has that name.' : 'No student in your classes has that name.'}</p>}
        </div>
      )}
    </div>
  );
}

// What is going on now, what comes next, and a search, on top of the classroom
// pages of everyone who teaches a class or can see them all.
export default function ClassStrip() {
  const { pathname } = useLocation();
  const shown = PAGES.some(p => pathname === p || pathname.startsWith(`${p}/`));
  const now = useNow();
  const everyone = useAuth().canHere('classes.view');
  const { data: classes = [] } = useQuery({
    queryKey: ['classes', 'own'], queryFn: () => api.get('/classes?own=1'), enabled: shown, refetchInterval: 60_000,
  });
  if (!shown || (!classes.length && !everyone)) return null;
  const live = classes.filter(c => c.active_lesson);
  const next = classes.filter(c => c.period_times && new Date(c.period_times.starts_at) > now && !c.active_lesson)
    .sort((a, b) => new Date(a.period_times.starts_at) - new Date(b.period_times.starts_at))[0];
  return (
    <div className="bg-white border-b border-slate-200 px-6 py-2 min-h-14 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm flex-shrink-0">
      {live.length === 0 && classes.length > 0 && <span className="text-slate-500">No class in session</span>}
      {live.slice(0, 2).map(c => (
        <Link key={c.id} to={`/classes/${c.id}/lesson`} className="flex items-center gap-2.5 min-w-0 group">
          <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 flex-shrink-0" />
          <span className="min-w-0">
            <b className="block text-slate-800 truncate group-hover:underline">{classTitle(c)}</b>
            <span className="block text-xs text-slate-500">{pathname === `/classes/${c.id}/lesson` ? 'You are viewing this class' : c.active_lesson.ends_at ? `In session, ${inWords(minutesUntil(c.active_lesson.ends_at, now))} left` : 'In session'}</span>
          </span>
        </Link>
      ))}
      {live.length > 2 && <Link to="/classes" className="text-primary-700 hover:underline">{live.length - 2} more in session</Link>}
      {next && (
        <Link to={`/classes/${next.id}`} className="flex items-center gap-2.5 min-w-0 border-l border-slate-200 pl-6 group">
          <Icon path={mdiCalendarClock} size={0.8} className="text-primary-600 flex-shrink-0" />
          <span className="min-w-0">
            <b className="block text-slate-800 truncate group-hover:underline">Next: {classTitle(next)}</b>
            <span className="block text-xs text-slate-500">{clockTime(next.period_times.starts_at)}{next.auto_start_lessons && ', starts by itself'}</span>
          </span>
        </Link>
      )}
      <div className="ml-auto w-full sm:w-auto"><StudentSearch everyone={everyone} /></div>
    </div>
  );
}
