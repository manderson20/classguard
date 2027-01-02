import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';
import EmptyRow from '../../../components/page/EmptyRow';
import Pager from '../../../components/page/Pager';
import Filters, { Pick } from './Filters';

const when = (at) => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function ChangesTab({ search, params, show, time }) {
  const page = Math.max(1, Number(params.get('page')) || 1);
  const { data, isLoading, error } = useQuery({
    queryKey: ['usage-changes', String(search), page], queryFn: () => api.get(`/analytics/changes?${search}&page=${page}`), placeholderData: keepPreviousData,
  });
  if (error) return <p role="alert" className="card p-5 text-sm text-red-700">{error.message}</p>;
  return (
    <>
      <Filters time={time} schools={data?.schools} params={params} show={show}>
        <Pick label="Area" all="All Areas" options={data?.areas.map(a => [a.key, a.name])} value={params.get('area')} onChange={area => show({ area, page: '' })} />
        {data && <span className="text-sm text-slate-500">{data.total.toLocaleString()} {data.total === 1 ? 'change' : 'changes'}</span>}
      </Filters>
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>When</th><th>Who</th><th>Area</th><th>What Changed</th></tr></thead>
          <tbody>
            {!data?.changes.length && <EmptyRow loading={isLoading} columns={4}>No changes in this time.</EmptyRow>}
            {data?.changes.map(c => (
              <tr key={c.id}>
                <td className="whitespace-nowrap">{when(c.at)}</td>
                <td data-label="Who">{c.who}</td>
                <td data-label="Area">{c.area}</td>
                <td data-label="What Changed" className="text-slate-900 wrap-anywhere">
                  {c.text}
                  {c.fields?.length > 0 && <div className="text-xs text-slate-500">{c.fields.join(', ')}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages || 1} onChange={n => show({ page: String(n) })} />
    </>
  );
}
