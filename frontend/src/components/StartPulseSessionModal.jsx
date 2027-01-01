import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import Modal from './Modal';

// Shared "Start session" modal for ClassPulse — used by the Hub, the Lesson
// Library, and the Lesson Builder's Present button, so the launch flow is
// identical no matter where a teacher is when they decide to go live.
export default function StartPulseSessionModal({ lesson, onClose }) {
  const navigate = useNavigate();
  const [classId, setClassId]         = useState('');
  const [lockEnabled, setLockEnabled] = useState(false);
  const [starting, setStarting]       = useState(false);
  const [error, setError]             = useState(null);

  const { data: classes = [] } = useQuery({
    queryKey: ['classes'],
    queryFn:  () => api.get('/classes'),
  });

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const session = await api.post('/classpulse/sessions/start', {
        lesson_id: lesson.id,
        class_id:  classId || null,
        mode: 'teacher_paced',
        classroom_lock_enabled: lockEnabled,
      });
      if (lockEnabled) await api.post(`/classpulse/sessions/${session.id}/lock`, {});
      navigate(`/classpulse/sessions/${session.id}/teach`);
    } catch (e) {
      setError(e.message || 'Failed to start session');
      setStarting(false);
    }
  };

  return (
    <Modal title="Start Session" onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary" disabled={starting}>Cancel</button>
        <button type="button" onClick={start} className="btn-primary" disabled={starting}>{starting ? 'Starting…' : 'Start'}</button>
      </>
    )}>
      <p className="font-medium text-slate-900 mb-4">{lesson.title}</p>
      <label>
        <span className="label">Class (Optional)</span>
        <select value={classId} onChange={e => setClassId(e.target.value)} className="input">
          <option value="">No Class / Open Session</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </label>
      <label className="flex items-start gap-3 cursor-pointer text-sm mt-4 py-1">
        <input type="checkbox" checked={lockEnabled} onChange={e => setLockEnabled(e.target.checked)}
          className="mt-0.5 w-4 h-4 flex-shrink-0 accent-primary-600" />
        <span>
          <span className="block font-medium text-slate-800">Focus students on this session</span>
          <span className="block text-slate-500">Opens the session on students&apos; devices and keeps them there.</span>
        </span>
      </label>
      {error && <p className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}
