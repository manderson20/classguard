// What the My Lesson icon says about this iPad: one child's own, or shared by a
// class (?shared=1), and its serial number when the school filled it in (?ipad=…).
// Kept, because Google's sign-in comes back without it.
const KEY = 'cg_my_lesson';

export function thisIpad() {
  const params = new URLSearchParams(window.location.search);
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem(KEY)); } catch { /* start over */ }
  // A card opened with the Camera app, where nobody said whose iPad it is, signs
  // out again by itself.
  const ipad = {
    shared: params.has('shared') ? params.get('shared') !== '0' : saved ? saved.shared : window.location.hash.length > 1,
    ipad: /^[A-Za-z0-9]{6,40}$/.test(params.get('ipad') || '') ? params.get('ipad') : saved?.ipad,
  };
  if (!window.location.hash) localStorage.setItem(KEY, JSON.stringify(ipad));
  return ipad;
}

// The code of a card that was opened with the Camera app. Not left in the address.
export function cardInAddress() {
  const code = /^#([A-Z0-9]{16})$/.exec(window.location.hash)?.[1];
  if (code) window.history.replaceState(null, '', window.location.pathname);
  return code || null;
}
