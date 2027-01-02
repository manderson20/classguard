import { Icon } from '@mdi/react';
import { mdiCheck, mdiEyeOffOutline, mdiEyeOutline, mdiFlag, mdiFlagOutline } from '@mdi/js';
import SlideBox, { Dot, Drawing, spot } from './SlideBox';

const ICON_BUTTON = 'inline-flex items-center justify-center rounded-lg p-1.5 text-slate-500 hover:bg-slate-200 hover:text-slate-900 flex-shrink-0 pointer-coarse:min-h-11 pointer-coarse:min-w-11';

// Flag an answer, or keep it off the class screen
export function AnswerButtons({ answer, onFlag, onHide, hidden }) {
  const hide = hidden ? 'Show to class again' : 'Hide from class';
  const flag = answer.is_flagged ? 'Unflag' : 'Flag';
  return (
    <span className="inline-flex flex-shrink-0 -my-1.5">
      {!hidden && <button type="button" onClick={() => onFlag(answer)} className={ICON_BUTTON} title={flag} aria-label={flag}><Icon path={answer.is_flagged ? mdiFlag : mdiFlagOutline} size={0.75} className={answer.is_flagged ? 'text-amber-600' : ''} /></button>}
      <button type="button" onClick={() => onHide(answer)} className={ICON_BUTTON} title={hide} aria-label={hide}><Icon path={hidden ? mdiEyeOutline : mdiEyeOffOutline} size={0.75} /></button>
    </span>
  );
}

// Every drawing on its own slide. nameOf and actions are left out on the class screen.
export function DrawingGrid({ answers, picture, nameOf, actions, large }) {
  return (
    <div className={`grid gap-3 ${large ? 'sm:grid-cols-2 lg:grid-cols-3' : 'grid-cols-2 lg:grid-cols-3'}`}>
      {answers.map(a => (
        <figure key={a.id || a.student_id} className={`rounded-xl overflow-hidden ring-1 bg-white ${a.is_flagged ? 'ring-2 ring-amber-400' : 'ring-slate-300'}`}>
          <SlideBox picture={picture} alt="">{height => <Drawing items={a.drawing?.items} height={height} />}</SlideBox>
          {nameOf && (
            <figcaption className="flex flex-wrap items-center justify-between gap-x-2 gap-y-3 px-3 py-2 text-sm font-medium text-slate-800 border-t border-slate-200">
              <span className="truncate flex-1 min-w-24">{nameOf(a)}</span>{actions?.(a)}
            </figcaption>
          )}
        </figure>
      ))}
    </div>
  );
}

// The markers of everyone on one slide
export function MarkersOnSlide({ answers, picture, markers = [''], nameOf }) {
  const named = markers.some(Boolean);
  return (
    <div>
      <SlideBox picture={picture} alt="" className="rounded-xl ring-1 ring-slate-300">
        {height => answers.flatMap(a => (a.drawing?.places || []).map(p => (
          <span key={`${a.student_id}-${p.i}`} title={nameOf ? [nameOf(a), markers[p.i]].filter(Boolean).join(': ') : undefined}
            className="absolute -translate-x-1/2 -translate-y-1/2 opacity-85 hover:z-10 hover:opacity-100" style={spot(p, height)}><Dot index={p.i} small={answers.length > 12} /></span>
        )))}
      </SlideBox>
      {named && (
        <ul className="flex flex-wrap gap-x-5 gap-y-2 mt-3">
          {markers.map((m, i) => <li key={i} className="inline-flex items-center gap-2 text-sm font-medium text-slate-800"><Dot index={i} small />{m || `Marker ${i + 1}`}</li>)}
        </ul>
      )}
    </div>
  );
}

// How often each number was given. The right one is marked only for the teacher.
export function NumberBars({ answers, showRight, large }) {
  const counts = new Map();
  for (const a of answers) counts.set(a.numeric_value, { value: a.numeric_value, right: a.is_right, count: (counts.get(a.numeric_value)?.count || 0) + 1 });
  const all = [...counts.values()];
  const rows = all.sort((a, b) => b.count - a.count).slice(0, 12).sort((a, b) => a.value - b.value);
  const most = Math.max(...rows.map(r => r.count), 1);
  if (!rows.length) return null;
  const mean = answers.reduce((sum, a) => sum + a.numeric_value, 0) / answers.length;
  const graded = showRight && answers.some(a => a.is_right !== null && a.is_right !== undefined);
  return (
    <div>
      <table className={`w-full ${large ? 'text-xl' : 'text-sm'}`}>
        <tbody>
          {rows.map(r => (
            <tr key={r.value}>
              <th scope="row" className={`w-px whitespace-nowrap text-right pr-3 py-1 font-semibold ${showRight && r.right ? 'text-green-700' : 'text-slate-800'}`}>
                {showRight && r.right && <Icon path={mdiCheck} size={0.7} className="inline mr-1" title="Right" />}{r.value.toLocaleString(undefined, { maximumFractionDigits: 6 })}
              </th>
              <td className="py-1"><span className={`block rounded ${large ? 'h-7' : 'h-4'} ${showRight && r.right ? 'bg-green-500' : 'bg-primary-500'}`} style={{ width: `${r.count / most * 100}%` }} /></td>
              <td className="w-px pl-3 py-1 text-slate-700 tabular-nums">{r.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className={`mt-2 text-slate-600 ${large ? 'text-lg' : 'text-sm'}`}>
        Average {mean.toLocaleString(undefined, { maximumFractionDigits: 2 })}
        {graded && ` · ${answers.filter(a => a.is_right).length} of ${answers.length} right`}
        {all.length > rows.length && ` · ${all.length - rows.length} more numbers not shown`}
      </p>
    </div>
  );
}
