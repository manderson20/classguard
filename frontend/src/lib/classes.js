// Shared by My Classes, the class page and the strip along the top.

export const periodName = p => (!p ? '' : /^(\d{1,2}|[A-Za-z])$/.test(p.trim()) ? `Period ${p.trim()}` : p.trim());
export const classTitle = cls => [cls.name, periodName(cls.period)].filter(Boolean).join(', ');

export const clockTime = at => new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
export const minutesUntil = (at, now = Date.now()) => Math.max(0, Math.round((new Date(at) - now) / 60_000));

export function inWords(minutes) {
  const h = Math.floor(minutes / 60), m = minutes % 60;
  const hours = h ? `${h} ${h === 1 ? 'hour' : 'hours'}` : '';
  return [hours, m || !h ? `${m} ${m === 1 ? 'minute' : 'minutes'}` : ''].filter(Boolean).join(' ');
}

// "Ends 10:12 AM, 31 minutes left"
export const endsText = (lesson, now) => (lesson.ends_at
  ? `Ends ${clockTime(lesson.ends_at)}, ${inWords(minutesUntil(lesson.ends_at, now))} left`
  : 'Ends when you end it');

// When a class can end: { value, label }. The value is what the server takes.
export function endChoices(cls) {
  return [
    ...(cls.bell_at ? [{ value: 'bell', label: `At the bell, ${clockTime(cls.bell_at)}` }] : []),
    { value: 'open', label: 'When I end it' },
    ...[15, 30, 45, 60, 90, 120, 180].map(m => ({ value: String(m), label: `In ${inWords(m)}` })),
  ];
}

// What a class starts with unless the teacher changes it: what it had last time.
export function startDefaults(cls, filters) {
  const ends = endChoices(cls).map(c => c.value);
  return {
    filterId: filters.some(f => f.id === cls.start_filter_id) ? cls.start_filter_id : '',
    ends: ends.includes(cls.start_ends) ? cls.start_ends : ends[0],
  };
}

const COLORS = ['#2563eb', '#0d9488', '#d97706', '#7c3aed', '#db2777', '#4d7c0f'];
// The same subject has the same color, whatever its period.
export function classColors(classes) {
  const names = [...new Set(classes.map(c => c.name))].sort((a, b) => a.localeCompare(b));
  return new Map(names.map((name, i) => [name, COLORS[i % COLORS.length]]));
}

export const DEVICES = [['chromebook', 'Chromebook'], ['mac', 'MacBook'], ['windows', 'PC'], ['linux', 'Linux computer']];
