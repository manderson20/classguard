import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiEyeOutline } from '@mdi/js';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

// On every staff page while Passive Mode is on, and always in view: it can't be
// dismissed, and has no button that would start blocking. Orange is only for
// this bar. Its text is dark, because white on orange is hard to read.
export default function PassiveModeBanner() {
  const { can } = useAuth();
  const { data } = useQuery({
    queryKey: ['passive-mode', 'status'],
    queryFn:  () => api.get('/passive-mode/status'),
    enabled:  can('dry_run.view'),
    refetchInterval: 30_000,
  });
  if (!data?.on) return null;

  return (
    <div role="status" className="sticky top-0 z-30 flex-shrink-0 bg-orange-500 text-slate-950 border-b-2 border-orange-700 px-4 py-2 flex items-center gap-x-3 gap-y-1">
      <Icon path={mdiEyeOutline} size="1.25em" className="flex-shrink-0" />
      <span className="min-w-0 text-sm">
        <span className="font-semibold">Passive Mode is on: ClassGuard isn’t blocking websites{data.test_classes > 0 && `, except for ${data.test_classes} test class${data.test_classes === 1 ? '' : 'es'}`}</span>
        {data.ends_at && <span className="ml-3">Ends at {new Date(data.ends_at).toLocaleTimeString([], { timeStyle: 'short' })}</span>}
      </span>
      {can('passive_results.view') && (
        <Link to="/admin/passive-mode" className="ml-auto flex-shrink-0 inline-flex items-center font-semibold text-sm underline hover:no-underline pointer-coarse:min-h-11 pointer-coarse:-my-2">Details</Link>
      )}
    </div>
  );
}
