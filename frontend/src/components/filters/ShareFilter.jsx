import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Icon } from '@mdi/react';
import { mdiAccountGroupOutline, mdiAccountOutline, mdiClose, mdiSchoolOutline } from '@mdi/js';
import api from '../../lib/api';
import { many } from '../../lib/filters';

const keyOf = s => s.user_id || s.group_id;
const SUGGESTED = {
  waiting: 'You suggested this as a school filter. An administrator will look at it.',
  added: 'This was added to School Filters as a copy. Changes you make here don’t change that one.',
  declined: 'You suggested this as a school filter, and it wasn’t added.',
};

export default function ShareFilter({ filter, onClose }) {
  const { data: saved } = useQuery({ queryKey: ['filter-shares', filter.id], queryFn: () => api.get(`/scenes/${filter.id}/shares`), gcTime: 0 });
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div role="dialog" aria-modal="true" aria-label={`Share ${filter.name}`} className="bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] flex flex-col">
        <div className="px-6 py-4 border-b border-slate-100 flex justify-between items-center gap-3">
          <h2 className="text-lg font-bold text-slate-900 truncate">Share “{filter.name}”</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700"><Icon path={mdiClose} size={0.9} /></button>
        </div>
        {saved ? <Form filter={filter} saved={saved} onClose={onClose} /> : <p className="p-6 text-sm text-slate-500">Loading…</p>}
      </div>
    </div>
  );
}

function Form({ filter, saved, onClose }) {
  const qc = useQueryClient();
  const [shares, setShares] = useState(saved);
  const [search, setSearch] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['teacher-scenes'] });

  const { data: found } = useQuery({
    queryKey: ['filter-share-with', search.trim()], enabled: search.trim().length > 1,
    queryFn: () => api.get(`/scenes/share-with?search=${encodeURIComponent(search.trim())}`),
  });
  const results = [...(found?.groups || []), ...(found?.people || [])].filter(r => !shares.some(s => keyOf(s) === keyOf(r)));

  const save = useMutation({
    mutationFn: () => api.put(`/scenes/${filter.id}/shares`, { shares: shares.map(({ user_id, group_id, can_edit }) => ({ user_id, group_id, can_edit })) }),
    onSuccess: () => { refresh(); onClose(); },
  });
  const suggest = useMutation({ mutationFn: () => api.post(`/scenes/${filter.id}/suggest`), onSuccess: refresh });
  const status = suggest.isSuccess ? 'waiting' : filter.suggested;

  return (
    <>
      <div className="p-6 overflow-y-auto">
        <input className="input" autoFocus aria-label="Add a teacher or group" placeholder="Add a teacher or group" value={search} onChange={e => setSearch(e.target.value)} />
        {search.trim().length > 1 && found && (
          <div className="border border-slate-200 rounded-lg mt-1 max-h-48 overflow-y-auto divide-y divide-slate-100">
            {results.length === 0 && <p className="px-3 py-2 text-sm text-slate-500">No one else found.</p>}
            {results.map(r => (
              <button key={keyOf(r)} type="button" className="w-full text-left px-3 py-2 hover:bg-slate-50 text-sm"
                onClick={() => { setShares([...shares, { ...r, can_edit: false }]); setSearch(''); }}>
                <span className="font-medium text-slate-900">{r.name}</span>
                <span className="text-slate-500"> {r.group_id ? many(r.staff, 'staff member') : r.email}</span>
              </button>
            ))}
          </div>
        )}
        {shares.length === 0 && <p className="text-sm text-slate-500 mt-4">Only you can see this filter.</p>}
        {shares.map(s => (
          <div key={keyOf(s)} className="flex items-center gap-3 mt-4 text-sm">
            <span className="w-9 h-9 rounded-full bg-primary-50 text-primary-700 flex items-center justify-center flex-shrink-0">
              <Icon path={s.group_id ? mdiAccountGroupOutline : mdiAccountOutline} size={0.8} />
            </span>
            <span className="min-w-0 flex-1">
              <b className="text-slate-900 block truncate">{s.name}</b>
              <span className="block text-xs text-slate-500 truncate">{s.group_id ? 'Group' : s.email}</span>
            </span>
            <select className="input w-44 flex-shrink-0" aria-label={`What ${s.name} can do`} value={s.can_edit ? 'edit' : 'use'}
              onChange={e => setShares(shares.map(x => (x === s ? { ...s, can_edit: e.target.value === 'edit' } : x)))}>
              <option value="use">Can use and copy</option>
              <option value="edit">Can also change it</option>
            </select>
            <button type="button" aria-label={`Stop sharing with ${s.name}`} onClick={() => setShares(shares.filter(x => x !== s))} className="text-slate-400 hover:text-rose-600">
              <Icon path={mdiClose} size={0.75} />
            </button>
          </div>
        ))}
        <div className="bg-slate-50 rounded-xl p-4 mt-5 text-sm text-slate-700 flex gap-3">
          <Icon path={mdiSchoolOutline} size={0.8} className="text-slate-500 flex-shrink-0" />
          <span>
            {status ? `${SUGGESTED[status]} ` : 'Want every teacher to have it? '}
            {status !== 'waiting' && (
              <><button type="button" disabled={suggest.isPending} onClick={() => suggest.mutate()} className="font-semibold text-primary-700 hover:underline">
                {status ? 'Suggest it again' : 'Suggest as a school filter'}</button>{status ? '' : ' and an administrator can approve it.'}</>
            )}
          </span>
        </div>
        <p className="text-xs text-slate-500 mt-4">When you change this filter, everyone it is shared with gets the change the next time they start a class. A copy is theirs and stays as it is.</p>
        {(save.error || suggest.error) && <p role="alert" className="text-sm text-rose-700 mt-3">{(save.error || suggest.error).message}</p>}
      </div>
      <div className="px-6 py-4 border-t border-slate-100 flex justify-end gap-2">
        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        <button type="button" className="btn-primary" disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save'}</button>
      </div>
    </>
  );
}
