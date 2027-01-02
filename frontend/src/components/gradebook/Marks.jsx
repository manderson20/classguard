import { Icon } from '@mdi/react';
import { mdiCheckBold, mdiCircleHalfFull, mdiCloseThick, mdiDebugStepOver, mdiMinus, mdiPencilOutline } from '@mdi/js';

// How an answer went, always as an icon and a number or word, never only a color
export const STATES = {
  right:    ['Right', mdiCheckBold, 'text-green-800 bg-green-50'],
  part:     ['Partly Right', mdiCircleHalfFull, 'text-amber-800 bg-amber-50'],
  wrong:    ['Wrong', mdiCloseThick, 'text-red-700 bg-red-50'],
  grade:    ['Not Graded Yet', mdiPencilOutline, 'text-primary-700 bg-primary-50'],
  none:     ['Not Answered', mdiMinus, 'text-slate-600'],
  left_out: ['Left Out', mdiDebugStepOver, 'text-slate-600'],
};
const color = state => STATES[state][2].split(' ')[0];

export function Legend({ cells }) {
  const used = new Set(cells.filter(Boolean).map(c => c.state));
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {Object.entries(STATES).filter(([key]) => used.has(key)).map(([key, [text, icon]]) => (
        <li key={key} className={`inline-flex items-center gap-1.5 font-medium ${color(key)}`}><Icon path={icon} size={0.65} />{text}</li>
      ))}
    </ul>
  );
}

// One student's result for one question. small: without words, for a phone
export function Mark({ cell, small }) {
  if (!cell) return <span className="flex items-center justify-center h-9 text-slate-400" title="Doesn't count">·</span>;
  const [text, icon, look] = STATES[cell.state];
  return (
    <span title={cell.by_hand ? `${text}, graded by hand` : text} className={`flex items-center justify-center gap-1.5 h-9 rounded-md text-sm font-semibold ${look}`}>
      <Icon path={icon} size={0.65} title={text} />{cell.state === 'grade' ? !small && 'Grade' : cell.state === 'left_out' ? !small && 'Left Out' : cell.score}
    </span>
  );
}

export const MarkIcon = ({ state }) => <Icon path={STATES[state][1]} size={0.6} title={STATES[state][0]} className={color(state)} />;

// A share of a class or section, such as 64%
export function Percent({ value, large }) {
  if (value === null || value === undefined) return <span className="flex items-center justify-center h-9 text-slate-500">—</span>;
  const [, icon, look] = STATES[value < 50 ? 'wrong' : value < 75 ? 'part' : 'right'];
  return <span className={`flex items-center justify-center gap-1.5 h-9 rounded-md font-semibold ${large ? 'text-base' : 'text-sm'} ${look}`}><Icon path={icon} size={0.6} />{value}%</span>;
}
