import { useEffect, useState } from 'react';
import { Icon } from '@mdi/react';
import { mdiOpenInNew, mdiVolumeHigh } from '@mdi/js';

export const siteName = ({ url, label }) => label || new URL(url).hostname.replace(/^www\./, '');

// The sound is behind a sign-in, and an <audio src> can't send one
function Sound({ page }) {
  const { title, version } = page.audio;
  const [at, setAt] = useState({});
  useEffect(() => {
    let url = null, gone = false;
    setAt({});
    fetch(`/api/v1/classpulse/slide-audio/${page.id}?v=${version}`, { headers: { Authorization: `Bearer ${localStorage.getItem('cg_token')}` } })
      .then(r => (r.ok ? r.blob() : Promise.reject(new Error(r.status))))
      .then(blob => { if (!gone) { url = URL.createObjectURL(blob); setAt({ url }); } }, () => { if (!gone) setAt({ failed: true }); });
    return () => { gone = true; if (url) URL.revokeObjectURL(url); };
  }, [page.id, version]);
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0 max-w-full">
      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800 min-w-0"><Icon path={mdiVolumeHigh} size={0.85} className="text-primary-700 flex-shrink-0" /><span className="truncate">{title}</span></span>
      {at.failed ? <span className="text-sm text-red-700">The sound didn’t load</span> : <audio controls src={at.url} aria-label={title} className="h-11 w-72 max-w-full" />}
    </span>
  );
}

// The website and the sound of a slide. Nothing when it has neither.
export default function SlideExtras({ page, className = '' }) {
  if (!page?.website && !page?.audio) return null;
  return (
    <div className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${className}`}>
      {page.website && (
        <a href={page.website.url} target="_blank" rel="noreferrer" title={page.website.url} className="btn-primary min-h-11 max-w-full"><Icon path={mdiOpenInNew} size={0.8} className="flex-shrink-0" /><span className="truncate">Open {siteName(page.website)}</span></a>
      )}
      {page.audio && <Sound page={page} />}
    </div>
  );
}
