import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiDownloadOutline, mdiShieldAccountOutline } from '@mdi/js';
import api from '../../lib/api';
import { tell } from '../../lib/ask';
import { downloadFile } from '../../lib/download';
import Choice from '../../components/page/Choice';
import EmptyRow from '../../components/page/EmptyRow';
import Numbers from '../../components/page/Numbers';
import PageHeader from '../../components/page/PageHeader';
import Tabs from '../../components/page/Tabs';

const KINDS = {
  sites:    { tab: 'Sites',    one: 'Site',   times: 'Pages Opened', all: 'Pages Opened', different: 'Different Sites',    few: ['site', 'sites'] },
  searches: { tab: 'Searches', one: 'Search', times: 'Times',        all: 'Searches',     different: 'Different Searches', few: ['search', 'searches'] },
  videos:   { tab: 'Videos',   one: 'Video',  times: 'Times',        all: 'Videos Opened', different: 'Different Videos',  few: ['video', 'videos'] },
};
const LISTED = 100;

// The day on this computer's clock, as a date field wants it.
const day = (ago = 0) => new Date(Date.now() - ago * 86_400_000).toLocaleDateString('en-CA');

function Share({ value, of }) {
  return (
    <div className="flex items-center gap-3">
      <span className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-primary-100">
        <span className="block h-full rounded-full bg-primary-600" style={{ width: `${of ? Math.min(100, (value / of) * 100) : 0}%` }} />
      </span>
      <span className="w-14 text-right tabular-nums text-slate-700">{value.toLocaleString()}</span>
    </div>
  );
}

