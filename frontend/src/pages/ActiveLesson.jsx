import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import {
  mdiCancel, mdiChatOutline, mdiChevronDown, mdiClockOutline, mdiCloseBoxOutline, mdiFilterOutline,
  mdiLockOpenVariantOutline, mdiLockOutline, mdiOpenInNew, mdiStop,
} from '@mdi/js';
import api from '../lib/api';
import { useSocket } from '../contexts/SocketContext';
import { useAuth } from '../contexts/AuthContext';
import { pulseIn } from '../lib/access';
import { classTitle, clockTime, inWords, minutesUntil } from '../lib/classes';
import { lessonSummary, many } from '../lib/filters';
import { SHOW, SIZES, SORTS, inPenaltyBox, nameOf, penaltyNote, readStudent, remember, remembered } from '../lib/live';
import useLiveFrames from '../lib/useLiveFrames';
import useShareScreen from '../lib/useShareScreen';
import BlockAppsPanel from '../components/BlockAppsPanel';
import LiveViewModal from '../components/LiveViewModal';
import Modal from '../components/Modal';
import StartLessonModal from '../components/StartLessonModal';
import { useNow } from '../components/classes/ClassStrip';
import ChatWindow from '../components/live/ChatWindow';
import { ChangeTimeModal, ConfirmModal, LockdownModal, MessageModal, OpenTabModal, RequestPenaltyModal, RequestUnblockModal } from '../components/live/LiveModals';
import { ChatTab, ScreenshotsTab, TimelinesTab } from '../components/live/LiveTabs';
import Menu from '../components/live/Menu';
import PulseTab from '../components/live/PulseTab';
import StudentCard from '../components/live/StudentCard';
import { SessionHistoryPanel, TestUrlPanel } from '../components/live/StudentPanels';

const SCREEN_EVERY_MS = 5000;

function Switch({ on, label, disabled, onChange }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)} className="flex items-center gap-2 text-sm text-slate-800 disabled:opacity-60">
      <span className={`w-9 h-5 rounded-full p-0.5 transition-colors ${on ? 'bg-primary-600' : 'bg-slate-400'}`}><span className={`block w-4 h-4 bg-white rounded-full transition-transform ${on ? 'translate-x-4' : ''}`} /></span>
      {label}
    </button>
  );
}

const Pick = ({ label, value, onChange, children }) => (
  <label className="flex max-md:flex-col items-center max-md:items-stretch gap-2 max-md:gap-1 text-sm text-slate-600">{label}
    <select className="input md:!w-auto !py-1.5" value={value} onChange={e => onChange(e.target.value)}>{children}</select>
  </label>
);

