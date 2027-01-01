const LEVELS = {
  urgent: ['Urgent', 'bg-red-100 text-red-700'],
  review: ['Review', 'bg-amber-100 text-amber-800'],
};
const STATUSES = {
  new:        ['Waiting for Review', 'bg-blue-100 text-blue-700'],
  follow_up:  ['Following Up', 'bg-purple-100 text-purple-700'],
  resolved:   ['Resolved', 'bg-green-100 text-green-700'],
  no_concern: ['No Concern', 'bg-slate-100 text-slate-600'],
};

function Badge({ entry }) {
  if (!entry) return null;
  return <span className={`inline-flex px-2 py-0.5 rounded text-xs font-medium whitespace-nowrap ${entry[1]}`}>{entry[0]}</span>;
}

export const LevelBadge  = ({ level })  => <Badge entry={LEVELS[level]} />;
export const StatusBadge = ({ status }) => <Badge entry={STATUSES[status]} />;
