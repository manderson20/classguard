import Status from './page/Status';

const LEVELS = {
  urgent: ['bad', 'Urgent'],
  review: ['warn', 'Review'],
};
const STATUSES = {
  new:        ['wait', 'Waiting for Review'],
  follow_up:  ['info', 'Following Up'],
  resolved:   ['good', 'Resolved'],
  no_concern: ['off', 'No Concern'],
};

const show = entry => entry && <Status kind={entry[0]}>{entry[1]}</Status>;

export const LevelBadge  = ({ level })  => show(LEVELS[level]) || null;
export const StatusBadge = ({ status }) => show(STATUSES[status]) || null;
