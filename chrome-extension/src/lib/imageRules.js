// Small helpers for the image check, shared by the page and the service worker.

export function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

export const isSkipped = (host, skip = []) => skip.some(d => host === d || host.endsWith(`.${d}`));
