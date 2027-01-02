import { useState, useEffect, Fragment } from 'react';
import { useParams, Link, useSearchParams } from 'react-router';
import { keepPreviousData, useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { blockReason } from '../lib/blockReason';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import { pulseIn } from '../lib/access';
import { filterInWords, lessonSummary, many } from '../lib/filters';
import { DEVICES, classTitle, clockTime, endChoices, endsText, periodName } from '../lib/classes';
import { inPenaltyBox, penaltyNote } from '../lib/live';
import StudentCardsModal from '../components/classpulse/StudentCardsModal';
import AddStudentsModal from '../components/AddStudentsModal';
import { EndsSelect, FilterSelect, StartButton, useStartClass } from '../components/classes/StartFields';
import { GroupsTab, SettingsTab, TeachersTab } from '../components/classes/ClassTabs';
import SessionTable from '../components/classpulse/SessionTable';
import { useNow } from '../components/classes/ClassStrip';
import { RequestPenaltyModal } from '../components/live/LiveModals';
import { TraceContent } from '../components/WhyBlockedTrace';

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch { return url; }
}

function formatDuration(startedAt, endedAt) {
  if (!endedAt) return 'Live';
  const ms = new Date(endedAt) - new Date(startedAt);
  const mins = Math.round(ms / 60000);
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}

