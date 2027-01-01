import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiCheck, mdiClose, mdiDeleteOutline, mdiPencilOutline, mdiPlus } from '@mdi/js';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import FilterCard from '../../components/filters/FilterCard';
import FilterEditor from '../../components/filters/FilterEditor';

export default function SchoolFiltersPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const mayEdit = can('school_filters.edit');
  const [editing, setEditing] = useState(null);
  const { data, error } = useQuery({ queryKey: ['school-filters'], queryFn: () => api.get('/school-filters') });
  const refresh = () => qc.invalidateQueries({ queryKey: ['school-filters'] });
  const answer = useMutation({ mutationFn: ({ id, accept }) => api.post(`/school-filters/suggestions/${id}`, { accept }), onSuccess: refresh });
  const remove = useMutation({ mutationFn: id => api.delete(`/school-filters/${id}`), onSuccess: refresh });
  const failed = error || answer.error || remove.error;

  if (editing) {
    return (
      <FilterEditor key={editing.id || 'new'} filter={editing} backLabel="School Filters" back={() => setEditing(null)}
        save={async (body) => {
          if (editing.id) await api.put(`/school-filters/${editing.id}`, body); else await api.post('/school-filters', body);
          await refresh();
          setEditing(null);
        }} />
    );
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">School Filters</h1>
          <p className="text-sm text-slate-500">Every teacher can use and copy these in their classes. They never open a site the school blocks.</p>
        </div>
        {mayEdit && <button type="button" className="btn-primary" onClick={() => setEditing({})}><Icon path={mdiPlus} size={0.7} />New Filter</button>}
      </div>
      {failed && <p role="alert" className="text-sm text-rose-700">{failed.message}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Loading…</p>}

      {data?.suggested.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold text-slate-800 mb-3">Suggested by teachers</h2>
          <div className="grid md:grid-cols-2 gap-5">
            {data.suggested.map(f => (
              <FilterCard key={f.id} filter={f} footer={<>From {f.owner_name}</>} actions={mayEdit ? [
                [mdiCheck, 'Add for Every Teacher', () => answer.mutate({ id: f.id, accept: true })],
                [mdiClose, 'Decline', () => answer.mutate({ id: f.id, accept: false }), true],
              ] : []} />
            ))}
          </div>
        </section>
      )}

      {data && (
        <section>
          {data.suggested.length > 0 && <h2 className="text-sm font-semibold text-slate-800 mb-3">In use</h2>}
          {data.filters.length === 0 && <p className="card p-10 text-center text-sm text-slate-500">No school filters yet. Make one here, or add one a teacher suggests.</p>}
          <div className="grid md:grid-cols-2 gap-5">
            {data.filters.map(f => (
              <FilterCard key={f.id} filter={f} actions={mayEdit ? [
                [mdiPencilOutline, 'Edit', () => setEditing(f)],
                [mdiDeleteOutline, 'Delete', () => { if (window.confirm(`Delete “${f.name}” for every teacher? Copies teachers made stay.`)) remove.mutate(f.id); }, true],
              ] : []} />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
