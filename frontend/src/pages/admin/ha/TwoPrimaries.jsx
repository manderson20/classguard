import { useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';

// An old primary that comes back after another server was promoted only finds
// out by asking that server (see replaced.js in the backend). Shown on every page here.
export default function TwoPrimaries() {
  const { data: status } = useQuery({
    queryKey: ['ha-split-brain'],
    queryFn:  () => api.get('/ha/split-brain-status'),
    refetchInterval: 15_000,
  });
  if (!status?.detected) return null;
  const { replaced_by: by, replaces = [] } = status;
  const box = 'bg-red-50 border border-red-300 rounded-xl p-4 mb-5 text-sm text-red-900';
  const addAgain = (
    <ol className="list-decimal ml-5 mt-2 space-y-1">
      <li>On the new primary, open this page and click <strong>Add Server</strong> to get an invite.</li>
      <li>On the old server, open this page at its own address and use <strong>Join a Cluster</strong> with that invite. Everything stored on it is replaced with a copy from this primary.</li>
    </ol>
  );
  if (by) {
    return (
      <div className={box}>
        <p className="font-semibold mb-1">{by.node_id} took over from this server</p>
        <p>
          This server was away, and {by.node_id} is the primary now. DHCP and the shared address stay off here, so
          the two don't get in each other's way. Don't change anything on this server: its data is no longer
          up to date, and adding it to the cluster again replaces it with a copy from {by.node_id}.
        </p>
        {addAgain}
        <p className="mt-2">If {by.node_id} took over by mistake, turn it off first, then restart this server.</p>
      </div>
    );
  }
  if (replaces.length) {
    return (
      <div className={box}>
        <p className="font-semibold mb-1">The old primary, {replaces.map(r => r.node_id).join(', ')}, is on again</p>
        <p>
          This server took over and is the primary now. The old one still has its own copy of the data, which
          no longer gets any changes. Add it to the cluster again, or turn it off.
        </p>
        {addAgain}
      </div>
    );
  }
  return (
    <div className={box}>
      <p className="font-semibold mb-1">Two primary servers</p>
      <p>
        Another server in the cluster is also a primary right now. They don't copy from each other, and their
        data may already differ. Decide which one to keep and turn the other one off.
      </p>
    </div>
  );
}
