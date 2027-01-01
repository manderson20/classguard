import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import api from '../../lib/api';
import Avatar from '../../components/Avatar';
import Choice from '../../components/page/Choice';
import EmptyRow from '../../components/page/EmptyRow';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';

const SORTS = [['last_login', 'Last Login'], ['lessons', 'Lessons'], ['students', 'Students'], ['penalty', 'Penalty Box'], ['utilization', 'Device Activity']];

function ActivityBar({ value, max }) {
  const pct = max ? Math.round((value / max) * 100) : 0;
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div className="h-full bg-primary-500 rounded-full" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-slate-500 w-6 text-right">{value}</span>
    </div>
  );
}

function UtilizationBar({ pct }) {
  if (pct == null) return <span className="text-xs text-slate-500">No data</span>;
  const color = pct >= 60 ? 'bg-amber-500' : pct >= 25 ? 'bg-primary-500' : 'bg-slate-300';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-100 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
      <span className="text-xs text-slate-500 w-10 text-right">{pct}%</span>
    </div>
  );
}

function RelativeTime({ ts }) {
  if (!ts) return <span className="text-slate-500">Never</span>;
  const diff   = Date.now() - new Date(ts).getTime();
  const mins   = Math.floor(diff / 60000);
  const hours  = Math.floor(diff / 3600000);
  const days   = Math.floor(diff / 86400000);
  const label  = days > 0 ? `${days}d ago` : hours > 0 ? `${hours}h ago` : `${mins}m ago`;
  const fresh  = days < 1;
  return (
    <span className={fresh ? 'text-green-700 font-medium' : 'text-slate-500'}>{label}</span>
  );
}

export default function StaffAnalyticsPage() {
  const [sort, setSort] = useState('last_login');

  const { data, isLoading } = useQuery({
    queryKey:        ['staff-analytics'],
    queryFn:         () => api.get('/analytics/staff'),
    refetchInterval: 60_000,
  });

  const { data: utilData } = useQuery({
    queryKey: ['staff-utilization'],
    queryFn:  () => api.get('/analytics/staff/utilization'),
    refetchInterval: 60_000,
  });

  const utilByTeacher = new Map((utilData?.teachers ?? []).map(t => [t.id, t]));

  const teachers   = (data?.teachers ?? []).map(t => {
    const u = utilByTeacher.get(t.id);
    const utilization_pct = u && Number(u.possible_student_seconds) > 0
      ? Math.round((Number(u.active_student_seconds) / Number(u.possible_student_seconds)) * 100)
      : null;
    return { ...t, utilization_pct };
  });
  const summary    = data?.summary    ?? {};
  const maxLessons = Math.max(1, ...teachers.map(t => t.lessons_30d ?? 0));
  const maxPenalty = Math.max(1, ...teachers.map(t => t.penalty_actions_30d ?? 0));

  const sorted = [...teachers].sort((a, b) => {
    if (sort === 'last_login')   return new Date(b.last_login_at ?? 0) - new Date(a.last_login_at ?? 0);
    if (sort === 'lessons')      return (b.lessons_30d ?? 0) - (a.lessons_30d ?? 0);
    if (sort === 'students')     return (b.student_count ?? 0) - (a.student_count ?? 0);
    if (sort === 'penalty')      return (b.penalty_actions_30d ?? 0) - (a.penalty_actions_30d ?? 0);
    if (sort === 'utilization')  return (b.utilization_pct ?? -1) - (a.utilization_pct ?? -1);
    return 0;
  });

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Staff Analytics">
        Classroom activity in the last 30 days. Device Activity is how much of their scheduled periods students
        were active on a device.
      </PageHeader>

      <Numbers items={[
        ['Total Teachers', summary.total_teachers, { note: 'with teacher role' }],
        ['Active This Week', summary.active_this_week, { note: 'logged in ≤ 7 days' }],
        ['Lessons Started (30d)', summary.total_lessons_30d, { note: 'across all classes' }],
        ['Average Class Size', summary.avg_class_size, { note: 'enrolled students' }],
      ]} />

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <h2 className="text-lg font-bold text-slate-900">Teacher Activity</h2>
        <div className="flex max-w-full flex-wrap items-center gap-2 text-sm text-slate-600">
          <span>Sort By</span>
          <Choice label="Sort By" options={SORTS} value={sort} onChange={setSort} />
        </div>
      </div>

      <div className="table-card table-stack">
        <table>
          <thead>
            <tr>
              <th>Teacher</th>
              <th>Last Login</th>
              <th>Classes</th>
              <th>Students</th>
              <th className="w-36">Lessons (30d)</th>
              <th className="w-36">Penalty Box (30d)</th>
              <th className="w-44 whitespace-normal!">Device Activity (Scheduled Periods)</th>
              <th>OU</th>
            </tr>
          </thead>
          <tbody>
            {!sorted.length && <EmptyRow loading={isLoading} columns={8}>No teachers found. Assign the teacher role to staff in the Users page.</EmptyRow>}
            {sorted.map(t => (
              <tr key={t.id}>
                <td>
                  <div className="flex items-center gap-3">
                    <Avatar photoUrl={t.photo_url} name={t.full_name} email={t.email} />
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900">{t.full_name || '—'}</div>
                      <div className="text-xs text-slate-500 break-all">{t.email}</div>
                    </div>
                  </div>
                </td>
                <td data-label="Last Login" className="whitespace-nowrap"><RelativeTime ts={t.last_login_at} /></td>
                <td data-label="Classes">{t.class_count ?? 0}</td>
                <td data-label="Students">{t.student_count ?? 0}</td>
                <td data-label="Lessons (30d)"><ActivityBar value={t.lessons_30d ?? 0} max={maxLessons} /></td>
                <td data-label="Penalty Box (30d)"><ActivityBar value={t.penalty_actions_30d ?? 0} max={maxPenalty} /></td>
                <td data-label="Device Activity"><UtilizationBar pct={t.utilization_pct} /></td>
                <td data-label="OU" className="text-slate-500 truncate max-w-40" title={t.google_ou}>{t.google_ou || '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
