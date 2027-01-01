import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import {
  mdiAccountMultipleOutline, mdiContentCopy, mdiDeleteOutline, mdiExportVariant, mdiImport, mdiLockOutline,
  mdiPencilOutline, mdiPlus, mdiSchoolOutline, mdiShareVariantOutline,
} from '@mdi/js';
import api from '../lib/api';
import { exportFilters, many, readFilterFile } from '../lib/filters';
import { useAuth } from '../contexts/AuthContext';
import FilterCard from '../components/filters/FilterCard';
import FilterEditor from '../components/filters/FilterEditor';
import ShareFilter from '../components/filters/ShareFilter';

const TABS = [['mine', 'Mine'], ['shared', 'Shared with Me'], ['school', 'School Filters']];
const NOTHING = {
  mine: 'No filters yet. Make your first one, or copy a school filter.',
  shared: 'Nothing is shared with you yet. Filters other teachers share with you show up here.',
  school: 'There are no school filters yet. Share one of yours and suggest it as a school filter.',
};

function Footer({ filter: f }) {
  if (f.scope === 'school') return <><Icon path={mdiSchoolOutline} size={0.6} />Every teacher can use this</>;
  if (f.scope === 'shared') return <><Icon path={mdiAccountMultipleOutline} size={0.6} />From {f.owner_name}{f.can_edit ? ', and you can change it' : ''}</>;
  if (!f.shared_with.length) return <><Icon path={mdiLockOutline} size={0.6} />Only you</>;
  return <><Icon path={mdiAccountMultipleOutline} size={0.6} />Shared with {f.shared_with.length === 1 ? f.shared_with[0] : `${f.shared_with[0]} and ${f.shared_with.length - 1} more`}</>;
}

export default function FiltersPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('my_filters.edit');
  const [tab, setTab] = useState('mine');
  const [editing, setEditing] = useState(null); // a filter, or {} for a new one
  const [sharing, setSharing] = useState(null);
  const [notice, setNotice] = useState(null);   // { text, bad? }
  const file = useRef(null);

  const { data: filters, error } = useQuery({ queryKey: ['teacher-scenes'], queryFn: () => api.get('/scenes') });
  const of = scope => (filters || []).filter(f => f.scope === scope);
  const refresh = () => qc.invalidateQueries({ queryKey: ['teacher-scenes'] });
  const bad = e => setNotice({ text: e.message, bad: true });

  const remove = useMutation({ mutationFn: id => api.delete(`/scenes/${id}`), onSuccess: refresh, onError: bad });
  const copy = useMutation({
    mutationFn: id => api.post(`/scenes/${id}/copy`),
    onSuccess: (f) => { refresh(); setTab('mine'); setNotice({ text: `“${f.name}” is now in your filters.` }); }, onError: bad,
  });
  const load = useMutation({
    mutationFn: async chosen => api.post('/scenes/import', { filters: await readFilterFile(chosen) }),
    onSuccess: ({ added, skipped }) => {
      refresh();
      setTab('mine');
      const left = skipped.map(s => `${s.name}: ${s.reason}.`).join(' ');
      setNotice({ text: `${many(added.length, 'filter')} imported.${left ? ` Left out: ${left}` : ''}`, bad: !added.length });
    },
    onError: bad,
  });

  const shareDialog = sharing && <ShareFilter filter={(filters || []).find(f => f.id === sharing) || {}} onClose={() => setSharing(null)} />;

  if (editing) {
    return (
      <>
        <FilterEditor key={editing.id || 'new'} filter={editing} backLabel="My Filters" back={() => setEditing(null)}
          actions={editing.scope === 'mine' && <button type="button" className="btn-secondary" onClick={() => setSharing(editing.id)}><Icon path={mdiShareVariantOutline} size={0.7} />Share</button>}
          save={async (body) => {
            if (editing.id) await api.put(`/scenes/${editing.id}`, body); else await api.post('/scenes', body);
            await refresh();
            setNotice({ text: `“${body.name.trim()}” is saved.` });
            setEditing(null);
          }} />
        {shareDialog}
      </>
    );
  }

  const shown = of(tab);
  const actionsFor = f => [
    mayEdit && f.can_edit && [mdiPencilOutline, 'Edit', () => { setNotice(null); setEditing(f); }],
    mayEdit && f.scope === 'mine' && [mdiShareVariantOutline, 'Share', () => setSharing(f.id)],
    [mdiExportVariant, 'Export', () => exportFilters([f], f.name)],
    mayEdit && [mdiContentCopy, 'Copy', () => copy.mutate(f.id)],
    f.scope === 'mine' && can('my_filters.delete') && [mdiDeleteOutline, 'Delete', () => {
      if (window.confirm(`Delete “${f.name}”?${f.shared_with.length ? ' People it is shared with lose it too.' : ''}`)) remove.mutate(f.id);
    }, true],
  ].filter(Boolean);

  return (
    <div className="p-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between gap-4 flex-wrap mb-5">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">My Filters</h1>
          <p className="text-sm text-slate-500">Set up once, then use in any class.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          {mayEdit && <button type="button" className="btn-secondary" disabled={load.isPending} onClick={() => file.current.click()}><Icon path={mdiImport} size={0.7} />Import</button>}
          <input ref={file} type="file" accept=".json,application/json" className="hidden" aria-label="Choose a filter file"
            onChange={(e) => { const [chosen] = e.target.files; e.target.value = ''; if (chosen) load.mutate(chosen); }} />
          <button type="button" className="btn-secondary" disabled={!of('mine').length} onClick={() => exportFilters(of('mine'), 'My Filters')}><Icon path={mdiExportVariant} size={0.7} />Export All</button>
          {mayEdit && <button type="button" className="btn-primary" onClick={() => { setNotice(null); setEditing({}); }}><Icon path={mdiPlus} size={0.7} />New Filter</button>}
        </div>
      </div>

      <div role="tablist" className="flex gap-6 border-b border-slate-200 text-sm font-semibold">
        {TABS.map(([key, label]) => (
          <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(key)}
            className={`pb-2 -mb-px border-b-2 ${tab === key ? 'border-primary-600 text-primary-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}>
            {label} ({of(key).length})
          </button>
        ))}
      </div>

      {notice && (
        <p role="status" className={`mt-4 text-sm rounded-lg px-3 py-2 border ${notice.bad ? 'text-rose-800 bg-rose-50 border-rose-200' : 'text-emerald-800 bg-emerald-50 border-emerald-200'}`}>{notice.text}</p>
      )}
      {error && <p role="alert" className="mt-5 text-sm text-rose-700">{error.message}</p>}
      {!filters && !error && <p className="mt-5 text-sm text-slate-500">Loading…</p>}
      {filters && shown.length === 0 && <p className="card p-10 mt-5 text-center text-sm text-slate-500">{NOTHING[tab]}</p>}
      <div className="grid md:grid-cols-2 gap-5 mt-5">
        {shown.map(f => <FilterCard key={f.id} filter={f} footer={<Footer filter={f} />} actions={actionsFor(f)} />)}
      </div>
      {shareDialog}
    </div>
  );
}
