import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';
import { useQuery } from '@tanstack/react-query';

const RELOADED_FOR = 'cg_reloaded_for';
const OWN_SCRIPT = scriptOf(document);

// Browsers can refuse storage. Without it a tab can't tell that it already
// reloaded, so it doesn't reload by itself at all.
function reloadedFor() {
  try { return sessionStorage.getItem(RELOADED_FOR); } catch { return null; }
}
function rememberReload(version) {
  try { sessionStorage.setItem(RELOADED_FOR, version); return true; } catch { return false; }
}

// The built script has a new file name whenever the site changed.
function scriptOf(doc) {
  return doc.querySelector('script[type="module"][src]')?.getAttribute('src') ?? null;
}

async function siteChanged({ signal }) {
  const res = await fetch('/', { cache: 'no-store', signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const script = scriptOf(new DOMParser().parseFromString(await res.text(), 'text/html'));
  return !!script && !!OWN_SCRIPT && script !== OWN_SCRIPT;
}

// Loads the new version of the site once it's installed. version: what the
// servers were updated to, or null while there is nothing to load yet.
//
// - It asks the site itself whether it changed. Behind a shared address the
//   server that answers can still be on the old version.
// - Each tab reloads once per version, so servers on different versions can't
//   make it go back and forth.
// - A page someone has clicked or typed on may hold unsaved work, so it stays.
//   The reload then happens when they open another page.
export function useAutoReload(version) {
  const { pathname } = useLocation();
  const used = useRef(null);                      // { field } once the page has been used
  const [held, setHeld] = useState(false);
  const already = version !== null && reloadedFor() === version;

  // Before the reload check below, so a page that just opened counts as unused.
  useLayoutEffect(() => { used.current = null; }, [pathname]);

  useEffect(() => {
    const onUse = e => {
      const typed = e.type === 'input' || e.type === 'change';
      if (typed) used.current = { field: e.target };
      // Update now is itself a click, and buttons on that page act at once.
      else if (window.location.pathname !== '/admin/system-updates') used.current ??= { field: null };
    };
    const events = ['click', 'input', 'change', 'drop'];
    events.forEach(name => document.addEventListener(name, onUse, true));
    return () => events.forEach(name => document.removeEventListener(name, onUse, true));
  }, []);

  const { data: changed = false } = useQuery({
    queryKey: ['site-changed', version],
    queryFn:  siteChanged,
    enabled:  version !== null && !already,
    refetchInterval: q => (q.state.data ? false : 30_000),
    refetchIntervalInBackground: true,
    retry: false,
    staleTime: 0,
  });
  const ready = changed && version !== null && !already;

  useEffect(() => {
    if (!ready) return;
    const inUse = pathname === '/admin/system-updates'
      ? used.current?.field?.isConnected            // the schedule form closes once it's sent
      : used.current;
    if (inUse) { setHeld(true); return; }
    if (rememberReload(version)) window.location.reload();
    else setHeld(true);
  }, [ready, pathname, version]);

  return { held: ready && held, reloaded: already };
}
