// What students can do besides a ClassPulse lesson (services/classpulseClass.js, readAccess).
export const NAMES = { lesson: 'Lesson Only', websites: 'Lesson and These Websites', tab: 'Open as a Tab' };

// From what the server keeps to what the choice shows: { access, filter_id, websites }
export const shown = ({ access, websites }) => ({ access, filter_id: websites?.filter_id || '', websites: websites?.allowed_domains || [] });
export const accessOf = session => (session?.classroom_lock_enabled ? 'lesson' : session?.websites ? 'websites' : 'tab');
// A filter brings its own websites
export const toSend = ({ access, filter_id: filterId, websites }) => ({ access, ...(access === 'websites' && (filterId ? { filter_id: filterId } : { websites })) });
