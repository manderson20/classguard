// A site someone may want to look at before deciding about it. Opens in a new
// tab, and the site isn't told that the visit came from ClassGuard.
export default function SiteLink({ host }) {
  return (
    <a href={`https://${host}`} target="_blank" rel="noopener noreferrer" title={`Open ${host} in a new tab`}
      className="font-mono text-primary-700 hover:underline break-all">
      {host}<span aria-hidden="true" className="ml-1 text-slate-400">↗</span><span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}