// Per-lesson activity detail — every student's browsing during just this
// session (lesson_session_id filter from Phase 3), not scoped to one
// student like ActiveLesson.jsx's live History panel. GET /browser-history
// already restricts results to the teacher's own roster server-side, so no
// extra ownership check is needed here.
function LessonActivity({ lesson }) {
  const [whyKey, setWhyKey] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['lesson-activity', lesson.id],
    queryFn:  () => {
      const p = new URLSearchParams({
        lesson_session_id: lesson.id,
        from:               lesson.started_at,
        to:                 lesson.ended_at || new Date().toISOString(),
        limit:              200,
      });
      return api.get(`/extension/browser-history?${p}`);
    },
  });

  const rows = data?.results || [];

  if (isLoading) return <div className="text-sm text-slate-400 px-2 py-3">Loading…</div>;
  if (rows.length === 0) return <div className="text-sm text-slate-400 px-2 py-3">No browsing activity recorded for this session</div>;

  return (
    <div className="px-2 py-3 space-y-1.5 max-h-96 overflow-y-auto">
      {rows.map(r => (
        <div key={r.id} className="text-xs border-b border-slate-100 pb-1.5 last:border-0">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="font-medium text-slate-700">{r.student_name || r.user_id?.slice(0, 8)}</span>
              <span className="text-slate-400"> · </span>
              <span className="text-slate-600 truncate">{r.title || hostnameOf(r.url)}</span>
            </div>
            <span className="text-slate-400 whitespace-nowrap">{new Date(r.visited_at).toLocaleTimeString()}</span>
          </div>
          {r.action === 'blocked' && (
            <button onClick={() => setWhyKey(whyKey === r.id ? null : r.id)} className="text-red-500 hover:underline">
              Blocked: {blockReason(r.block_reason) || 'why?'}
            </button>
          )}
          {whyKey === r.id && (
            <div className="mt-1 bg-slate-50 rounded p-2">
              <TraceContent studentId={r.user_id} domain={hostnameOf(r.url)} />
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Sessions({ classId, students }) {
  const [page, setPage]         = useState(1);
  const [expanded, setExpanded] = useState(null);
  const { data, isLoading } = useQuery({
    queryKey: ['class-lessons', classId, page],
    queryFn:  () => api.get(`/classes/${classId}/lessons?page=${page}&limit=20`),
    placeholderData: keepPreviousData,
  });
  const { results: lessons = [], total = 0 } = data || {};
  const pages = Math.max(Math.ceil(total / 20), 1);

  return (
    <div>
      <div className="card table-stack overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-slate-50 text-slate-500 border-b border-slate-200">
            <tr>{['Date', 'Time', 'Length', 'Filter', 'Students', 'Blocked', ''].map(h => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {lessons.map((lesson) => {
              const blocked = parseInt(lesson.blocked_count, 10);
              const open = expanded === lesson.id;
              return (
                <Fragment key={lesson.id}>
                  <tr>
                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-900 whitespace-nowrap">{new Date(lesson.started_at).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</span>
                      {lesson.name && <span className="block text-xs text-slate-500">{lesson.name}</span>}
                    </td>
                    <td data-label="Time" className="px-4 py-3 whitespace-nowrap">{clockTime(lesson.started_at)}{lesson.ended_at && ` to ${clockTime(lesson.ended_at)}`}</td>
                    <td data-label="Length" className="px-4 py-3 whitespace-nowrap">{lesson.is_active ? <span className="badge-green">In Session</span> : formatDuration(lesson.started_at, lesson.ended_at)}</td>
                    <td data-label="Filter" className="px-4 py-3">{lessonSummary(lesson)}</td>
                    <td data-label="Students" className="px-4 py-3 whitespace-nowrap">{lesson.participant_count} of {students}</td>
                    <td data-label="Blocked" className="px-4 py-3">{blocked > 0 ? <span className="badge-red">{blocked}</span> : <span className="text-slate-500">0</span>}</td>
                    <td className="px-4 py-3 whitespace-nowrap">
                      <button type="button" aria-expanded={open} onClick={() => setExpanded(open ? null : lesson.id)} className="tap text-primary-700 font-semibold hover:underline">{open ? 'Hide Session' : 'View Session'}</button>
                    </td>
                  </tr>
                  {open && <tr className="bg-slate-50"><td colSpan={7} className="px-2"><LessonActivity lesson={lesson} /></td></tr>}
                </Fragment>
              );
            })}
            {!lessons.length && <tr><td colSpan={7} className="px-4 py-10 text-center text-slate-500">{isLoading ? 'Loading…' : 'This class hasn’t been started yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="flex items-center justify-end gap-3 mt-3 text-sm text-slate-600">
          Page {page} of {pages}
          <button className="btn-secondary btn-sm" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>Newer</button>
          <button className="btn-secondary btn-sm" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>Older</button>
        </div>
      )}
    </div>
  );
}

// Start the class, or the one that is going on.
function StartPanel({ cls, classId }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const now = useNow();
  const [name, setName] = useState('');
  const state = useStartClass(cls);
  const lesson = cls.active_lesson;
  const refresh = () => {
    for (const key of [['class', classId], ['classes'], ['class-lessons', classId]]) qc.invalidateQueries({ queryKey: key });
  };
  const change = useMutation({ mutationFn: ends => api.patch(`/classes/${classId}/lessons/${lesson.id}`, { ends }), onSettled: refresh });
  const end = useMutation({ mutationFn: () => api.delete(`/classes/${classId}/lessons/${lesson.id}`), onSettled: refresh });
  const auto = useMutation({ mutationFn: on => api.patch(`/classes/${classId}/auto-start`, { auto_start_lessons: on }), onSettled: refresh });
  const mayTeach = can('my_classes.edit') && cls.may_teach;
  const error = change.error || end.error || auto.error;
  const label = 'block text-sm font-semibold text-slate-700 mb-1.5';
  return (
    <div className="card p-5">
      <h2 className="font-bold text-slate-900 mb-4">{lesson ? 'Class in Session' : 'Start a Class'}</h2>
      {lesson ? (
        <>
          {lesson.name && <p className="text-sm font-medium text-slate-800">{lesson.name}</p>}
          <p className="text-sm text-slate-600">{endsText(lesson, now)}</p>
          <p className="text-sm text-slate-600 mt-1">Filter: {lessonSummary(lesson)}</p>
          <Link to={`/classes/${classId}/lesson`} className="btn-primary w-full justify-center mt-4">View Class</Link>
          {mayTeach && (
            <>
              <label className={`${label} mt-4`} htmlFor="change-end">Change When It Ends</label>
              <select id="change-end" className="input" value="" disabled={change.isPending} onChange={e => change.mutate(e.target.value)}>
                <option value="" disabled>Choose a Time</option>
                {endChoices(cls).map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
              <button type="button" className="btn-secondary !text-red-700 w-full justify-center mt-3" disabled={end.isPending} onClick={() => end.mutate()}>End Class</button>
            </>
          )}
        </>
      ) : !mayTeach ? <p className="text-sm text-slate-500">Not in session</p> : (
        <>
          <label className={label} htmlFor="start-ends">When does it end?</label>
          <EndsSelect id="start-ends" cls={cls} value={state.choice.ends} onChange={ends => state.set({ ends })} />
          <label className={`${label} mt-4`} htmlFor="start-filter">Which filter?</label>
          <FilterSelect id="start-filter" state={state} />
          <p className="text-xs text-slate-500 mt-2">{state.filter ? filterInWords(state.filter) : 'You see what students do. Nothing extra is blocked.'}</p>
          <label className={`${label} mt-4`} htmlFor="start-name">Session Name <span className="font-normal text-slate-500">(Optional)</span></label>
          <input id="start-name" className="input mb-5" maxLength={255} placeholder="Chapter 7 research" value={name} onChange={e => setName(e.target.value)} />
          <StartButton state={state} name={name} primary />
        </>
      )}
      <div className="mt-4 pt-4 border-t border-slate-100 text-sm text-slate-700">
        {cls.period ? (
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1" checked={!!cls.auto_start_lessons} disabled={auto.isPending || !mayTeach} onChange={e => auto.mutate(e.target.checked)} />
            <span>Start by itself with the bell schedule ({periodName(cls.period)}), with school filtering only</span>
          </label>
        ) : <span className="text-slate-500">This class has no period, so it can’t start with the bell schedule.</span>}
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 mt-3">{error.message}</p>}
    </div>
  );
}

function PolicyBadge({ mode }) {
  const map = {
    lesson:      'badge-blue',
    penalty_box: 'badge-yellow',
    standard:    'badge-green',
  };
  const label = { lesson: 'Lesson', penalty_box: 'Penalty Box', standard: 'Active' };
  return <span className={map[mode] || 'badge-slate'}>{label[mode] || mode}</span>;
}

function StudentRow({ student, activity, onPlace, onAsk, onRelease, penaltyLoading, onRemove, removing }) {
  const url = activity?.url;
  const ts  = activity?.ts;

  const hostname = (() => {
    try { return url ? new URL(url).hostname : null; } catch { return null; }
  })();

  return (
    <tr className="border-b border-slate-100 hover:bg-slate-50">
      <td className="px-4 py-3">
        <div className="font-medium text-sm text-slate-900">{student.full_name || student.email}</div>
        <div className="text-xs text-slate-400">{student.email}</div>
      </td>
      <td data-label="Device" className="px-4 py-3 text-sm text-slate-600">{DEVICES.find(([key]) => key === student.device_type)?.[1] || ''}</td>
      <td data-label="Status" className="px-4 py-3">
        <PolicyBadge mode={student.policy_mode || 'standard'} />
      </td>
      <td data-label="Current Site" className="px-4 py-3 max-w-xs">
        {hostname ? (
          <div>
            <div className="text-sm text-slate-700 truncate">{hostname}</div>
            {ts && (
              <div className="text-xs text-slate-400">
                {new Date(ts).toLocaleTimeString()}
              </div>
            )}
          </div>
        ) : (
          <span className="text-slate-400 text-xs">No activity yet</span>
        )}
      </td>
      <td className="px-4 py-3 text-right">
        <div className="flex flex-wrap items-center md:justify-end gap-2">
          {onRelease && inPenaltyBox(student) && (
            <button onClick={() => onRelease(student.id)} disabled={penaltyLoading} className="btn btn-sm btn-secondary">Release</button>
          )}
          {onPlace ? (
            <button onClick={() => onPlace(student.id)} disabled={penaltyLoading || inPenaltyBox(student)} className="btn btn-sm btn-warning">Put in Penalty Box</button>
          ) : onAsk && (
            <div className="text-center">
              <button onClick={() => onAsk(student)} disabled={!!penaltyNote(student)} className="btn btn-sm btn-secondary disabled:bg-slate-100">Request Penalty Box</button>
              {penaltyNote(student) && <div className="text-xs text-slate-500 mt-1">{penaltyNote(student)}</div>}
            </div>
          )}
          {onRemove && (
            <button onClick={() => onRemove(student.id)} disabled={removing} className="btn btn-sm btn-secondary">
              Remove
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}

const TABS = [['sessions', 'Sessions'], ['students', 'Students'], ['groups', 'Student Groups'], ['teachers', 'Teachers'], ['settings', 'Settings']];
const PULSE = ['classpulse', 'ClassPulse']; // between Sessions and Students, for who may see lessons

function Students({ cls, classId }) {
  const { can } = useAuth();
  const { socket } = useSocket();
  const qc = useQueryClient();
  const [activity, setActivity] = useState({}); // { studentId: { url, title, ts } }
  const [search, setSearch] = useState('');
  const [adding, setAdding] = useState(false);
  const [asking, setAsking] = useState(null);
  const [cards, setCards] = useState(false);

  useEffect(() => {
    if (!socket) return;
    socket.emit('join:class', classId);
    const handler = data => setActivity(prev => ({ ...prev, [data.studentId]: data }));
    const answered = () => qc.invalidateQueries({ queryKey: ['class', classId] });
    socket.on('student:activity', handler);
    socket.on('penalty:answered', answered);
    return () => {
      socket.off('student:activity', handler);
      socket.off('penalty:answered', answered);
      socket.emit('leave:class', classId);
    };
  }, [socket, classId, qc]);

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['class', classId] });
    qc.invalidateQueries({ queryKey: ['classes'] });
  };
  const acts = permission => can(permission) && cls.may_teach;
  const place   = useMutation({ mutationFn: id => api.post('/penalty-box', { student_id: id }), onSettled: refresh });
  const release = useMutation({ mutationFn: id => api.delete(`/penalty-box/${id}`), onSettled: refresh });
  const remove  = useMutation({ mutationFn: id => api.delete(`/classes/${classId}/members/${id}`), onSettled: refresh });
  const error = place.error || release.error || remove.error;
  const term = search.trim().toLowerCase();
  const shown = cls.members.filter(m => `${m.full_name || ''} ${m.email}`.toLowerCase().includes(term));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <input type="search" className="input sm:!w-72" placeholder="Search students" aria-label="Search students" value={search} onChange={e => setSearch(e.target.value)} />
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-slate-500 whitespace-nowrap">{many(cls.members.length, 'student')}</p>
          {(can('student_cards.edit') || (can('class_cards.edit') && cls.may_teach)) && cls.members.length > 0 && <button onClick={() => setCards(true)} className="btn-secondary">Student Cards</button>}
          {can('classes.edit') && <button onClick={() => setAdding(true)} className="btn-secondary">+ Add Students</button>}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-rose-700 mb-3">{error.message}</p>}
      <div className="card table-stack overflow-x-auto">
        {shown.length === 0 ? <p className="p-10 text-center text-slate-500">{term ? 'No student has that name.' : 'No students in this class'}</p> : (
          <table className="w-full text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50">
                {['Student', 'Device', 'Status', 'Current Site', ''].map(h => <th key={h} className="px-4 py-3 text-sm font-semibold text-slate-500">{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {shown.map(student => (
                <StudentRow key={student.id} student={student} activity={activity[student.id]} onPlace={acts('penalty_box_place.edit') ? id => place.mutate(id) : null}
                  onAsk={acts('penalty_box_ask.edit') ? setAsking : null} onRelease={acts('penalty_box_release.edit') ? id => release.mutate(id) : null} penaltyLoading={place.isPending || release.isPending}
                  onRemove={can('classes.edit') ? id => remove.mutate(id) : null} removing={remove.isPending} />
              ))}
            </tbody>
          </table>
        )}
      </div>
      {asking && <RequestPenaltyModal students={[asking]} classId={classId} onClose={() => setAsking(null)} onDone={() => { setAsking(null); refresh(); }} />}
      {cards && <StudentCardsModal classId={classId} onClose={() => setCards(false)} />}
      {adding && <AddStudentsModal classId={classId} onClose={() => setAdding(false)} />}
    </>
  );
}

// What this class did in ClassPulse
function PulseSessions({ classId }) {
  const { data = [], isLoading } = useQuery({
    queryKey: ['classpulse-sessions', classId, 'all'],
    queryFn:  () => api.get(`/classpulse/sessions?limit=100&class_id=${classId}`),
    refetchOnMount: 'always',
  });
  return <SessionTable sessions={data} loading={isLoading} empty="No ClassPulse lessons in this class yet. Start one from the class while it is in session." />;
}

export default function ClassDetail() {
  const { classId } = useParams();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { data: cls, isLoading, error } = useQuery({
    queryKey: ['class', classId],
    queryFn:  () => api.get(`/classes/${classId}`),
    refetchInterval: 60_000,
  });
  const tabs = pulseIn(user, cls, 'lessons.view') ? TABS.toSpliced(1, 0, PULSE) : TABS;
  const tab = tabs.some(([key]) => key === params.get('tab')) ? params.get('tab') : 'sessions';

  if (isLoading) return <p className="p-6 text-slate-500">Loading…</p>;
  if (!cls) return <p role="alert" className="p-6 text-red-700">{error?.message || 'Class not found'}</p>;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <Link to="/classes" className="tap text-sm text-primary-700 font-semibold hover:underline">My Classes</Link>
      <div className="flex flex-wrap items-baseline gap-x-3 mt-1 mb-4">
        <h1 className="text-2xl font-bold text-slate-900">{classTitle(cls)}</h1>
        {cls.school_name && <span className="text-sm text-slate-500">{cls.school_name}</span>}
        {cls.archived_at && <span className="badge-slate">{cls.merged_into ? 'Combined with another class' : 'Archived'}</span>}
      </div>
      <div role="tablist" className="flex gap-6 border-b border-slate-200 mb-5 overflow-x-auto">
        {tabs.map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setParams({ tab: key }, { replace: true })}
            className={`pb-2.5 text-sm font-semibold whitespace-nowrap border-b-2 ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>{label}</button>
        ))}
      </div>
      {tab === 'sessions' && (
        <div className={`grid grid-cols-1 gap-5 items-start ${cls.archived_at ? '' : 'lg:grid-cols-[minmax(0,1fr)_20rem]'}`}>
          <Sessions classId={classId} students={cls.members.length} />
          {!cls.archived_at && <div className="order-first lg:order-none"><StartPanel key={classId} cls={cls} classId={classId} /></div>}
        </div>
      )}
      {tab === 'classpulse' && <PulseSessions classId={classId} />}
      {tab === 'students' && <Students cls={cls} classId={classId} />}
      {tab === 'groups' && <GroupsTab cls={cls} classId={classId} />}
      {tab === 'teachers' && <TeachersTab cls={cls} classId={classId} />}
      {tab === 'settings' && <SettingsTab cls={cls} classId={classId} />}
    </div>
  );
}
