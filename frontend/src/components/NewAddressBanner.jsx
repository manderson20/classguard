import { useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiWeb } from '@mdi/js';
import api from '../lib/api';

// For staff who still open ClassHawk at its old address, while both work
// (pages/admin/ha/SiteAddress.jsx).
export default function NewAddressBanner() {
  const { data } = useQuery({ queryKey: ['new-address'], queryFn: () => api.get('/site-address/new'), staleTime: 300_000, refetchInterval: 600_000 });
  const { hostname, pathname, search } = window.location;
  if (!data?.old || data.old !== hostname) return null;
  return (
    <div role="status" className="flex-shrink-0 bg-primary-700 text-white px-4 py-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
      <Icon path={mdiWeb} size="1.25em" className="flex-shrink-0" />
      <span className="min-w-0 flex-1"><strong>ClassHawk has a new address.</strong> Sign in there and change your bookmark: {data.new}</span>
      <a href={`https://${data.new}${pathname}${search}`} className="font-semibold underline hover:no-underline flex-shrink-0 inline-flex items-center pointer-coarse:min-h-11">Open It</a>
    </div>
  );
}
