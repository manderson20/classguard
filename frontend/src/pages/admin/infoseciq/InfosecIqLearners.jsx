import { Fragment, useEffect, useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { csvCell } from '../../../lib/spreadsheet';
import { tell } from '../../../lib/ask';
import api from '../../../lib/api';
import EmptyRow from '../../../components/page/EmptyRow';
import PageHeader from '../../../components/page/PageHeader';
import Pager from '../../../components/page/Pager';
import Status from '../../../components/page/Status';
import { Progress, Risk, SortHeader, fmtDate } from './parts';

const PAGE = 50;

function PhishingHistory({ email }) {
  const { data, isLoading, error } = useQuery({
    queryKey: ['infoseciq-learner', email],
    queryFn: () => api.get(`/infoseciq/learners/by-email/${encodeURIComponent(email)}`),
  });
  const history = data?.phishing_history || [];
  if (error) return <p role="alert" className="text-sm text-red-600">{error.message}</p>;
  if (!history.length) return <p className="text-sm text-slate-500">{isLoading ? 'Loading…' : 'No phishing campaign history found.'}</p>;
  return (
    <ul className="space-y-1.5">
      {history.map((h, i) => (
        <li key={i} className="flex flex-wrap items-center gap-x-4 gap-y-0.5">
          <span className="font-medium text-slate-900">{h.campaign_name || '—'}</span>
          <span>Sent {fmtDate(h.sent_at)}</span>
          {h.opened_at && <span>Opened {fmtDate(h.opened_at)}</span>}
          {h.clicked_at && <Status kind="bad">Clicked {fmtDate(h.clicked_at)}</Status>}
          {h.reported_at && <Status kind="good">Reported {fmtDate(h.reported_at)}</Status>}
        </li>
      ))}
    </ul>
  );
}

const SORTS = [
  ['risk_score', 'Risk Score'],
  ['training_completion_pct', 'Completion %'],
  ['last_name', 'Name'],
  ['phishing_susceptibility', 'Phish Susceptibility'],
];
const COLUMNS = [
  ['last_name', 'Name / Email'], ['department', 'Department'], ['training_completion_pct', 'Completion'],
  ['risk_score', 'Risk Score'], ['phishing_susceptibility', 'Phish Susceptibility'], ['last_activity_at', 'Last Activity'],
];

const CSV = [
  ['Email', l => l.email], ['First Name', l => l.first_name], ['Last Name', l => l.last_name], ['Department', l => l.department],
  ['Completion %', l => l.training_completion_pct], ['Risk Score', l => l.risk_score], ['Phish Susceptibility %', l => l.phishing_susceptibility],
  ['Courses Assigned', l => l.courses_assigned], ['Courses Completed', l => l.courses_completed],
  ['Last Activity', l => l.last_activity_at && new Date(l.last_activity_at).toISOString()],
];

export default function InfosecIqLearners() {
  const [typed, setTyped]   = useState('');
  const [q, setQ]           = useState('');
  const [dept, setDept]     = useState('');
  const [sort, setSort]     = useState('risk_score');
  const [order, setOrder]   = useState('desc');
  const [page, setPage]     = useState(1);
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    const timer = setTimeout(() => { setQ(typed); setPage(1); }, 350);
    return () => clearTimeout(timer);
  }, [typed]);

  const filters = { sort, order, ...(q && { q }), ...(dept && { dept }) };
  const { data, isLoading, error } = useQuery({
    queryKey: ['infoseciq-learners', filters, page],
    queryFn: () => api.get(`/infoseciq/learners?${new URLSearchParams({ ...filters, limit: PAGE, offset: (page - 1) * PAGE })}`),
    placeholderData: keepPreviousData,
  });
  const learners = data?.learners || [];
  const total    = data?.total || 0;

  const sortBy = (field, direction) => { setSort(field); setOrder(direction); setPage(1); };
  const header = { sort, order, onSort: f => sortBy(f, sort === f && order === 'desc' ? 'asc' : 'desc') };

  const exportCsv = async () => {
    try {
      const all = await api.get(`/infoseciq/learners?${new URLSearchParams({ ...filters, limit: 9999 })}`);
      const lines = [CSV.map(([name]) => name), ...all.learners.map(l => CSV.map(([, value]) => csvCell(value(l) ?? '')))];
      const url  = URL.createObjectURL(new Blob([lines.map(l => l.join(',')).join('\n')], { type: 'text/csv' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'infoseciq-learners.csv';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      tell('The export didn’t work', err.message);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Infosec IQ: Learners" actions={<button type="button" className="btn-secondary" onClick={exportCsv}>Export CSV</button>}>
        Select someone to see their phishing tests.
      </PageHeader>

      <div className="grid sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4">
        <input type="search" className="input sm:w-72!" value={typed} onChange={e => setTyped(e.target.value)} placeholder="Search Name or Email…" aria-label="Search name or email" />
        <select className="input sm:w-52!" aria-label="Department" value={dept} onChange={e => { setDept(e.target.value); setPage(1); }}>
          <option value="">All Departments</option>
          {(data?.departments || []).map(d => <option key={d}>{d}</option>)}
        </select>
        <select className="input md:hidden" aria-label="Sort" value={`${sort}:${order}`} onChange={e => sortBy(...e.target.value.split(':'))}>
          {[['desc', 'High First'], ['asc', 'Low First']].map(([dir, text]) => SORTS.map(([field, name]) => (
            <option key={field + dir} value={`${field}:${dir}`}>{name} ({text})</option>
          )))}
        </select>
        {data && <span className="text-sm text-slate-500">{total.toLocaleString()} learner{total === 1 ? '' : 's'}</span>}
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr>{COLUMNS.map(([field, name]) => <SortHeader key={field} field={field} {...header}>{name}</SortHeader>)}</tr></thead>
          <tbody>
            {!learners.length && !error && <EmptyRow loading={isLoading} columns={6}>No learners found.</EmptyRow>}
            {learners.map(l => {
              const open = openId === l.id;
              return (
                <Fragment key={l.id}>
                  <tr className="cursor-pointer" onClick={() => setOpenId(open ? null : l.id)}>
                    <td>
                      <button type="button" aria-expanded={open} className="font-semibold text-primary-700 hover:underline text-left">{l.first_name} {l.last_name}</button>
                      <span className="block text-xs text-slate-500 break-all">{l.email}</span>
                    </td>
                    <td>{l.department}</td>
                    <td><Progress value={l.training_completion_pct} /></td>
                    <td data-label="Risk Score"><Risk score={l.risk_score} /></td>
                    <td data-label="Phish Susceptibility">{l.phishing_susceptibility != null ? `${l.phishing_susceptibility}%` : '—'}</td>
                    <td className="whitespace-nowrap" data-label="Last Activity">{l.last_activity_at ? new Date(l.last_activity_at).toLocaleString() : '—'}</td>
                  </tr>
                  {open && (
                    <tr className="bg-slate-50">
                      <td colSpan={6}>
                        <p className="font-semibold text-slate-900 mb-2">Phishing Campaign History</p>
                        <PhishingHistory email={l.email} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={Math.ceil(total / PAGE)} onChange={setPage} />
    </div>
  );
}
