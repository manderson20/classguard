import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiImport, mdiPlus, mdiWeb } from '@mdi/js';
import api from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { classColors, classTitle } from '../lib/classes';
import { many } from '../lib/filters';
import { Covers } from '../components/page/PageHeader';
import NewClassModal from '../components/NewClassModal';
import ClassCard from '../components/classes/ClassCard';
import CheckWebsiteModal from '../components/classes/CheckWebsiteModal';
import ImportClassesModal from '../components/classes/ImportClassesModal';
import { useNow } from '../components/classes/ClassStrip';

const byName = (a, b) => a.name.localeCompare(b.name) || (a.period || '').localeCompare(b.period || '', undefined, { numeric: true });
const SORTS = {
  name:   ['A to Z', byName],
  period: ['Period', (a, b) => (a.period ? 0 : 1) - (b.period ? 0 : 1) || (a.period || '').localeCompare(b.period || '', undefined, { numeric: true }) || byName(a, b)],
  recent: ['Most Recent', (a, b) => new Date(b.last_started_at || 0) - new Date(a.last_started_at || 0) || byName(a, b)],
};
const KEPT = 'classguard.classes.sort';
const WHOSE = 'classguard.classes.whose';
const saved = (key, ok, fallback) => { try { const v = localStorage.getItem(key); return ok(v) ? v : fallback; } catch { return fallback; } };
const save  = (key, value) => { try { localStorage.setItem(key, value); } catch { /* not kept */ } };
const put = c => c.archived_at || c.is_active === false;

function Archived({ classes, onRestore, busy }) {
  const { can } = useAuth();
  if (!classes.length) return <p className="card p-10 text-center text-slate-500">No archived classes.</p>;
  return (
    <ul className="card divide-y divide-slate-100">
      {classes.map(c => (
        <li key={c.id} className="flex items-center gap-4 px-5 py-3.5 text-sm">
          <div className="min-w-0">
            <Link to={`/classes/${c.id}`} className="font-semibold text-slate-900 hover:underline">{classTitle(c)}</Link>
            <p className="text-slate-500">
              {many(c.student_count, 'student')}{' · '}
              {c.merged_into ? `Combined with ${c.merged_into_name}` : c.archived_at ? `Archived ${new Date(c.archived_at).toLocaleDateString()}` : 'No longer in the school’s roster'}
            </p>
          </div>
          {c.merged_into ? <Link to={`/classes/${c.merged_into}?tab=settings`} className="ml-auto text-primary-700 font-semibold hover:underline">Separate</Link>
            : c.archived_at && can('my_classes.edit') && c.may_teach && (
              <button className="btn-secondary ml-auto" disabled={busy} onClick={() => onRestore(c)} aria-label={`Bring back ${classTitle(c)}`}>Bring Back</button>
            )}
        </li>
      ))}
    </ul>
  );
}

