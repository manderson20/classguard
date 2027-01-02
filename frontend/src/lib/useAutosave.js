import { useCallback, useEffect, useRef, useState } from 'react';
import { tell } from './ask';

// Saves a moment after the last change, one save at a time, and right away when
// the page goes to something else. `save` has to read the newest values itself.
// Gives { touch, flush, state }, where state is 'saved', 'saving' or 'failed'.
export default function useAutosave(save, what) {
  const [state, setState] = useState('saved');
  const latest = useRef(save);
  const job = useRef({ dirty: false, timer: null, running: null });
  useEffect(() => { latest.current = save; });

  const flush = useCallback(() => {
    const j = job.current;
    clearTimeout(j.timer);
    j.running ||= (async () => {
      try {
        while (j.dirty) {
          j.dirty = false;
          await latest.current();
        }
        setState('saved');
        return true;
      } catch (e) {
        j.dirty = true;
        setState('failed');
        tell(`${what} wasn't saved`, e.message);
        return false;
      } finally {
        j.running = null;
      }
    })();
    return j.running;
  }, [what]);

  const touch = useCallback(() => {
    const j = job.current;
    j.dirty = true;
    setState('saving');
    clearTimeout(j.timer);
    j.timer = setTimeout(flush, 700);
  }, [flush]);

  useEffect(() => {
    const j = job.current;
    const leaving = e => { if (j.dirty || j.running) { flush(); e.preventDefault(); } };
    window.addEventListener('beforeunload', leaving);
    return () => {
      window.removeEventListener('beforeunload', leaving);
      if (j.dirty) flush();
    };
  }, [flush]);

  return { touch, flush, state };
}
