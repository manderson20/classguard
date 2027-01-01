import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiApple, mdiFilterOutline, mdiLaptop } from '@mdi/js';
import { useAuth } from '../../contexts/AuthContext';
import { DEVICES, classTitle, endsText, periodName } from '../../lib/classes';
import { canInAnyClass } from '../../lib/access';
import { lessonSummary, many } from '../../lib/filters';
import { EndsSelect, FilterSelect, StartButton, useStartClass } from './StartFields';

export default function ClassCard({ cls, color, now, onEnd, ending }) {
  const { user, can } = useAuth();
  const state = useStartClass(cls);
  const lesson = cls.active_lesson;
  const title = classTitle(cls);
  const mayTeach = can('my_classes.edit') && (cls.mine || canInAnyClass(user, 'my_classes.edit'));
  const others = !cls.mine || cls.co_teachers?.length ? [cls.teacher_name, ...(cls.co_teachers || [])].filter(Boolean) : [];
  return (
    <article aria-label={title} className={`card overflow-hidden flex flex-col ${lesson ? 'ring-2 ring-emerald-500' : ''}`}>
      <div className="h-1.5" style={{ background: color }} />
      <div className="p-4 pb-3 flex-1">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-slate-900 break-words">
              <Link to={`/classes/${cls.id}`} className="hover:text-primary-700 hover:underline">{cls.name}</Link>
            </h2>
            <p className="text-sm text-slate-500">{periodName(cls.period) || 'No period'}</p>
          </div>
          {lesson && <span className="badge-green flex-shrink-0">In session</span>}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-500 mt-3">
          <span>{many(cls.student_count, 'student')}</span>
          {DEVICES.filter(([key]) => cls.devices[key]).map(([key, label]) => (
            <span key={key} className="flex items-center gap-1" title="What students last used in the past 30 days">
              <Icon path={key === 'mac' ? mdiApple : mdiLaptop} size={0.6} />{many(cls.devices[key], label)}
            </span>
          ))}
        </div>
        {others.length > 0 && <p className="text-xs text-slate-500 mt-1.5">Taught by {others.join(', ')}</p>}
      </div>
      <div className="border-t border-slate-100 p-4 pt-3">
        {lesson ? (
          <>
            <p className="text-xs text-slate-500">{endsText(lesson, now)}</p>
            <p className="text-sm text-slate-700 mt-1 mb-3 flex items-center gap-1.5">
              <Icon path={mdiFilterOutline} size={0.65} className="text-emerald-600 flex-shrink-0" /><span className="truncate">{lessonSummary(lesson)}</span>
            </p>
            <div className="flex gap-2">
              <Link to={`/classes/${cls.id}/lesson`} className="btn-primary flex-1 justify-center" aria-label={`View class: ${title}`}>View Class</Link>
              {mayTeach && (
                <button type="button" className="btn-secondary !text-red-700" disabled={ending} onClick={() => onEnd(cls)} aria-label={`End class: ${title}`}>End Class</button>
              )}
            </div>
          </>
        ) : mayTeach ? (
          <>
            <div className="grid grid-cols-2 gap-2 mb-3">
              <label className="min-w-0"><span className="block text-xs text-slate-500 mb-1">Ends</span>
                <EndsSelect tight cls={cls} value={state.choice.ends} onChange={ends => state.set({ ends })} /></label>
              <label className="min-w-0"><span className="block text-xs text-slate-500 mb-1">Filter</span>
                <FilterSelect tight state={state} /></label>
            </div>
            <StartButton state={state} label={`Start class: ${title}`} />
          </>
        ) : <p className="text-sm text-slate-500">Not in session</p>}
      </div>
    </article>
  );
}
