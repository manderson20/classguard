import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import api from '../../lib/api';
import { classTitle } from '../../lib/classes';
import Modal from '../Modal';

const who = (names, all) => (names.length === all ? 'everyone in the class' : names.length > 4 ? `${names.length} of ${all} students` : names.join(', '));

// Would this site open for a class?
export default function CheckWebsiteModal({ classes, classId = null, onClose }) {
  const [site, setSite] = useState('');
  const [id, setId] = useState(classId || classes[0]?.id || '');
  const check = useMutation({ mutationFn: () => api.get(`/classes/${id}/check-site?site=${encodeURIComponent(site)}`) });
  const r = check.data;
  const none = r && !r.blocked_by_school.length && !r.blocked_by_class.length;
  const change = (set, value) => { set(value); check.reset(); };
  return (
    <Modal title="Check a Website" onClose={onClose}>
      <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); check.mutate(); }}>
        <div>
          <label className="label" htmlFor="check-site">Website</label>
          <input id="check-site" className="input" autoFocus placeholder="example.org" value={site} onChange={e => change(setSite, e.target.value)} />
        </div>
        {!classId && (
          <div>
            <label className="label" htmlFor="check-class">Class</label>
            <select id="check-class" className="input" value={id} onChange={e => change(setId, e.target.value)}>
              {classes.map(c => <option key={c.id} value={c.id}>{classTitle(c)}</option>)}
            </select>
          </div>
        )}
        <button className="btn-primary" disabled={!site.trim() || !id || check.isPending}>{check.isPending ? 'Checking…' : 'Check'}</button>
      </form>
      <div aria-live="polite" className="text-sm mt-4 space-y-2">
        {check.error && <p className="text-rose-700">{check.error.message}</p>}
        {r && r.students === 0 && <p className="text-slate-600">This class has no students yet, so there is nothing to check.</p>}
        {r && r.students > 0 && none && <p className="bg-emerald-50 text-emerald-900 rounded-xl p-3"><b>{r.host} opens</b> for everyone in the class.</p>}
        {r && r.blocked_by_school.length > 0 && <p className="bg-red-50 text-red-900 rounded-xl p-3"><b>{r.host} is blocked by the school</b> for {who(r.blocked_by_school, r.students)}.</p>}
        {r && r.blocked_by_class.length > 0 && <p className="bg-amber-50 text-amber-900 rounded-xl p-3"><b>{r.host} is blocked by this class’s filter</b> for {who(r.blocked_by_class, r.students)}. You can change the filter at any time.</p>}
        {r && r.passive.length > 0 && <p className="text-slate-600">Passive Mode is on, so the school’s block doesn’t stop {who(r.passive, r.students)} yet.</p>}
      </div>
    </Modal>
  );
}