export default function ActiveLesson() {
  const { classId } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const now = useNow();
  const { socket } = useSocket();
  const { user, can, canHere } = useAuth();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState(new Set());
  const [show, setShow] = useState('all');
  const [group, setGroup] = useState('');
  const [sort, setSort] = useState(() => remembered('cg_live_sort', SORTS, 'attention'));
  const [size, setSize] = useState(() => remembered('cg_live_size', SIZES, 'medium'));
  const [open, setOpen] = useState(null); // { kind, … }: the window that is open
  const [message, setMessage] = useState(null); // { text, action? }
  const [escapes, setEscapes] = useState({});
  const [picked, setPicked] = useState(null);
  const [pickedBefore, setPickedBefore] = useState(new Set());
  const share = useShareScreen(classId);

  const liveKey = ['class-live', classId];
  const refresh = () => { qc.invalidateQueries({ queryKey: ['class', classId] }); qc.invalidateQueries({ queryKey: ['class-live', classId] }); };

  const { data: cls, error } = useQuery({ queryKey: ['class', classId], queryFn: () => api.get(`/classes/${classId}`), refetchInterval: 15_000 });
  // Someone who can see every class may not be allowed to act in this one.
  const acts = permission => canHere(permission) && !!cls?.may_teach;
  // Screens of other teachers' students need Live View or Screenshots.
  const ownScreens = can('class_screens.view') && !!cls?.teachers.some(t => t.id === user?.id);
  const may = {
    teach: acts('my_classes.edit'), control: acts('class_control.edit'), screens: canHere('live_view.view') || ownScreens, shots: canHere('screenshots.view') || ownScreens, chat: acts('class_chat.edit'),
    activity: can('class_activity.view'), request: acts('class_unblock.edit'), place: acts('penalty_box_place.edit'), askPenalty: acts('penalty_box_ask.edit'), release: acts('penalty_box_release.edit'),
    test: acts('lockdown_tests.edit'), endTest: acts('lockdown_tests.edit'), lessons: pulseIn(user, cls, 'lessons.view'),
  };
  const { data: live } = useQuery({ queryKey: liveKey, queryFn: () => api.get(`/classes/${classId}/live`), refetchInterval: 15_000 });
  const { data: tests = [] } = useQuery({
    queryKey: ['lockdown-active', classId], queryFn: () => api.get('/lockdown/active'), enabled: can('lockdown_tests.view'),
    refetchInterval: 10_000, select: rows => rows.filter(r => r.class_id === classId),
  });

  // What happens between two refreshes.
  useEffect(() => {
    if (!socket) return undefined;
    const patch = (id, change) => qc.setQueryData(['class-live', classId], old => (old?.students[id]
      ? { ...old, students: { ...old.students, [id]: { ...old.students[id], ...change } } } : old));
    const join = () => socket.emit('join:class', classId);
    const handlers = {
      connect: join,
      'student:activity': ({ studentId, off_task_since: off, ...page }) => patch(studentId, { online: true, seen_at: page.ts, off_task_since: off, ...(page.event !== 'closed' && { page }) }),
      'student:raise_hand': ({ studentId, ts }) => patch(studentId, { hand_at: ts }),
      'lockdown:event': ({ studentId }) => setEscapes(e => ({ ...e, [studentId]: (e[studentId] || 0) + 1 })),
      'student:screenshot': () => qc.invalidateQueries({ queryKey: ['class-screenshots', classId] }),
      'chat:message': () => qc.invalidateQueries({ queryKey: ['class-chats', classId] }),
      'unblock:answered': (r) => {
        if (r.classId !== classId) return;
        setMessage({ text: r.status === 'approved' ? `${r.domain} was approved and added to this class. Students can try it again.${r.message ? ` ${r.message}` : ''}` : `${r.domain} was not approved.${r.message ? ` ${r.message}` : ''}` });
        qc.invalidateQueries({ queryKey: ['class-live', classId] });
      },
      'penalty:answered': (r) => {
        setMessage({ text: `${r.status === 'approved' ? `${r.name} was put in the Penalty Box.` : `Your Penalty Box request for ${r.name} was declined.`}${r.message ? ` ${r.message}` : ''}` });
        qc.invalidateQueries({ queryKey: ['class', classId] });
      },
    };
    join();
    for (const [name, fn] of Object.entries(handlers)) socket.on(name, fn);
    return () => {
      for (const [name, fn] of Object.entries(handlers)) socket.off(name, fn);
      socket.emit('leave:class', classId);
    };
  }, [socket, classId, qc]);

  const act = (fn, done) => ({ mutationFn: fn, onSuccess: done, onError: e => setMessage({ text: e.message, bad: true }), onSettled: refresh });
  const lesson = cls?.active_lesson;
  const close = () => setOpen(null);
  const end = useMutation(act(() => api.delete(`/classes/${classId}/lessons/${lesson.id}`), () => navigate(`/classes/${classId}`)));
  const classFilter = useMutation({ mutationFn: body => api.patch(`/classes/${classId}/lessons/${lesson.id}`, body), onSuccess: () => { close(); refresh(); } });
  const someFilter = useMutation({ mutationFn: ({ ids, ...body }) => api.put(`/classes/${classId}/student-filters`, { student_ids: ids, ...body }), onSuccess: () => { close(); refresh(); } });
  const switches = useMutation(act(body => api.patch(`/classes/${classId}/live`, body)));
  const lowerHand = useMutation(act(id => api.delete(`/classes/${classId}/raised-hands/${id}`)));
  const allow = useMutation(act(({ site, student }) => api.post(`/classes/${classId}/allowed-sites`, { site, student_id: student.id }), ({ host, school_blocked: school }, { student }) => setMessage(school
    ? { text: `${host} is now on your filter’s list, but the school blocks it too.`, bad: true, action: may.request && ['Request Unblock', () => setOpen({ kind: 'request', student, site: host })] }
    : { text: `${host} now opens in this class.` })));
  const lock = useMutation({
    mutationFn: ({ ids, on }) => api.post(`/extension/${on ? 'lock' : 'unlock'}-request`, { student_ids: ids, class_id: classId }),
    onMutate: ({ ids, on }) => qc.setQueryData(['class', classId], old => old && { ...old, members: old.members.map(m => (ids.includes(m.id) ? { ...m, screen_locked: on } : m)) }),
    onError: e => setMessage({ text: e.message, bad: true }), onSettled: refresh,
  });
  const penalty = useMutation(act(({ ids, on }) => Promise.all(ids.map(id => (on ? api.post('/penalty-box', { student_id: id }) : api.delete(`/penalty-box/${id}`))))));
  const shoot = useMutation(act(async ids => {
    const asked = await Promise.allSettled(ids.map(id => api.post('/extension/request-screenshot', { student_id: id })));
    const refused = asked.filter(r => r.status === 'rejected');
    if (refused.length === ids.length) throw refused[0].reason;
    return refused.length;
  }, (refused, ids) => setMessage({ text: `Taking ${ids.length === 1 ? 'a screenshot' : 'screenshots'}. Find ${ids.length === 1 ? 'it' : 'them'} under Screenshots in a moment.${refused ? ` ${refused} couldn’t be taken, because the student belongs to another school or can’t be reached.` : ''}` })));
  const openTab = useMutation({ mutationFn: url => api.post('/extension/open-tab-request', { student_ids: open.ids, url, class_id: classId }) });
  const closeTab = useMutation(act(ids => api.post('/extension/close-tab-request', { student_ids: ids, class_id: classId })));
  const chat = useMutation(act(id => api.post('/chat/threads', { student_ids: [id], type: 'direct', class_id: classId }), thread => setOpen({ kind: 'chat', id: thread.id })));
  const endTest = useMutation(act(id => api.delete(`/lockdown/${id}`), () => qc.invalidateQueries({ queryKey: ['lockdown-active', classId] })));
  const launch = useMutation(act(id => api.post('/classpulse/sessions/start', { lesson_id: id, class_id: classId, mode: 'teacher_paced' }), s => navigate(`/classpulse/sessions/${s.id}/teach`)));

  const tabs = [['screens', may.screens ? 'Screens' : 'Students'], may.activity && ['timelines', 'Timelines'], may.shots && ['screenshots', 'Screenshots'], may.chat && ['chat', 'Chat'], may.lessons && ['classpulse', 'ClassPulse']].filter(Boolean);
  const tab = tabs.find(([id]) => id === params.get('tab'))?.[0] || 'screens';
  const members = cls?.members || [];
  const showScreens = may.screens && size !== 'none';
  const { frames, now: frameNow } = useLiveFrames(lesson && tab === 'screens' && showScreens ? members.map(m => m.id) : [], { intervalMs: SCREEN_EVERY_MS, size: 'thumb' });

  if (error) return <p role="alert" className="p-6 text-rose-700">{error.message}</p>;
  if (!cls) return <p className="p-6 text-slate-500">Loading…</p>;

  const title = (
    <h1 className="text-xl font-bold text-slate-900">
      <Link to="/classes" className="text-primary-700 font-semibold hover:underline">My Classes</Link><span className="text-slate-400 mx-2" aria-hidden="true">/</span>
      <Link to={`/classes/${classId}`} className="hover:underline">{classTitle(cls)}</Link>
    </h1>
  );
  if (!lesson) {
    return <div className="p-6">{title}<div className="card p-10 mt-5 text-center text-slate-700">This class is not in session.<div className="mt-4"><Link to={`/classes/${classId}`} className="btn-primary inline-flex">Go to the Class Page</Link></div></div></div>;
  }

  const students = members.map(student => readStudent({
    student, live: live?.students[student.id], lesson, alerts: cls.off_task_alerts, requests: live?.requests || [], now,
    locked: tests.filter(t => t.student_id === student.id).map(t => ({ id: t.id, escapes: escapes[student.id] || 0 }))[0],
  }));
  const inGroup = students.filter(s => !group || cls.groups.find(g => g.id === group)?.student_ids.includes(s.student.id));
  const shown = inGroup.filter(SHOW.find(([id]) => id === show)[2]).sort(SORTS.find(([id]) => id === sort)[2]);

  // The bar acts on who is selected, or on everyone.
  const chosen = members.filter(m => selected.has(m.id));
  const targets = chosen.length ? chosen : members;
  const ids = targets.map(m => m.id);
  const whoIs = list => (list.length === members.length && !chosen.length ? 'the Whole Class' : list.length === 1 ? nameOf(list[0]) : many(list.length, 'Student'));
  const who = whoIs(targets);
  const allLocked = targets.length > 0 && targets.every(m => m.screen_locked);
  const toggle = id => setSelected(old => { const next = new Set(old); if (!next.delete(id)) next.add(id); return next; });

  const changeFilter = (list) => { someFilter.reset(); classFilter.reset(); setOpen({ kind: 'filter', list }); };
  const say = list => (list.length === 1 ? chat.mutate(list[0].id) : setOpen({ kind: 'message', list }));
  const pickOne = () => {
    const online = students.filter(s => s.online);
    const pool = online.length ? online : students;
    const fresh = pool.filter(s => !pickedBefore.has(s.student.id));
    const from = fresh.length ? fresh : pool;
    const one = from[Math.floor(Math.random() * from.length)];
    setPickedBefore(old => new Set([...(fresh.length ? old : []), one.student.id]));
    setPicked({ name: one.name, again: !fresh.length });
  };
  // Most teachers ask, and some roles may put a student in directly.
  const penaltyItem = (list) => {
    const free = list.filter(m => (may.place ? !inPenaltyBox(m) : !penaltyNote(m)));
    const note = free.length ? null : list.length === 1 ? penaltyNote(list[0]) : 'All are in it or waiting for an answer';
    if (may.place) return { label: 'Put in Penalty Box', disabled: !free.length, note, onClick: () => penalty.mutate({ ids: free.map(m => m.id), on: true }) };
    return may.askPenalty && { label: 'Request Penalty Box', disabled: !free.length, note, onClick: () => setOpen({ kind: 'penalty', list }) };
  };
  const menuFor = s => [
    may.screens && { label: 'View Screen', onClick: () => setOpen({ kind: 'screen', student: s.student }) },
    may.control && { label: s.student.screen_locked ? 'Unlock' : s.student.mac_connected ? 'Lock the Whole Computer' : 'Lock', onClick: () => lock.mutate({ ids: [s.student.id], on: !s.student.screen_locked }) },
    may.control && { label: 'Open a Tab', onClick: () => { openTab.reset(); setOpen({ kind: 'open', ids: [s.student.id], who: s.name }); } },
    may.control && { label: 'Close This Tab', onClick: () => closeTab.mutate([s.student.id]) },
    may.chat && { label: 'Message', onClick: () => say([s.student]) },
    may.teach && { label: 'Change Filter', onClick: () => changeFilter([s.student]) },
    may.teach && s.filter && { label: 'Back to the Class’s Filter', onClick: () => someFilter.mutate({ ids: [s.student.id], reset: true }) },
    may.shots && { label: 'Take a Screenshot', onClick: () => shoot.mutate([s.student.id]) },
    may.activity && { label: 'History in This Class', onClick: () => setOpen({ kind: 'history', student: s.student }) },
    { label: 'Check a Website', onClick: () => setOpen({ kind: 'check', student: s.student }) },
    penaltyItem([s.student]),
    may.release && s.restricted && { label: 'Release from Penalty Box', onClick: () => penalty.mutate({ ids: [s.student.id], on: false }) },
  ];
  const bar = 'bg-white text-slate-800 rounded-lg px-3 py-1.5 text-sm font-semibold flex items-center gap-1.5 max-md:w-full max-md:justify-center hover:bg-slate-100 disabled:opacity-50';

  return (
    <div className="tap-targets p-4 sm:p-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>{title}{lesson.name && <p className="text-sm text-slate-600">{lesson.name}</p>}</div>
        <div className="flex flex-wrap items-center gap-3 text-sm text-slate-700">
          <Icon path={mdiClockOutline} size={0.8} className="text-slate-500" />
          <span>{lesson.ends_at ? <>Ends {clockTime(lesson.ends_at)}, <b>{inWords(minutesUntil(lesson.ends_at, now))} left</b></> : 'Ends when you end it'}</span>
          {may.teach && <button className="text-primary-700 font-semibold hover:underline" onClick={() => setOpen({ kind: 'time' })}>Change Time</button>}
          {may.teach && <button className="btn-danger" onClick={() => setOpen({ kind: 'end' })}><Icon path={mdiStop} size={0.7} />End Class</button>}
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div role="tablist" className="flex gap-6 max-w-full overflow-x-auto overflow-y-hidden border-b border-slate-200">
          {tabs.map(([id, label]) => (
            <button key={id} role="tab" aria-selected={tab === id} onClick={() => setParams(id === 'screens' ? {} : { tab: id }, { replace: true })}
              className={`pb-2 -mb-px flex-shrink-0 whitespace-nowrap text-sm font-semibold border-b-2 ${tab === id ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-600 hover:text-slate-900'}`}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4">
          <Switch label="Student Chat" on={cls.student_chat} disabled={!may.teach || !may.chat || switches.isPending} onChange={v => switches.mutate({ student_chat: v })} />
          <Switch label="Off-Task Alerts" on={cls.off_task_alerts} disabled={!may.teach || switches.isPending} onChange={v => switches.mutate({ off_task_alerts: v })} />
          <button disabled={!may.teach} onClick={() => changeFilter(null)} title="Change the filter for the whole class"
            className={`flex items-center gap-1.5 max-w-xs border rounded-lg px-3 py-1.5 text-sm font-semibold ${lesson.restriction_mode === 'monitor' ? 'border-slate-300 bg-white text-slate-700' : 'border-emerald-700 bg-emerald-50 text-emerald-900'}`}>
            <Icon path={mdiFilterOutline} size={0.7} className="flex-shrink-0" /><span className="truncate">{lessonSummary(lesson)}</span>{may.teach && <Icon path={mdiChevronDown} size={0.7} className="flex-shrink-0" />}
          </button>
        </div>
      </div>

      {message && (
        <div role="status" className={`rounded-xl border px-4 py-2.5 text-sm flex items-center gap-4 ${message.bad ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
          <span>{message.text}</span>
          {message.action && <button className="font-semibold underline" onClick={() => { message.action[1](); setMessage(null); }}>{message.action[0]}</button>}
          <button className="ml-auto" aria-label="Close this message" onClick={() => setMessage(null)}>✕</button>
        </div>
      )}
      {share.error && <p role="alert" className="text-sm text-rose-700">{share.error} <button className="underline" onClick={share.clearError}>Close</button></p>}
      {share.sharing && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 px-4 py-2.5 text-sm text-rose-900 flex items-center gap-4">You are sharing your screen with the class.<button className="btn-danger btn-sm" onClick={share.stop}>Stop Sharing</button></div>
      )}
      {picked && (
        <div role="status" className="rounded-xl bg-violet-50 border border-violet-200 px-4 py-2.5 text-sm text-violet-900 flex items-center gap-4">
          <span>It’s <b>{picked.name}</b>’s turn.{picked.again && ' Everyone had a turn, so it started over.'}</span>
          <button className="font-semibold underline" onClick={pickOne}>Pick Again</button><button className="ml-auto" aria-label="Close" onClick={() => setPicked(null)}>✕</button>
        </div>
      )}

      {tab === 'screens' && (members.length === 0 ? <p className="card p-10 text-center text-slate-600">No students in this class.</p> : (
        <>
          <div className="bg-slate-800 rounded-xl px-4 py-2.5 max-md:p-3 flex flex-wrap max-md:grid max-md:grid-cols-2 items-center gap-2">
            <b className="text-white text-sm">{chosen.length ? `${many(chosen.length, 'student')} selected` : 'Whole class'}</b>
            <button className="text-slate-200 text-sm underline md:mr-auto max-md:text-right" onClick={() => setSelected(new Set(chosen.length ? [] : shown.map(s => s.student.id)))}>{chosen.length ? 'Clear' : 'Select All'}</button>
            {may.control && <button className={bar} onClick={() => { openTab.reset(); setOpen({ kind: 'open', ids, who }); }}><Icon path={mdiOpenInNew} size={0.7} />Open Tab</button>}
            {may.control && <button className={bar} onClick={() => setOpen({ kind: 'close', ids, who })}><Icon path={mdiCloseBoxOutline} size={0.7} />Close Tab</button>}
            {may.control && <button className={bar} disabled={lock.isPending} title="Locks Chrome, and the whole computer on computers with the ClassGuard app" onClick={() => lock.mutate({ ids, on: !allLocked })}><Icon path={allLocked ? mdiLockOpenVariantOutline : mdiLockOutline} size={0.7} />{allLocked ? 'Unlock' : 'Lock'}</button>}
            {may.teach && <button className={bar} onClick={() => changeFilter(chosen.length ? chosen : null)}><Icon path={mdiFilterOutline} size={0.7} />Change Filter</button>}
            {may.chat && <button className={bar} disabled={chat.isPending} onClick={() => say(targets)}><Icon path={mdiChatOutline} size={0.7} />Message</button>}
            {may.control && <button className={bar} onClick={() => setOpen({ kind: 'apps' })}><Icon path={mdiCancel} size={0.7} />Block Apps</button>}
            <Menu label="More Actions" className={bar} items={[
              may.test && { label: 'Lockdown Test', onClick: () => setOpen({ kind: 'test', ids, who }) },
              { label: 'Pick a Student', onClick: pickOne },
              chosen.length > 0 && penaltyItem(chosen),
              may.release && chosen.some(inPenaltyBox) && { label: 'Release from Penalty Box', onClick: () => penalty.mutate({ ids: chosen.filter(inPenaltyBox).map(m => m.id), on: false }) },
              may.control && { label: share.sharing ? 'Stop Sharing My Screen' : 'Share My Screen', onClick: share.sharing ? share.stop : share.start },
              may.shots && { label: 'Take Screenshots', onClick: () => shoot.mutate(ids) },
            ]}><Icon path={mdiChevronDown} size={0.7} />More Actions</Menu>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="md:contents flex gap-2 w-full overflow-x-auto">
              {SHOW.map(([id, label, test]) => (
                <button key={id} aria-pressed={show === id} onClick={() => setShow(id)}
                  className={`rounded-full px-3 py-1.5 flex-shrink-0 whitespace-nowrap border text-sm font-medium ${show === id ? 'bg-primary-600 border-primary-600 text-white' : 'bg-white border-slate-300 text-slate-700 hover:border-slate-400'}`}>{label} <b>{inGroup.filter(test).length}</b></button>
              ))}
            </div>
            <div className="flex flex-wrap max-md:grid max-md:grid-cols-2 max-md:w-full items-center gap-3 ml-auto">
              {cls.groups.length > 0 && <Pick label="Group" value={group} onChange={setGroup}><option value="">Everyone</option>{cls.groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}</Pick>}
              <Pick label="Sort By" value={sort} onChange={(v) => { setSort(v); remember('cg_live_sort', v); }}>{SORTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Pick>
              {may.screens && <Pick label="Size" value={size} onChange={(v) => { setSize(v); remember('cg_live_size', v); }}>{SIZES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Pick>}
            </div>
          </div>

          {shown.length === 0 ? <p className="card p-10 text-center text-slate-600">No students to show here.</p> : (
            <div className={`grid gap-4 items-start ${SIZES.find(([id]) => id === size)[2]}`}>
              {shown.map(s => (
                <StudentCard key={s.student.id} s={s} lesson={lesson} now={frameNow} screens={showScreens} frame={frames[s.student.id]}
                  selected={selected.has(s.student.id)} onSelect={toggle} menu={menuFor(s)} may={may}
                  onOpen={may.screens ? () => setOpen({ kind: 'screen', student: s.student }) : undefined}
                  on={{
                    allowing: allow.isPending, allow: () => allow.mutate({ site: s.site, student: s.student }),
                    request: () => setOpen({ kind: 'request', student: s.student, site: s.site, triedAt: s.triedAt }),
                    lowerHand: () => lowerHand.mutate(s.student.id), endTest: () => endTest.mutate(s.test.id),
                  }} />
              ))}
            </div>
          )}
        </>
      ))}
      {tab === 'timelines' && <TimelinesTab classId={classId} members={members} onHistory={student => setOpen({ kind: 'history', student })} />}
      {tab === 'screenshots' && <ScreenshotsTab classId={classId} lesson={lesson} />}
      {tab === 'chat' && <ChatTab classId={classId} chatOn={cls.student_chat} socket={socket} selfId={user?.id} />}
      {tab === 'classpulse' && <PulseTab classId={classId} launching={launch.isPending} mayLaunch={pulseIn(user, cls, 'lessons.edit')} onLaunch={id => launch.mutate(id)} />}

      {open?.kind === 'time' && <ChangeTimeModal cls={cls} classId={classId} lesson={lesson} onClose={close} onDone={() => { close(); refresh(); }} />}
      {open?.kind === 'end' && <ConfirmModal title="End This Class?" text="Students go back to the school’s filtering, and locked screens open again." label="End Class" run={end} onClose={close} />}
      {open?.kind === 'request' && <RequestUnblockModal cls={cls} classId={classId} {...open} onClose={close} onDone={() => { close(); refresh(); setMessage({ text: `Your request for ${open.site} was sent. The answer shows up here.` }); }} />}
      {open?.kind === 'penalty' && <RequestPenaltyModal students={open.list} classId={classId} onClose={close} onDone={() => { close(); refresh(); setMessage({ text: 'Your Penalty Box request was sent. The answer shows up here.' }); }} />}
      {open?.kind === 'open' && <OpenTabModal who={open.who} run={openTab} onClose={close} />}
      {open?.kind === 'close' && <ConfirmModal title={`Close the Tab of ${open.who}?`} text="This closes the page they are looking at now. Work that isn’t saved on that page can be lost." label="Close Tab" run={{ ...closeTab, mutate: (_, o) => closeTab.mutate(open.ids, o) }} onClose={close} />}
      {open?.kind === 'message' && <MessageModal who={whoIs(open.list)} ids={open.list.map(m => m.id)} classId={classId} onClose={close} onGroup={thread => setOpen({ kind: 'chat', id: thread.id })} />}
      {open?.kind === 'test' && <LockdownModal {...open} classId={classId} onClose={close} onDone={() => { close(); setSelected(new Set()); qc.invalidateQueries({ queryKey: ['lockdown-active', classId] }); }} />}
      {open?.kind === 'apps' && <BlockAppsPanel classId={classId} members={members} selected={new Set(chosen.map(m => m.id))} onClose={close} />}
      {open?.kind === 'chat' && <ChatWindow threadId={open.id} socket={socket} selfId={user?.id} onClose={close} />}
      {open?.kind === 'history' && <Modal wide title={`${nameOf(open.student)} in This Class`} onClose={close}><SessionHistoryPanel studentId={open.student.id} lesson={lesson} limit={100} live className="max-h-[60vh]" /></Modal>}
      {open?.kind === 'check' && <Modal wide title={`Check a Website for ${nameOf(open.student)}`} onClose={close}><TestUrlPanel studentId={open.student.id} /></Modal>}
      {open?.kind === 'filter' && (
        <StartLessonModal initial={open.list?.length === 1 ? live?.students[open.list[0].id]?.filter || lesson : lesson} who={open.list && whoIs(open.list)} onClose={close}
          loading={classFilter.isPending || someFilter.isPending} error={classFilter.error || someFilter.error}
          onStart={body => (open.list ? someFilter.mutate({ ids: open.list.map(m => m.id), ...body }) : classFilter.mutate(body))} />
      )}
      {open?.kind === 'screen' && (
        <LiveViewModal student={open.student} onClose={close}
          onLock={may.control ? () => lock.mutate({ ids: [open.student.id], on: true }) : undefined}
          onUnlock={may.control ? () => lock.mutate({ ids: [open.student.id], on: false }) : undefined}
          onOpenUrl={may.control ? url => api.post('/extension/open-tab-request', { student_id: open.student.id, url, class_id: classId }) : undefined}
          onCloseTab={may.control ? t => api.post('/extension/close-tab-request', { student_id: open.student.id, tab_id: t?.id, url: t?.url, class_id: classId }) : undefined}
          onMessage={may.chat ? () => chat.mutate(open.student.id) : undefined}
          history={may.activity ? <SessionHistoryPanel studentId={open.student.id} lesson={lesson} limit={100} live className="max-h-72" /> : null} />
      )}
    </div>
  );
}
