import { Icon } from '@mdi/react';
import { mdiAlertOutline, mdiCheckCircleOutline, mdiClockOutline, mdiCloseCircleOutline, mdiInformationOutline, mdiMinusCircleOutline } from '@mdi/js';

const KINDS = {
  good: [mdiCheckCircleOutline, 'text-green-700'],
  wait: [mdiClockOutline, 'text-amber-700'],
  warn: [mdiAlertOutline, 'text-amber-700'],
  bad:  [mdiCloseCircleOutline, 'text-red-700'],
  info: [mdiInformationOutline, 'text-primary-700'],
  off:  [mdiMinusCircleOutline, 'text-slate-500'],
};

// A status as an icon and a word, so it never depends on color alone.
export default function Status({ kind, title, children }) {
  const [path, color] = KINDS[kind];
  return (
    <span title={title} className={`inline-flex items-center gap-1.5 font-medium whitespace-nowrap ${color}`}>
      <Icon path={path} size={0.7} className="flex-shrink-0" />{children}
    </span>
  );
}
