import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';

const STAGES = {
  first: 'Email', district: 'Email to the District List, because nobody had started', nobody: '“Nobody has responded” email', review: 'Morning reminder email',
};
const DECISIONS = { resolved: 'Marked as Resolved', dismissed: 'Marked as Not a Concern' };
const LEVELS = { urgent: 'Urgent', review: 'Needs Review', background: 'Background' };

function say({ kind, who, detail: d }) {
  const by = ` by ${who || 'a deleted account'}`;
  const where = [d.source, d.host].filter(Boolean).join(', ');
  switch (kind) {
    case 'matched': return [`Matched as ${LEVELS[d.level]}`, [d.rule, where].filter(Boolean).join('. ')];
    case 'raised':  return [`Raised to ${LEVELS[d.level]}`, [d.rule, where].filter(Boolean).join('. ')];
    case 'urgent':  return ['Red banner shown to signed-in staff'];
    case 'message': return ['The student was sent the help message'];
    case 'email':   if (!d.to.length) return ['No email: nobody is set up to get one', null, true];
      return [`${STAGES[d.stage] || 'Email'} ${d.accepted ? 'accepted by the mail server' : 'NOT sent'}`,
      [d.to.join(', '), d.reason, d.rejected && `Refused: ${d.rejected.join(', ')}`].filter(Boolean).join('. '), !d.accepted];
    case 'opened':   return [`Opened${by}`];
    case 'started':  return [`Started${by}`, d.notes];
    case 'assigned': return [`Assigned${by}`, d.notes];
    case 'decided':  return [`${DECISIONS[d.decision]}${by}`, d.notes];
    case 'reopened': return [`Opened again${by}`, d.notes];
    case 'notes':    return [`Notes changed${by}`, d.notes || 'The notes were cleared.'];
    default: return [kind];
  }
}

// What happened with a safety alert. Nobody can change these lines.
export default function AlertHistory({ id, version }) {
  const { data, error } = useQuery({ queryKey: ['alert-history', id, version], queryFn: () => api.get(`/extension/screenshots/${id}/history`), placeholderData: old => old });
  if (error) return <p role="alert" className="text-sm text-red-600 mt-4">{error.message}</p>;
  if (!data?.history.length) return null;
  return (
    <div className="mt-5 text-sm">
      <h3 className="font-semibold text-slate-900">History</h3>
      <ul className="mt-2 border-l-2 border-slate-200 pl-4 space-y-2.5">
        {data.history.map(line => {
          const [what, more, bad] = say(line);
          return (
            <li key={line.id}>
              <span className={`font-medium ${bad ? 'text-red-700' : 'text-slate-900'}`}>{what}</span>{' '}
              <span className="text-xs text-slate-500">{new Date(line.at).toLocaleString()}</span>
              {more && <p className="text-slate-600 break-words whitespace-pre-line">{more}</p>}
            </li>
          );
        })}
      </ul>
      <p className="text-xs text-slate-500 mt-2">An accepted email doesn&rsquo;t prove that anyone read it. These lines can&rsquo;t be edited.</p>
    </div>
  );
}
