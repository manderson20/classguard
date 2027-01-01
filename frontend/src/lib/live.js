// Shared by the parts of the live class page.
import { inWords } from './classes';

export const hostOf = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url || ''; } };
export const isUnder = (host, list) => (list || []).some(d => host === d || host.endsWith(`.${d}`));
export const nameOf = s => s.full_name || s.email;

// Why a student can't be put in the Penalty Box, or asked for, right now.
export const inPenaltyBox = s => s.policy_mode === 'penalty_box';
export const penaltyNote = s => (inPenaltyBox(s) ? 'Already in the Penalty Box' : s.penalty_requested ? 'Request waiting for an answer' : null);

// What stopped a page: the class's own filter, or something else.
const BY_CLASS = new Set(['lesson', 'lesson_mode']);
const BLOCKED_BY = { penalty_box: 'Blocked by the Penalty Box', lockdown: 'Blocked by the lockdown test', google_lens: 'Google Lens is off' };

// Everything a card, the filters along the top and the sorting need to know
// about a student. `live` comes from GET /classes/:id/live.
export function readStudent({ student, live = {}, lesson, alerts, requests, locked, now }) {
  const page = live.page;
  const site = page ? hostOf(page.url) : '';
  const blocked = live.online && page?.action === 'blocked';
  const byClass = blocked && BY_CLASS.has(page.block_reason);
  const rule = live.filter || lesson;
  const allowed = rule?.restriction_mode !== 'monitor' && isUnder(site, rule?.allowed_domains);
  const offTask = !!(alerts && live.online && live.off_task_since && !allowed);
  const minutes = offTask ? Math.floor((now - live.off_task_since) / 60_000) : 0;
  return {
    student, site, blocked, byClass, offTask, allowedNow: byClass && allowed,
    name: nameOf(student), online: !!live.online, seenAt: live.seen_at, filter: live.filter,
    blockedText: !blocked ? '' : byClass ? (allowed ? 'Allowed now, try again' : 'Blocked by your filter') : BLOCKED_BY[page.block_reason] || 'Blocked by the school',
    // Only the school's own blocks can be lifted by an administrator.
    mayRequest: blocked && !byClass && !BLOCKED_BY[page.block_reason],
    // An approval says so until the student tries the site again.
    request: blocked ? requests.find(r => r.domain === site && (!r.for_student_id || r.for_student_id === student.id)
      && (r.status !== 'approved' || new Date(r.reviewed_at) > page.ts)) : null,
    offTaskText: minutes < 1 ? 'Off task' : `Off task for ${inWords(minutes)}`,
    hand: live.hand_at || null, restricted: inPenaltyBox(student), penaltyAsked: !!student.penalty_requested, test: locked,
    triedAt: blocked ? page.ts : null,
    attention: !!(live.hand_at || blocked || offTask),
  };
}

export const SHOW = [
  ['all', 'All', () => true],
  ['attention', 'Needs attention', s => s.attention],
  ['off', 'Off task', s => s.offTask],
  ['hands', 'Hands raised', s => s.hand],
  ['offline', 'Not online', s => !s.online],
];

const byName = (a, b) => a.name.localeCompare(b.name);
// Raised hands first, then blocked, then off task, then everyone else.
const urgency = s => (s.hand ? 0 : s.blocked ? 1 : s.offTask ? 2 : s.online ? 3 : 4);
export const SORTS = [
  ['attention', 'Needs attention first', (a, b) => urgency(a) - urgency(b) || byName(a, b)],
  ['name', 'Name', byName],
  ['site', 'Website', (a, b) => (a.site || '~').localeCompare(b.site || '~') || byName(a, b)],
];

export const SIZES = [
  ['small', 'Small', 'grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]'],
  ['medium', 'Medium', 'grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]'],
  ['large', 'Large', 'grid-cols-[repeat(auto-fill,minmax(24rem,1fr))]'],
  ['none', 'No screens', 'grid-cols-[repeat(auto-fill,minmax(16rem,1fr))]'],
];

// A choice this browser remembers.
export const remembered = (key, choices, fallback) => {
  try { const v = localStorage.getItem(key); return choices.some(c => c[0] === v) ? v : fallback; } catch { return fallback; }
};
export const remember = (key, value) => { try { localStorage.setItem(key, value); } catch { /* only a convenience */ } };