export default function Classes() {
  const { can, canHere } = useAuth();
  const qc = useQueryClient();
  const now = useNow();
  const [open, setOpen] = useState(null); // 'new', 'check' or 'import'
  const [tab, setTab]   = useState('active');
  const [sort, setSort] = useState(() => saved(KEPT, v => SORTS[v], 'name'));
  const [whose, setWhose] = useState(() => saved(WHOSE, v => v === 'all', 'mine'));
  const [search, setSearch] = useState('');
  const { data: all = [], isLoading, error } = useQuery({
    queryKey: ['classes', 'all'], queryFn: () => api.get('/classes?archived=1'), refetchInterval: 60_000,
  });
  // Who can see every class starts with their own, like any teacher.
  const teaches = all.some(c => c.mine);
  const choose  = canHere('classes.view') && teaches;
  const mine    = !canHere('classes.view') || (choose && whose === 'mine');
  const term    = mine ? '' : search.trim().toLowerCase();
  const listed  = all.filter(c => (!mine || c.mine) && (!term || [c.name, c.period, c.teacher_name, ...(c.co_teachers || [])].some(v => v?.toLowerCase().includes(term))));
  const active = listed.filter(c => !put(c)).sort(SORTS[sort][1]);
  const colors = classColors(active);
  const archived = listed.filter(put).sort(byName);

  const refresh = () => qc.invalidateQueries({ queryKey: ['classes'] });
  const end = useMutation({ mutationFn: cls => api.delete(`/classes/${cls.id}/lessons/${cls.active_lesson.id}`), onSettled: refresh });
  const restore = useMutation({ mutationFn: cls => api.patch(`/classes/${cls.id}/archive`, { archived: false }), onSettled: refresh });
  const failed = end.error || restore.error;

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <h1 className="text-2xl font-bold text-slate-900">{mine ? 'My Classes' : 'All Classes'}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {!mine && <Covers />}
          {active.length > 0 && <button className="btn-secondary" onClick={() => setOpen('check')}><Icon path={mdiWeb} size={0.75} />Check a Website</button>}
          {can('classroom_import.edit') && <button className="btn-secondary" onClick={() => setOpen('import')}><Icon path={mdiImport} size={0.75} />Import from Google Classroom</button>}
          {can('classes.edit') && <button className="btn-primary" onClick={() => setOpen('new')}><Icon path={mdiPlus} size={0.75} />New Class</button>}
        </div>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3 mb-5">
        <div role="tablist" className="flex gap-6 border-b border-slate-200">
          {[['active', `Active (${active.length})`], ['archived', `Archived (${archived.length})`]].map(([key, label]) => (
            <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
              className={`pb-2.5 text-sm font-semibold -mb-px border-b-2 ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-700'}`}>{label}</button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-4 max-sm:w-full">
        {!mine && <input type="search" className="input sm:!w-60" placeholder="Search classes or teachers" aria-label="Search classes or teachers" value={search} onChange={e => setSearch(e.target.value)} />}
        {choose && (
          <label className="flex items-center gap-2 text-sm text-slate-500 whitespace-nowrap">Show
            <select className="input !w-36" value={whose} onChange={(e) => { setWhose(e.target.value); save(WHOSE, e.target.value); }}>
              <option value="mine">My Classes</option>
              <option value="all">All Classes</option>
            </select>
          </label>
        )}
        {tab === 'active' && (
          <label className="flex items-center gap-2 text-sm text-slate-500 whitespace-nowrap">Sort By
            <select className="input !w-36" value={sort} onChange={(e) => { setSort(e.target.value); save(KEPT, e.target.value); }}>
              {Object.entries(SORTS).map(([key, [label]]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
        )}
        </div>
      </div>

      {(error || failed) && <p role="alert" className="card p-4 mb-5 text-red-700">{error ? `The classes couldn’t be loaded: ${error.message}` : failed.message}</p>}
      {isLoading ? <p className="text-slate-500">Loading…</p>
        : tab === 'archived' ? <Archived classes={archived} onRestore={c => restore.mutate(c)} busy={restore.isPending} />
        : active.length > 0 ? (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
            {active.map(c => <ClassCard key={c.id} cls={c} color={colors.get(c.name)} now={now} onEnd={x => end.mutate(x)} ending={end.isPending} />)}
          </div>
        ) : !error && (
          <div className="card p-10 text-center text-slate-500">
            <p className="font-medium text-slate-700">{term ? 'No class matches your search' : 'No classes yet'}</p>
            <p className="text-sm mt-1">{term ? 'Try another name.' : can('classroom_import.edit')
              ? 'Import your classes from Google Classroom, or ask your administrator to add them.'
              : 'Ask your administrator to add classes to your account.'}</p>
          </div>
        )}

      {open === 'new' && <NewClassModal onClose={() => setOpen(null)} />}
      {open === 'check' && <CheckWebsiteModal classes={active} onClose={() => setOpen(null)} />}
      {open === 'import' && <ImportClassesModal onClose={() => setOpen(null)} />}
    </div>
  );
}
