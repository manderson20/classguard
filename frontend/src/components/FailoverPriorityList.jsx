import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { byFailover } from '../lib/failoverOrder';

// Who holds the shared address. The primary always comes first; if it stops, the
// working server with the highest number takes over (see withVrrpPriority in
// backend/src/services/keepalived.js).
export default function FailoverPriorityList() {
  const qc = useQueryClient();
  const isSuperAdmin = useAuth().user?.role === 'superadmin';
  const { data: nodes = [] } = useQuery({
    queryKey: ['ha-nodes'],
    queryFn:  () => api.get('/ha/nodes'),
  });

  const setPriority = useMutation({
    mutationFn: ({ nodeId, failover_priority }) => api.put(`/ha/nodes/${nodeId}/priority`, { failover_priority }),
    onSuccess:  () => qc.invalidateQueries({ queryKey: ['ha-nodes'] }),
  });

  const active = nodes.filter(n => n.is_active);
  const sorted = [...active].sort(byFailover);

  return (
    <div>
      <div className="mb-3">
        <h3 className="font-semibold text-slate-900">Failover Order</h3>
        <span className="text-sm text-slate-500">The primary holds the shared address whenever it works. If it stops, the highest number takes over.</span>
      </div>
      <div className="border border-slate-200 rounded-lg divide-y divide-slate-100 max-w-xl">
        {sorted.length === 0 && (
          <div className="px-3 py-3 text-xs text-slate-500">No active nodes yet</div>
        )}
        {sorted.map((n, i) => (
          <div key={n.node_id} className="flex items-center gap-3 px-3 py-2">
            <span className="text-xs font-mono text-slate-500 w-6 flex-shrink-0">#{i + 1}</span>
            <span className="text-sm text-slate-800 flex-1 truncate">{n.hostname || n.node_id}</span>
            {n.ha_role === 'primary' ? <span className="text-xs text-slate-500">Primary, always first</span> : (
              <input
                type="number"
                aria-label={`Priority of ${n.hostname || n.node_id}`}
                disabled={!isSuperAdmin}
                className="border border-slate-300 rounded-lg px-2 py-1 pointer-coarse:min-h-11 text-xs w-20 text-right focus:outline-none focus:ring-1 focus:ring-primary-500"
                defaultValue={n.failover_priority ?? 100}
                min={1}
                max={255}
                onBlur={e => {
                  const v = parseInt(e.target.value, 10);
                  if (Number.isInteger(v) && v !== n.failover_priority) {
                    setPriority.mutate({ nodeId: n.node_id, failover_priority: v });
                  }
                }}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
