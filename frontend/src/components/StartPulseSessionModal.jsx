import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import api from '../lib/api';
import Modal from './Modal';

// Starts a ClassPulse lesson from the ClassPulse page, the library or the editor.
// Live Class starts one for its own class (components/live/PulseTab.jsx).
export default function StartPulseSessionModal({ lesson, onClose }) {
  const navigate = useNavigate();
  const [picked, setPicked]           = useState(null);
  const [lockEnabled, setLockEnabled] = useState(false);
  const [starting, setStarting]       = useState(false);
  const [error, setError]             = useState(null);

  const { data: classes = [] } = useQuery({
    queryKey: ['classes'],
    queryFn:  () => api.get('/classes'),
  });
  const running = classes.filter(c => c.active_lesson);
  const classId = picked ?? (running.length === 1 ? running[0].id : '');
  const inSession = running.some(c => c.id === classId);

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
      setError(e.message || 'The lesson didn’t start. Try again.');
      setStarting(false);
    }
  };

  return (
    <Modal title="Start Lesson" onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary" disabled={starting}>Cancel</button>
        <button type="button" onClick={start} className="btn-primary" disabled={starting}>{starting ? 'Starting…' : 'Start'}</button>
      </>
    )}>
      <p className="font-medium text-slate-900 mb-4">{lesson.title}</p>
      <label>
        <span className="label">Class</span>
        <select value={classId} onChange={e => setPicked(e.target.value)} className="input">
          <option value="">No Class</option>
          {classes.map(c => <option key={c.id} value={c.id}>{c.name}{c.active_lesson ? ' (In Session)' : ''}</option>)}
        </select>
      </label>
      <p className="text-sm text-slate-600 mt-2">
        {inSession ? 'Opens by itself on every student’s device, and ends with the class.'
          : classId ? <>This class isn’t in session, so students type the code. <Link to={`/classes/${classId}`} className="font-medium text-primary-700 hover:underline">Start the class first</Link> to open the lesson for them.</>
            : 'Students type the code to join.'}
      </p>
      <label className="flex items-start gap-3 cursor-pointer text-sm mt-4 py-1">
        <input type="checkbox" checked={lockEnabled} onChange={e => setLockEnabled(e.target.checked)}
          className="mt-0.5 w-4 h-4 flex-shrink-0 accent-primary-600" />
        <span>
          <span className="block font-medium text-slate-800">Keep students on this lesson</span>
          <span className="block text-slate-500">Everything else in Chrome is locked until you unlock it.</span>
        </span>
      </label>
      {error && <p role="alert" className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}
