import { Link, useLocation } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiHelpCircleOutline } from '@mdi/js';
import useHelpArticle from '../../lib/useHelpArticle';

// The help article for this page. data-help makes Layout hide its floating
// Help button, and small screens have one in the top bar instead.
export function HelpLink() {
  const { pathname } = useLocation();
  const { to, label } = useHelpArticle(pathname);
  if (pathname.startsWith('/help')) return <span data-help className="hidden" />;
  return (
    <Link to={to} title={label} data-help className="hidden lg:inline-flex items-center gap-1.5 px-2 pointer-coarse:min-h-11 text-sm font-medium text-primary-700 hover:underline">
      <Icon path={mdiHelpCircleOutline} size={0.7} />Help
    </Link>
  );
}

// The top of every page: title, one line of text (children), and the page's
// buttons, main one last.
export default function PageHeader({ title, actions, children }) {
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-x-4 gap-y-3 mb-5">
      <div className="min-w-0">
        <h1 className="text-2xl font-bold text-slate-900">{title}</h1>
        {children && <p className="text-sm text-slate-500 mt-0.5">{children}</p>}
      </div>
      <div className="flex flex-wrap sm:justify-end items-center gap-2 empty:hidden">
        <HelpLink />
        {actions}
        <div id="page-actions" className="contents" />
      </div>
    </div>
  );
}

// The same for a part of a page, such as one page of a side menu. In a column
// with a gap, the gap is its margin.
export function SectionHeader({ title, actions, children }) {
  return (
    <div className="flex flex-wrap sm:flex-nowrap items-start justify-between gap-x-4 gap-y-3 mb-4 [.flex-col>&]:mb-0">
      <div className="min-w-0">
        <h2 className="text-lg font-bold text-slate-900">{title}</h2>
        {children && <p className="text-sm text-slate-500 mt-0.5">{children}</p>}
      </div>
      {actions && <div className="flex flex-wrap sm:justify-end items-center gap-2 sm:flex-shrink-0">{actions}</div>}
    </div>
  );
}