// What is chosen is in the address, so Back and a saved link work.
export default function WebActivityPage() {
  const [params, setParams] = useSearchParams();
  const [making, setMaking] = useState(null);
  const show = (next) => setParams(now => Object.fromEntries(Object.entries({ ...Object.fromEntries(now), ...next }).filter(([, v]) => v)));

  const kind   = Object.hasOwn(KINDS, params.get('list')) ? params.get('list') : 'sites';
  const words  = KINDS[kind];
  const order  = params.get('order') === 'visits' ? 'visits' : 'students';
  const school = params.get('school') || '';
  const own    = params.has('from');
  const days   = params.get('days') === '30' ? '30' : '7';
  const from   = own ? params.get('from') : day(days - 1);
  const to     = own ? params.get('to') || day() : day();
  const valid  = !!from && from <= to;
  const search = new URLSearchParams({ from, to, ...(school && { school }) });

  const { data: schools = [] } = useQuery({ queryKey: ['schools', 'web_activity.view'], queryFn: () => api.get('/schools?for=web_activity.view') });
  const { data, error, isFetching, isPlaceholderData } = useQuery({
    queryKey: ['web-activity', kind, String(search)], enabled: valid, retry: false, staleTime: 300_000,
    queryFn: () => api.get(`/web-activity?kind=${kind}&${search}`),
    // Another school or period may still show the old list, but never another kind of list.
    placeholderData: (before, last) => (last?.queryKey[1] === kind ? keepPreviousData(before) : undefined),
  });
  const items = [...(data?.items || [])].sort((a, b) => b[order] - a[order] || b.students - a.students || b.visits - a.visits).slice(0, LISTED);
  const most  = Math.max(1, ...items.map(i => i.students));

  const save = async (format) => {
    setMaking(format);
    await downloadFile(`/web-activity/export?format=${format}&${search}`, `web-activity-${from}-to-${to}.${format}`).catch(err => tell(err.message));
    setMaking(null);
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Web Activity" actions={['csv', 'pdf'].map(format => (
        <button key={format} type="button" className={`${format === 'pdf' ? 'btn-primary' : 'btn-secondary'} inline-flex items-center gap-1.5`} disabled={!valid || !!making} onClick={() => save(format)}>
          <Icon path={mdiDownloadOutline} size={0.7} />{making === format ? 'Making File…' : format === 'pdf' ? 'PDF' : 'Spreadsheet'}
        </button>
      ))}>
        The sites, searches and videos that most students used in Chrome.
      </PageHeader>
      <Tabs tabs={Object.entries(KINDS).map(([key, k]) => [key, k.tab])} value={kind} onChange={list => show({ list })} />

      <div className="flex flex-wrap items-center gap-3 mb-5">
        {(schools.length > 1 || school) && (
          <select className="input w-auto! max-w-full" aria-label="School" value={school} onChange={e => show({ school: e.target.value })}>
            <option value="">All Schools</option>
            {schools.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        )}
        <Choice label="Time" options={[['7', '7 Days'], ['30', '30 Days'], ['own', 'Choose Dates']]} value={own ? 'own' : days}
          onChange={value => show(value === 'own' ? { from, to, days: '' } : { days: value, from: '', to: '' })} />
        {own && (
          <div className="flex items-center gap-2">
            <input type="date" className="input w-auto!" aria-label="Start Date" value={from} max={to} onChange={e => e.target.value && show({ from: e.target.value, to })} />
            <span className="text-sm text-slate-500">to</span>
            <input type="date" className="input w-auto!" aria-label="End Date" value={to} min={from} max={day()} onChange={e => e.target.value && show({ to: e.target.value })} />
          </div>
        )}
      </div>

      {error && <p role="alert" className="card p-5 mb-5 text-sm text-red-700">{error.message}</p>}
      <Numbers items={[
        ['Students', data?.students],
        [words.all, data?.visits],
        [words.different, data?.different],
      ]} />

      <p className="flex items-start gap-2 mb-4 text-sm text-slate-600">
        <Icon path={mdiShieldAccountOutline} size={0.8} className="flex-shrink-0 text-slate-500" />
        <span>
          Only what at least {data?.fewest ?? 5} different students used is listed, so a line never points to one student.
          {data?.hidden > 0 && ` ${data.hidden.toLocaleString()} ${words.few[data.hidden === 1 ? 0 : 1]} used by fewer students ${data.hidden === 1 ? 'isn’t' : 'aren’t'} shown.`}
          {data?.since && ` ClassHawk has no history from before ${new Date(data.since).toLocaleDateString([], { dateStyle: 'long' })}.`}
        </span>
      </p>

      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-bold text-slate-900">Top {words.tab}</h2>
        <Choice label="Order" options={[['students', 'Most Students'], ['visits', kind === 'sites' ? 'Most Pages' : 'Most Often']]} value={order} onChange={value => show({ order: value })} />
      </div>
      <div className={`table-card table-stack ${isPlaceholderData ? 'opacity-60' : ''}`} aria-busy={isFetching}>
        <table>
          <thead>
            <tr>
              <th className="w-12">#</th><th>{words.one}</th>{kind === 'searches' && <th>Where</th>}
              <th className="w-64">Students</th><th className="text-right!">{words.times}</th><th className="text-right!">Blocked</th>
            </tr>
          </thead>
          <tbody>
            {!items.length && (
              <EmptyRow loading={isFetching} columns={6}>
                {data?.few ? 'Too few students used Chrome in this period to show anything.' : `Nothing that at least ${data?.fewest ?? 5} students used in this period.`}
              </EmptyRow>
            )}
            {items.map((item, i) => (
              <tr key={item.url || item.name}>
                <td className="text-slate-500 tabular-nums max-md:hidden!">{i + 1}</td>
                <td className="font-medium text-slate-900 wrap-anywhere">
                  {item.url ? <a href={item.url} target="_blank" rel="noreferrer" className="hover:text-primary-700 hover:underline">{item.name}</a> : item.name}
                </td>
                {kind === 'searches' && <td data-label="Where" className="text-slate-500">{item.where?.join(', ')}</td>}
                <td data-label="Students"><Share value={item.students} of={most} /></td>
                <td data-label={words.times} className="md:text-right tabular-nums">{item.visits.toLocaleString()}</td>
                <td data-label="Blocked" className={`md:text-right tabular-nums ${item.blocked ? 'text-red-700' : 'text-slate-400'}`}>{item.blocked.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
