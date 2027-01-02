import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { classTitle, startDefaults } from '../lib/classes';
import { shown, toSend } from '../lib/lessonAccess';
import LessonAccess from './classpulse/LessonAccess';
import { useFilters } from './classes/StartFields';
import Modal from './Modal';
import { PaceFields, paceBody, paceOf } from './classpulse/RunControls';

// Starts a ClassPulse lesson. `classId` is picked already. With `inClass`, from the live page of that class, which is
// in session. Otherwise the teacher picks a class, and one that isn't in session starts too.
export default function StartPulseSessionModal({ lesson, inClass = null, classId: wanted = null, onClose }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const filters = useFilters();
  const [picked, setPicked]     = useState(wanted);
  const [changed, setChanged]   = useState(null);
  const [starting, setStarting] = useState(false);
  const [error, setError]       = useState(null);
  const [pace, setPace]         = useState(paceOf);

  const { data: classes = [] } = useQuery({ queryKey: ['classes'], queryFn: () => api.get('/classes'), enabled: !inClass });
  const { data: last } = useQuery({ queryKey: ['classpulse-last-access'], queryFn: () => api.get('/classpulse/last-access'), staleTime: 0, gcTime: 0 });
  const running = classes.filter(c => c.active_lesson);
  const classId = inClass || (picked ?? (running.length === 1 ? running[0].id : ''));
  const cls = classes.find(c => c.id === classId);
  const access = changed || (last ? shown(last) : null);
  // A filter that was deleted since the last time
  if (access?.filter_id && !filters.some(f => f.id === access.filter_id)) access.filter_id = '';
  const shownAccess = access && !classId && access.access === 'websites' ? { ...access, access: 'tab' } : access;

  const untilDate = pace.pace === 'date';

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      if (cls && !cls.active_lesson && !untilDate) {
        const { ends, filterId } = startDefaults(cls, filters);
        await api.post(`/classes/${cls.id}/lessons`, { ends, ...(filterId ? { filter_id: filterId } : { restriction_mode: 'monitor' }) });
      }
      const session = await api.post('/classpulse/sessions/start', { lesson_id: lesson.id, class_id: classId || null, ...paceBody(pace), ...(!untilDate && toSend(shownAccess)) });
      navigate(`/classpulse/sessions/${session.id}/teach`);
    } catch (e) {
      setError(e.message || 'The lesson didn’t start. Try again.');
      setStarting(false);
    }
    qc.invalidateQueries({ queryKey: ['classes'] });
  };

  return (
    <Modal title="Start Lesson" onClose={onClose} footer={(
      <>
        <button type="button" onClick={onClose} className="btn-secondary" disabled={starting}>Cancel</button>
        <button type="button" onClick={start} className="btn-primary" disabled={starting || !shownAccess}>{starting ? 'Starting…' : 'Start'}</button>
      </>
    )}>
      <p className="font-medium text-slate-900 mb-4">{lesson.title}</p>
      {!inClass && (
        <label>
          <span className="label">Class</span>
          <select value={classId} onChange={e => setPicked(e.target.value)} className="input">
            <option value="">No Class</option>
            {classes.map(c => <option key={c.id} value={c.id}>{classTitle(c)}{c.active_lesson ? ' (In Session)' : ''}</option>)}
          </select>
        </label>
      )}
      <p className={`text-sm text-slate-600 mb-4 ${inClass ? '' : 'mt-2'}`}>
        {classId && untilDate ? (inClass || cls?.active_lesson ? 'Opens by itself on every student’s device.' : 'Students find it when they sign in at /pulse, or open the link you copy on the next page.')
          : classId ? `Opens by itself on every student’s device, and ends with the class.${cls && !cls.active_lesson ? ' The class starts too.' : ''}`
          : 'Students join with a code, which you see after you start.'}
      </p>
      <div className="mb-5"><PaceFields value={pace} onChange={setPace} cards={lesson.kind === 'cards'} /></div>
      {/* Nobody stays locked to a lesson for days */}
      {shownAccess && !untilDate && <LessonAccess value={shownAccess} onChange={setChanged} inClass={!!classId} />}
      {error && <p role="alert" className="text-sm text-red-700 mt-3">{error}</p>}
    </Modal>
  );
}
