// Small helpers for the image check, shared by the page and the service worker.

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export const isSkipped = (host, skip = []) => skip.some(d => host === d || host.endsWith(`.${d}`));

// Sites where this student sees every picture, such as for a medical class.
// Their pictures are still covered in screenshots.
export const isUnblurred = (host, rules) => rules?.unblurred === true || isSkipped(host, rules?.unblurred || []);

// Drawings such as logos, which the checker can't read. Only the file name
// counts, so "photo.jpg?x=.svg" is still checked.
export const isVector = src => src.startsWith('data:image/svg') || src.split(/[?#]/)[0].toLowerCase().endsWith('.svg');
