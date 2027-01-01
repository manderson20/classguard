import { Icon } from '@mdi/react';
import {
  mdiAlertCircleOutline, mdiApple, mdiCloseBoxOutline, mdiDotsHorizontal, mdiFilterOutline, mdiFlagOutline,
  mdiHandBackRightOutline, mdiLaptop, mdiLockOutline, mdiShieldLockOutline, mdiTargetVariant, mdiWifiOff,
} from '@mdi/js';
import { DEVICES, clockTime } from '../../lib/classes';
import { lessonSummary } from '../../lib/filters';
import { frameAgeMs } from '../../lib/useLiveFrames';
import { hostOf } from '../../lib/live';
import Menu from './Menu';

const STALE_AFTER_MS = 20_000;
const LINK = 'ml-auto flex-shrink-0 text-primary-700 bg-white rounded px-2 py-0.5 border border-primary-600 hover:bg-primary-50 disabled:opacity-50';

function Note({ color, icon, children, action }) {
  return <div className={`px-3 py-1 text-xs font-semibold flex items-center gap-1.5 ${color}`}><Icon path={icon} size={0.6} className="flex-shrink-0" /><span className="min-w-0">{children}</span>{action}</div>;
}

const ANSWER = { pending: 'Unblock requested', approved: 'Unblock approved, try again', denied: 'Unblock not approved' };

function Screen({ s, frame, now, locked, onOpen }) {
  const middle = (icon, text, color) => <span className={`flex flex-col items-center gap-1.5 text-xs font-semibold ${color}`}><Icon path={icon} size={1.3} />{text}</span>;
  const dark = s.online && locked;
  return (
    <button type="button" onClick={onOpen} disabled={!onOpen} aria-label={`View ${s.name}’s screen`}
      className={`relative flex items-center justify-center w-full aspect-video overflow-hidden border-y border-slate-100 enabled:hover:brightness-95 ${dark ? 'bg-slate-800' : 'bg-slate-100'}`}>
      {!s.online ? middle(mdiWifiOff, 'Not online', 'text-slate-500')
        : locked ? middle(mdiLockOutline, 'Screen locked', 'text-white')
        : s.blocked && !frame ? middle(mdiCloseBoxOutline, 'This site is blocked', 'text-rose-700')
        : frame ? <img src={frame.dataUrl} alt="" className="w-full h-full object-cover object-top" />
        : <span className="text-slate-500 text-xs">Waiting for the screen…</span>}
      {s.online && !locked && frame && frameAgeMs(frame, now) > STALE_AFTER_MS && (
        <span className="absolute inset-x-0 bottom-0 bg-black/70 text-white text-[11px] py-0.5">No new picture for a while</span>
      )}
    </button>
  );
}

export default function StudentCard({ s, lesson, selected, onSelect, screens, frame, now, onOpen, menu, on, may }) {
  const { student } = s;
  const device = DEVICES.find(([type]) => type === student.device_type)?.[1];
  const mac = student.device_type === 'mac';
  const locked = !!student.screen_locked;
  const tabs = s.online ? frame?.tabs?.length : 0;
  const site = s.site || (frame?.url ? hostOf(frame.url) : '');
  const ownFilter = s.filter && lessonSummary(s.filter) !== lessonSummary(lesson);
  return (
    <article aria-label={s.name} className={`bg-white rounded-xl border ${selected ? 'border-primary-600 ring-2 ring-primary-600' : s.blocked && !s.byClass ? 'border-rose-400' : 'border-slate-200'}`}>
      <div className="px-3 h-10 pointer-coarse:h-12 flex items-center gap-2">
        <input type="checkbox" className="w-4 h-4 flex-shrink-0" checked={selected} onChange={() => onSelect(student.id)} aria-label={`Select ${s.name}`} />
        <b className="text-sm text-slate-900 truncate" title={s.name}>{s.name}</b>
        {device && <span className="ml-auto text-slate-500 flex-shrink-0" title={device}><Icon path={mac ? mdiApple : mdiLaptop} size={0.7} title={device} /></span>}
        <span className={device ? '' : 'ml-auto'}>
          <Menu label={`More for ${s.name}`} className="text-slate-500 hover:text-slate-900 flex items-center justify-center pointer-coarse:-mr-3" items={menu}><Icon path={mdiDotsHorizontal} size={0.8} /></Menu>
        </span>
      </div>
      {screens && <Screen s={s} frame={frame} now={now} locked={locked} onOpen={onOpen} />}
      {s.hand && <Note color="bg-amber-100 text-amber-900" icon={mdiHandBackRightOutline} action={may.teach && <button className={LINK} onClick={on.lowerHand}>Done</button>}>Raised a hand</Note>}
      {s.blocked && (s.byClass
        ? <Note color="bg-slate-200 text-slate-800" icon={mdiFilterOutline} action={may.teach && !s.allowedNow && <button className={LINK} disabled={on.allowing} onClick={on.allow}>Allow in Class</button>}>{s.blockedText}</Note>
        : (
          <Note color="bg-rose-100 text-rose-900" icon={mdiAlertCircleOutline}
            action={!s.request && s.mayRequest && may.request && <button className={LINK} onClick={on.request}>Request Unblock</button>}>
            <span title={s.request?.review_note || undefined}>{s.request ? ANSWER[s.request.status] : s.blockedText}</span>
          </Note>
        ))}
      {s.offTask && <Note color="bg-orange-100 text-orange-900" icon={mdiTargetVariant}>{s.offTaskText}</Note>}
      {s.restricted && <Note color="bg-amber-50 text-amber-900" icon={mdiFlagOutline}>In the Penalty Box</Note>}
      {s.penaltyAsked && !s.restricted && <Note color="bg-slate-100 text-slate-700" icon={mdiFlagOutline}>Penalty Box requested</Note>}
      {s.test && <Note color="bg-amber-50 text-amber-900" icon={mdiShieldLockOutline} action={may.endTest && <button className={LINK} onClick={on.endTest}>End Test</button>}>Lockdown test{s.test.escapes > 0 && `, tried to leave ${s.test.escapes === 1 ? 'once' : `${s.test.escapes} times`}`}</Note>}
      {ownFilter && <Note color="bg-emerald-50 text-emerald-900" icon={mdiFilterOutline}>{lessonSummary(s.filter)}</Note>}
      <div className="px-3 py-2 text-xs text-slate-600 flex justify-between gap-2">
        <span className="truncate">{s.online ? (locked && !screens ? 'Screen locked' : site || 'No page open yet') : s.seenAt ? `Last seen ${clockTime(s.seenAt)}` : 'Not seen today'}</span>
        {tabs > 0 && <span className="text-slate-500 whitespace-nowrap">{tabs === 1 ? '1 tab' : `${tabs} tabs`}</span>}
      </div>
    </article>
  );
}
