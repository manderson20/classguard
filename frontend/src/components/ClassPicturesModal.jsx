import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';

// A teacher asks for a site's blurred pictures to be shown to their class.
// Someone with the Unblurred Pictures permission decides.
export default function ClassPicturesModal({ classId, className, onClose }) {
  const qc = useQueryClient();
  const [site, setSite]     = useState('');
  const [reason, setReason] = useState('');
  const { data, error } = useQuery({
    queryKey: ['class-pictures', classId],
    queryFn:  () => api.get(`/picture-exceptions/class/${classId}`),
  });
  const ask = useMutation({
    mutationFn: () => api.post('/unblock-requests', { kind: 'pictures', class_id: classId, domain: site, reason }),
    onSuccess:  () => { setSite(''); setReason(''); qc.invalidateQueries({ queryKey: ['class-pictures', classId] }); },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="class-pictures-title" className="bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-full overflow-y-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 id="class-pictures-title" className="font-semibold text-slate-900 text-lg">Blurred pictures</h2>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-700 text-xl leading-none">✕</button>
        </div>
        <form className="p-6 space-y-4" onSubmit={(e) => { e.preventDefault(); ask.mutate(); }}>
          <p className="text-sm text-slate-600">
            ClassGuard blurs pictures that look like pornography, and sometimes blurs teaching pictures such as anatomy. Ask for a site’s pictures to be shown to {className}.
          </p>
          <div>
            <label htmlFor="pictures-site" className="block text-sm font-medium text-slate-700 mb-1">Site</label>
            <input id="pictures-site" className="input text-sm" placeholder="anatomy.example.org" required value={site} onChange={e => setSite(e.target.value)} />
          </div>
          <div>
            <label htmlFor="pictures-reason" className="block text-sm font-medium text-slate-700 mb-1">What the pictures are for</label>
            <textarea id="pictures-reason" className="input text-sm resize-none" rows={2} maxLength={500} required value={reason} onChange={e => setReason(e.target.value)} />
          </div>
          <button className="btn-primary text-sm disabled:opacity-50" disabled={ask.isPending}>Send request</button>
          {ask.error && <p role="alert" className="text-sm text-red-600">{ask.error.message}</p>}
          {ask.isSuccess && <p role="status" className="text-sm text-green-700">Sent. The site shows below once it’s approved.</p>}

          {error && <p role="alert" className="text-sm text-red-600">{error.message}</p>}
          {data && (data.sites.length > 0 || data.requests.length > 0) && (
            <ul className="border-t border-slate-100 pt-4 space-y-1 text-sm">
              {data.sites.map(host => (
                <li key={host || 'all'} className="flex justify-between gap-4">
                  <span className={host ? 'font-mono break-all' : ''}>{host || 'Every site'}</span><span className="text-green-700">Shown</span>
                </li>
              ))}
              {data.requests.map(r => (
                <li key={r.id} className="flex justify-between gap-4">
                  <span className="font-mono break-all">{r.domain}</span>
                  <span className="text-slate-500">{r.status === 'pending' ? 'Waiting for an answer' : 'Denied'}</span>
                </li>
              ))}
            </ul>
          )}
        </form>
      </div>
    </div>
  );
}
