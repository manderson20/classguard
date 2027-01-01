import { useEffect, useMemo, useState } from 'react';

// Counts down on a slide with a timer. run: { ms_left, closed } as the server gave it.
// The server sends how long is left, because a device's own clock can be wrong.
export default function useTimeLeft(run) {
  const [now, setNow] = useState(Date.now);
  const end = useMemo(() => (run?.ms_left ? Date.now() + run.ms_left : null), [run]);
  useEffect(() => {
    if (!end) return;
    const tick = () => { setNow(Date.now()); if (Date.now() >= end) clearInterval(timer); };
    const timer = setInterval(tick, 250);
    tick();
    return () => clearInterval(timer);
  }, [end]);
  const seconds = end ? Math.min(Math.ceil((end - now) / 1000), Math.ceil(run.ms_left / 1000)) : null;
  return { closed: run?.closed === true || (seconds !== null && seconds <= 0), seconds: seconds > 0 ? seconds : null };
}

export const clock = seconds => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
