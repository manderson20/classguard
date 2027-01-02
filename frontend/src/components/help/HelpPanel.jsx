import { useEffect, useRef } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiClose } from '@mdi/js';
import api from '../../lib/api';
import { Guide, GuideList, LINK, useGuide } from './Guides';

// Help opens over the page, so the page keeps its place and everything typed on
// it. This catches the click on every link to /help, wherever it is, so a new
// link needs nothing extra. Opening it in a new tab, and links with
// data-full-page, still go to the Help Center page.
//
// The open guide is kept in the browser's history under the same address. That
// makes the Back button close the panel, whichever guide is open by then.
export default function HelpPanel() {
  const location = useLocation();
  const navigate = useNavigate();
  const onHelpPage = /^\/help(\/|$)/.test(location.pathname);
  const slug = onHelpPage ? undefined : location.state?.help;   // '' is the list of guides
  const isOpen = slug !== undefined;

  useEffect(() => {
    if (onHelpPage) return;
    const onClick = (e) => {
      if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target.closest?.('a[href]');
      const guide = link?.getAttribute('href').match(/^\/help(?:\/([\w-]+))?$/);
      if (!guide || guide[1] === 'new' || link.target || 'fullPage' in link.dataset) return;
      e.preventDefault();   // the link itself then does nothing
      const { pathname, search, hash, state } = location;
      navigate({ pathname, search, hash }, { state: { ...state, help: guide[1] || '' }, replace: isOpen });
    };
    document.addEventListener('click', onClick, true);
    return () => document.removeEventListener('click', onClick, true);
  }, [location, navigate, onHelpPage, isOpen]);

  return isOpen && <Panel slug={slug} onClose={() => navigate(-1)} />;
}

function Panel({ slug, onClose }) {
  const dialog = useRef(null);
  const closing = useRef(false);
  const { data: article, isError } = useGuide(slug);

  // A second click before the panel is gone must not go back twice.
  const close = () => {
    if (closing.current) return;
    closing.current = true;
    onClose();
  };

  useEffect(() => {
    const el = dialog.current;
    el.showModal();
    // For ClassGuard Usage, where opening the panel counts as opening Help.
    api.post('/analytics/page', { page: '/help' }).catch(() => {});
    return () => el.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-label="Help"
      onCancel={e => { e.preventDefault(); close(); }}
      // Escape closes only the panel, not a window of the page under it.
      onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); } }}
      onClick={e => { if (e.target === e.currentTarget) close(); }}
      className="help-panel fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-[36rem] max-w-[92vw] bg-white shadow-2xl backdrop:bg-black/40"
    >
      <div className="h-full flex flex-col">
        <div className="flex items-center gap-4 pl-5 pr-3 py-2 border-b border-slate-200 flex-shrink-0">
          {slug ? <Link to="/help" className={LINK}>← All Guides</Link> : <h2 className="text-lg font-bold text-slate-900">Help</h2>}
          <Link to={slug ? `/help/${slug}` : '/help'} replace data-full-page className={`${LINK} ml-auto`}>Open Full Page</Link>
          <button type="button" autoFocus onClick={close} aria-label="Close" className="p-2 inline-flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-900">
            <Icon path={mdiClose} size={1} />
          </button>
        </div>
        <div key={slug} className="flex-1 overflow-y-auto overscroll-contain p-5">
          {!slug ? <GuideList />
            : article ? <Guide article={article} />
              : <p className="text-sm text-slate-500">{isError ? 'This guide couldn\'t be opened.' : 'Loading…'}</p>}
        </div>
      </div>
    </dialog>
  );
}
