import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../../lib/api';
import { useAuth } from '../../contexts/AuthContext';
import PageHeader from '../../components/page/PageHeader';
import PictureTarget from '../../components/admin/PictureTarget';

const KIND = { class: 'Class', group: 'Group', student: 'Student' };

function AddForm({ initialSite, onAdded }) {
  const [picked, setPicked] = useState(null);
  const [everywhere, setEverywhere] = useState(false);
  const [site, setSite]     = useState(initialSite);
  const [reason, setReason] = useState('');
  const add = useMutation({
    mutationFn: () => api.post('/picture-exceptions', { target: picked.target, target_id: picked.id, site, everywhere, reason }),
    onSuccess:  () => { onAdded(); setPicked(null); setSite(''); setReason(''); setEverywhere(false); },
  });
  return (
    <form className="card p-4 sm:p-5 space-y-4" onSubmit={(e) => { e.preventDefault(); add.mutate(); }}>
      <div>
        <h2 className="label">Who Sees the Pictures</h2>
        <PictureTarget value={picked} onChange={setPicked} />
      </div>
      <fieldset className="space-y-2">
        <legend className="label">Where</legend>
        <div className="flex flex-wrap items-center gap-2 text-sm text-slate-700">
          <label className="flex items-center gap-2 pointer-coarse:min-h-11"><input type="radio" name="where" checked={!everywhere} onChange={() => setEverywhere(false)} /> On One Site</label>
          <input aria-label="Site" className="input flex-1 min-w-48 w-auto!" placeholder="anatomy.example.org" value={site} disabled={everywhere} onChange={e => setSite(e.target.value)} />
        </div>
        <label className="flex items-center gap-2 pointer-coarse:min-h-11 text-sm text-slate-700">
          <input type="radio" name="where" checked={everywhere} onChange={() => setEverywhere(true)} /> On every site. They then have no blurring at all.
        </label>
      </fieldset>
      <div>
        <label htmlFor="picture-reason" className="label">Reason (Optional)</label>
        <input id="picture-reason" className="input" maxLength={500} value={reason} onChange={e => setReason(e.target.value)} />
      </div>
      <button className="btn-primary" disabled={!picked || (!everywhere && !site.trim()) || add.isPending}>Stop Blurring</button>
      {add.error && <p role="alert" className="text-sm text-red-600">{add.error.message}</p>}
    </form>
  );
}

export default function UnblurredPicturesPage() {
  const qc = useQueryClient();
  const { can } = useAuth();
  const [params] = useSearchParams();
  const [notice, setNotice] = useState('');
  const { data = [], isLoading, error } = useQuery({ queryKey: ['picture-exceptions'], queryFn: () => api.get('/picture-exceptions') });
  const changed = (text) => { setNotice(text); qc.invalidateQueries({ queryKey: ['picture-exceptions'] }); };
  const remove = useMutation({
    mutationFn: id => api.delete(`/picture-exceptions/${id}`),
    onSuccess:  () => changed('Removed. Pictures are blurred for them again within about two minutes.'),
  });

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="Unblurred Pictures">
        Classes, groups and students who see pictures ClassGuard would blur, such as anatomy photos for a medical class. Blocked sites stay blocked for them.
      </PageHeader>

      <div className={can('picture_exceptions.edit') ? 'grid lg:grid-cols-[24rem_1fr] gap-5 items-start' : ''}>
      {can('picture_exceptions.edit') && (
        <AddForm initialSite={params.get('site') || ''} onAdded={() => changed('Saved. Student devices pick it up within about two minutes.')} />
      )}
      <div className="min-w-0">
      {notice && <p role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-lg px-4 py-2.5 text-sm mb-4">{notice}</p>}
      {remove.error && <p role="alert" className="text-sm text-red-600 mb-4">{remove.error.message}</p>}

      {error ? <p role="alert" className="text-sm text-red-600">{error.message}</p>
        : isLoading ? <p className="text-sm text-slate-500">Loading…</p>
        : data.length === 0 ? <div className="card p-10 text-center text-slate-500">Nobody yet. Pictures are blurred the same way for every student.</div>
        : (
          <ul className="card divide-y divide-slate-100">
            {data.map(e => (
              <li key={e.id} className="p-4 flex items-start justify-between gap-4">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-slate-900">
                    {e.name} <span className="font-normal text-slate-500">· {KIND[e.target]}{e.teacher_name && `, ${e.teacher_name}`}</span>
                  </p>
                  <p className="text-slate-700">{e.host ? <span className="break-all">{e.host}</span> : 'Every site'}</p>
                  {e.ended && <p className="text-slate-500">This class has ended, so its pictures are blurred again.</p>}
                  {e.reason && <p className="text-slate-500">{e.reason}</p>}
                  <p className="text-xs text-slate-500 mt-1">Added by {e.created_by_name || 'a removed account'} on {new Date(e.created_at).toLocaleDateString([], { dateStyle: 'medium' })}</p>
                </div>
                {can('picture_exceptions.delete') && (
                  <button className="btn-secondary flex-shrink-0" disabled={remove.isPending} aria-label={`Blur pictures again for ${e.name}`} onClick={() => remove.mutate(e.id)}>Blur Again</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      </div>
    </div>
  );
}
