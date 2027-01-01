import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import api from '../../../lib/api';
import { tell } from '../../../lib/ask';
import { downloadFile } from '../../../lib/download';
import Modal from '../../../components/Modal';
import Choice from '../../../components/page/Choice';
import EmptyRow from '../../../components/page/EmptyRow';
import PageHeader from '../../../components/page/PageHeader';
import Status from '../../../components/page/Status';
import { Progress, SortHeader, fmtDate } from './parts';

const GRADES = {
  A: 'bg-green-100 text-green-800',
  B: 'bg-blue-100 text-blue-800',
  C: 'bg-yellow-100 text-yellow-800',
  D: 'bg-orange-100 text-orange-800',
  F: 'bg-red-100 text-red-800',
};

function Grade({ grade, large }) {
  return (
    <span className={`inline-flex items-center justify-center font-bold rounded-lg ${GRADES[grade?.toUpperCase()] || 'bg-slate-100 text-slate-600'} ${large ? 'w-14 h-14 text-2xl' : 'w-7 h-7 text-sm'}`}>
      {grade || '—'}
    </span>
  );
}

const Phished = ({ count }) => (count ? <Status kind={count >= 3 ? 'bad' : 'warn'}>{count}×</Status> : <Status kind="good">None</Status>);

const download = (path, name) => downloadFile(path, name).catch(err => tell('The download didn’t work', err.message));

