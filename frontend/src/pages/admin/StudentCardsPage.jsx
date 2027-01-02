import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../contexts/AuthContext';
import api from '../../lib/api';
import { downloadFile } from '../../lib/download';
import PageHeader from '../../components/page/PageHeader';
import Numbers from '../../components/page/Numbers';
import Tabs from '../../components/page/Tabs';
import Pager from '../../components/page/Pager';
import RowMenu from '../../components/page/RowMenu';
import EmptyRow from '../../components/page/EmptyRow';
import Status from '../../components/page/Status';
import { askToReplace, longDate } from '../../components/classpulse/StudentCardsModal';

const TABS = [['uses', 'Sign-Ins'], ['cards', 'Cards'], ['setup', 'Setup']];
const RESULTS = {
  ok:       ['good', 'Signed In'],
  replaced: ['warn', 'Replaced Card'],
  ended:    ['warn', 'Card from Last Year'],
  off:      ['off',  'Account Is Off'],
};
const when = at => new Date(at).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

export default function StudentCardsPage() {
  const [tab, setTab] = useState('uses');
  const { data } = useQuery({ queryKey: ['student-cards-settings'], queryFn: () => api.get('/student-cards/settings') });
  const t = data?.totals;
  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Student Cards">Printed cards that young students sign in with on iPads. A card only opens ClassPulse lessons.</PageHeader>
      <Numbers items={[
        ['Cards That Work', t?.cards, { note: data && `Until ${longDate(data.ends_on)}` }],
        ['Sign-Ins with a Card', t?.signed_in_7d, { note: 'Last 7 days' }],
        ['Students Who Used One', t?.students_7d, { note: 'Last 7 days' }],
        ['Tries with an Old Card', t?.old_7d, { note: 'Last 7 days', tone: t?.old_7d ? 'text-amber-700' : undefined }],
      ]} />
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === 'uses' && <Uses />}
      {tab === 'cards' && <Cards />}
      {tab === 'setup' && data && <Setup key={data.ends_on} data={data} />}
    </div>
  );
}

function useSearch() {
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  useEffect(() => {
    const timer = setTimeout(() => { setSearch(text); setPage(1); }, 300);
    return () => clearTimeout(timer);
  }, [text]);
  return { search, page, setPage, box: <input type="search" className="input sm:w-72!" placeholder="Search students" aria-label="Search students" value={text} onChange={e => setText(e.target.value)} /> };
}

function Uses() {
  const { search, page, setPage, box } = useSearch();
  const [show, setShow] = useState('');
  const [failed, setFailed] = useState(null);
  const filter = new URLSearchParams({ search, show });
  const { data, error } = useQuery({
    queryKey: ['student-card-uses', search, show, page], placeholderData: keepPreviousData,
    queryFn: () => api.get(`/student-cards/uses?${filter}&page=${page}`),
  });
  const download = () => downloadFile(`/student-cards/uses.csv?${filter}`, 'my-lesson-sign-ins.csv').then(() => setFailed(null), setFailed);
  const problem = error || failed;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {box}
        <select className="input w-auto!" aria-label="Which sign-ins" value={show} onChange={e => { setShow(e.target.value); setPage(1); }}>
          <option value="">All Sign-Ins</option>
          <option value="signed_in">Signed In</option>
          <option value="refused">Refused</option>
        </select>
        <button type="button" className="btn-secondary sm:ml-auto" onClick={download}>Download</button>
      </div>
      {problem && <p role="alert" className="text-sm text-red-700 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>When</th><th>Student</th><th>With</th><th>Result</th><th>iPad</th></tr></thead>
          <tbody>
            {data?.uses.map(u => (
              <tr key={u.id}>
                <td className="whitespace-nowrap">{when(u.at)}</td>
                <td className="font-medium text-slate-900">{u.name}</td>
                <td data-label="With">{u.method === 'card' ? 'Card' : 'Google'}</td>
                <td><Status kind={RESULTS[u.result][0]}>{RESULTS[u.result][1]}</Status></td>
                <td data-label="iPad">{u.device_name || u.serial || u.ip}{u.device_name && <span className="block text-xs text-slate-500">{u.serial || u.ip}</span>}</td>
              </tr>
            ))}
            {!data?.uses.length && <EmptyRow loading={!data && !error} columns={5}>No sign-ins yet</EmptyRow>}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages || 0} onChange={setPage} />
    </>
  );
}

