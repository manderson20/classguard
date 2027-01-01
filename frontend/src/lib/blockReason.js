// Why a page was blocked, in words. The reasons come from the DNS filter and
// from Chrome (backend/src/services/passiveMode.js).
const LABELS = {
  deny_list: 'on a block list', url_rule: 'blocked web address', blocklist: 'on a downloaded list',
  default_deny: 'not on the allow list', direct_ip: 'address made of numbers', lesson_mode: 'not part of this lesson',
  penalty_box: 'Penalty Box', lockdown: 'locked test', google_lens: 'Google Lens is off',
  policy: 'school policy', safety_check_unavailable: 'could not be checked',
};

export function blockReason(reason) {
  if (!reason) return null;
  if (reason.startsWith('category:')) return `category ${reason.slice(9).replace(/_/g, ' ')}`;
  return LABELS[reason] || reason;
}