function GradeCard({ learner, onClose }) {
  const { data, isLoading } = useQuery({
    queryKey: ['infoseciq-learner', learner.email],
    queryFn: () => api.get(`/infoseciq/learners/by-email/${encodeURIComponent(learner.email)}`).catch(() => ({})),
  });
  const history = data?.phishing_history || [];
  const facts = [
    ['Grade Score', learner.grade_score ? `${learner.grade_score}/100` : '—'],
    ['Times Phished', <Phished key="p" count={learner.phished_count} />],
    ['Data Entry Events', learner.data_entry_count ?? 0],
    ['Modules Completed', `${learner.modules_completed ?? 0} / ${learner.modules_enrolled ?? 0}`],
    ['Assessments Passed', learner.assessments_passed ?? 0],
    ['Time Trained', learner.training_time_minutes ? `${learner.training_time_minutes} min` : '—'],
    ['Last Activity', fmtDate(learner.last_activity_at)],
  ];

  return (
    <Modal title={`${learner.first_name} ${learner.last_name}`} onClose={onClose} footer={(
      <>
        <button type="button" className="btn-secondary" onClick={onClose}>Close</button>
        <button type="button" className="btn-primary" onClick={() => download(`/infoseciq/exit-ticket/${encodeURIComponent(learner.email)}`, `exit-ticket-${learner.email}.pdf`)}>Exit Ticket PDF</button>
      </>
    )}>
      <div className="flex items-center gap-4 mb-4">
        <Grade grade={learner.letter_grade} large />
        <div className="min-w-0 text-sm text-slate-600">
          <p className="break-all">{learner.email}</p>
          {learner.department && <p>{learner.department}</p>}
        </div>
      </div>
      <div className="text-sm text-slate-600 mb-4">
        <span className="block font-medium text-slate-900 mb-1">Training Completion</span>
        <Progress value={learner.training_completion_pct} />
      </div>
      <dl className="text-sm divide-y divide-slate-100 border-y border-slate-100 mb-5">
        {facts.map(([name, value]) => (
          <div key={name} className="flex justify-between gap-4 py-2">
            <dt className="text-slate-600">{name}</dt><dd className="font-medium text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
      <h3 className="font-semibold text-slate-900 text-sm mb-2">Phishing Campaign History</h3>
      {!history.length ? <p className="text-sm text-slate-500">{isLoading ? 'Loading…' : 'No phishing history recorded.'}</p> : (
        <ul className="text-sm text-slate-600 space-y-1.5">
          {history.map((h, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-4">
              <span className="text-slate-900">{h.campaign_name} <span className="text-slate-500">{fmtDate(h.sent_at)}</span></span>
              <span className="flex gap-3">
                {h.clicked_at ? <Status kind="bad">Clicked</Status> : h.opened_at && <Status kind="warn">Opened</Status>}
                {h.reported_at && <Status kind="good">Reported</Status>}
                {!h.clicked_at && !h.opened_at && !h.reported_at && 'No action'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}

const COLUMNS = [
  ['last_name', 'Name'], ['letter_grade', 'Grade'], ['training_completion_pct', 'Training %'], ['phished_count', 'Phished'],
  ['modules_completed', 'Modules'], ['training_time_minutes', 'Time Trained'], ['last_activity_at', 'Last Active'],
];

export default function InfosecIqGradeCards() {
  const [q, setQ]         = useState('');
  const [dept, setDept]   = useState('');
  const [grade, setGrade] = useState('');
  const [sort, setSort]   = useState('last_name');
  const [order, setOrder] = useState('asc');
  const [selected, setSelected] = useState(null);

  const filters = { sort, order, limit: 500, ...(q && { q }), ...(dept && { dept }), ...(grade && { grade }) };
  const { data, isLoading, error } = useQuery({
    queryKey: ['infoseciq-grade-cards', filters],
    queryFn: () => api.get(`/infoseciq/grade-cards?${new URLSearchParams(filters)}`),
    placeholderData: keepPreviousData,
  });
  const cards  = data?.gradeCards || [];
  const counts = Object.fromEntries((data?.distribution || []).map(d => [d.letter_grade, Number(d.cnt)]));
  const everyone = Object.values(counts).reduce((a, b) => a + b, 0);
  const sortBy = f => {
    if (sort === f) setOrder(order === 'asc' ? 'desc' : 'asc');
    else { setSort(f); setOrder(f === 'last_name' ? 'asc' : 'desc'); }
  };

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Security Grade Cards" actions={(
        <>
          <button type="button" className="btn-secondary" onClick={() => download('/infoseciq/grade-cards/export.csv', 'security-grade-cards.csv')}>Export CSV</button>
          <button type="button" className="btn-primary" onClick={() => download('/infoseciq/exit-ticket/bulk', `exit-tickets-all-${new Date().toISOString().slice(0, 10)}.pdf`)}>All Exit Tickets PDF</button>
        </>
      )}>
        Per-staff security awareness grades from Infosec IQ.
      </PageHeader>

      <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2 sm:gap-3 mb-4">
        {everyone > 0 && (
          <Choice label="Grade" value={grade} onChange={setGrade}
            options={[['', `All (${everyone})`], ...Object.keys(GRADES).filter(g => counts[g]).map(g => [g, `${g} (${counts[g]})`])]} />
        )}
        <input type="search" className="input sm:w-64!" placeholder="Search by Name or Email…" aria-label="Search by name or email" value={q} onChange={e => setQ(e.target.value)} />
        {data?.departments?.length > 0 && (
          <select className="input sm:w-52!" aria-label="Department" value={dept} onChange={e => setDept(e.target.value)}>
            <option value="">All Departments</option>
            {data.departments.map(d => <option key={d}>{d}</option>)}
          </select>
        )}
        <select className="input md:hidden" aria-label="Sort" value={sort} onChange={e => sortBy(e.target.value)}>
          {COLUMNS.map(([field, name]) => <option key={field} value={field}>Sort by {name}</option>)}
        </select>
      </div>

      {error && <p role="alert" className="text-sm text-red-600 mb-3">{error.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr>{COLUMNS.map(([field, name]) => <SortHeader key={field} field={field} sort={sort} order={order} onSort={sortBy}>{name}</SortHeader>)}<th>Department</th></tr></thead>
          <tbody>
            {!cards.length && !error && (
              <EmptyRow loading={isLoading} columns={8}>
                {q || dept || grade ? 'No grade cards match these filters.' : 'No grade cards yet. Run a sync in Integrations > Infosec IQ.'}
              </EmptyRow>
            )}
            {cards.map(c => (
              <tr key={c.id} className="cursor-pointer" onClick={() => setSelected(c)}>
                <td>
                  <button type="button" className="font-semibold text-primary-700 hover:underline text-left">{c.last_name}, {c.first_name}</button>
                  <span className="block text-xs text-slate-500 break-all">{c.email}</span>
                </td>
                <td data-label="Grade"><Grade grade={c.letter_grade} /></td>
                <td><Progress value={c.training_completion_pct} /></td>
                <td data-label="Phished"><Phished count={c.phished_count} /></td>
                <td data-label="Modules">{c.modules_completed ?? 0} / {c.modules_enrolled ?? 0}</td>
                <td data-label="Time Trained">{c.training_time_minutes ? `${c.training_time_minutes} min` : '—'}</td>
                <td data-label="Last Active">{fmtDate(c.last_activity_at)}</td>
                <td>{c.department}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {cards.length > 0 && <p className="text-sm text-slate-500 mt-3">{cards.length} of {data.total} staff members</p>}

      {selected && <GradeCard learner={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}