function Cards() {
  const { can } = useAuth();
  const qc = useQueryClient();
  const { search, page, setPage, box } = useSearch();
  const { data, error } = useQuery({
    queryKey: ['student-cards', search, page], placeholderData: keepPreviousData,
    queryFn: () => api.get(`/student-cards?${new URLSearchParams({ search, page })}`),
  });
  const refresh = () => { for (const key of ['student-cards', 'student-cards-settings']) qc.invalidateQueries({ queryKey: [key] }); };
  const print = useMutation({ mutationFn: id => downloadFile('/student-cards/print', 'student-cards.pdf', { student_ids: [id] }), onSettled: refresh });
  const replace = useMutation({ mutationFn: id => api.post(`/student-cards/student/${id}/replace`, {}), onSettled: refresh });
  const problem = error || print.error || replace.error;
  return (
    <>
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {box}
        <p className="text-sm text-slate-500">To print a whole class, open the class and choose Students, then Student Cards.</p>
      </div>
      {problem && <p role="alert" className="text-sm text-red-700 mb-3">{problem.message}</p>}
      <div className="table-card table-stack">
        <table>
          <thead><tr><th>Student</th><th>Card</th><th>Last Used</th><th /></tr></thead>
          <tbody>
            {data?.students.map(s => (
              <tr key={s.id}>
                <td><span className="block font-medium text-slate-900">{s.name}</span><span className="text-xs text-slate-500">{s.email}</span></td>
                <td data-label="Card">{s.has_card ? `Since ${new Date(s.created_at).toLocaleDateString()}` : 'Not Made Yet'}</td>
                <td data-label="Last Used">{s.last_used_at ? when(s.last_used_at) : 'Never'}</td>
                <td>
                  {can('student_cards.edit') && <RowMenu label={s.name} items={[
                    { label: 'Print Card', onClick: () => print.mutate(s.id) },
                    ...(s.has_card ? [{ label: 'Replace Card', danger: true, onClick: async () => { if (await askToReplace(s.name)) replace.mutate(s.id); } }] : []),
                  ]} />}
                </td>
              </tr>
            ))}
            {!data?.students.length && <EmptyRow loading={!data && !error} columns={4}>No student has that name.</EmptyRow>}
          </tbody>
        </table>
      </div>
      <Pager page={page} pages={data?.pages || 0} onChange={setPage} />
    </>
  );
}

function Setup({ data }) {
  const { can } = useAuth();
  const qc = useQueryClient();
  const [day, setDay] = useState(data.ends_on);
  const save = useMutation({
    mutationFn: () => api.put('/student-cards/settings', { ends_on: day }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['student-cards-settings'] }),
  });
  return (
    <div className="max-w-3xl space-y-5">
      <form className="card p-5" onSubmit={e => { e.preventDefault(); save.mutate(); }}>
        <h2 className="font-semibold text-slate-900">End of the School Year</h2>
        <p className="text-sm text-slate-500 mt-0.5 mb-4">A card stays the same all school year. After this day, no card works any more and every student needs a new one. It repeats every year.</p>
        <div className="flex flex-wrap items-end gap-3">
          <label><span className="label">Last Day That Cards Work</span>
            <input type="date" required className="input w-48!" value={day} disabled={!can('student_cards.edit')} onChange={e => setDay(e.target.value)} />
          </label>
          {can('student_cards.edit') && <button className="btn-primary" disabled={save.isPending || day === data.ends_on}>Save</button>}
          {save.error && <span role="alert" className="text-sm text-red-700">{save.error.message}</span>}
        </div>
      </form>
      <section className="card p-5">
        <h2 className="font-semibold text-slate-900">The My Lesson Icon</h2>
        <p className="text-sm text-slate-500 mt-0.5 mb-4">Add it to the Home Screen of students’ iPads as a web clip in Mosyle, full screen. The Help article has every step.</p>
        <Address label="An iPad That One Student Uses" note="Stays signed in all school year, with Google or a card." value={data.address} />
        <Address label="An iPad That Students Share" note="Signs in with a card. Signs out when the lesson ends, or after 10 minutes without a touch." value={`${data.address}?shared=1`} />
        <p className="text-sm mt-4"><a href="/my-lesson-icon.png" download="my-lesson-icon.png" className="font-semibold text-primary-700 hover:underline">Download the Icon Picture</a></p>
      </section>
    </div>
  );
}

function Address({ label, note, value }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-4">
      <p className="text-sm font-medium text-slate-800">{label}</p>
      <p className="text-sm text-slate-500">{note}</p>
      <div className="flex items-center gap-2 mt-1.5">
        <input readOnly aria-label={label} value={value} onFocus={e => e.target.select()} className="input font-mono pointer-fine:text-sm! min-w-0 flex-1" />
        <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(value).then(() => setCopied(true), () => {})}>{copied ? 'Copied' : 'Copy'}</button>
      </div>
    </div>
  );
}
