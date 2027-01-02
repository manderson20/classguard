import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiBookOpenOutline } from '@mdi/js';

// The title of a Google Workspace page, its one-line description and, with
// guide, a link to the setup steps.
export default function PageTitle({ title, guide, children }) {
  return (
    <div className="flex items-start justify-between gap-4 mb-4">
      <div>
        <h2 className="text-lg font-bold text-slate-900">{title}</h2>
        <p className="text-sm text-slate-500 mt-0.5">{children}</p>
      </div>
      {guide && (
        <Link to="/help/google-workspace-setup" className="tap inline-flex items-center gap-1.5 text-sm font-medium text-primary-700 hover:underline whitespace-nowrap">
          <Icon path={mdiBookOpenOutline} size={0.7}/>Setup Guide
        </Link>
      )}
    </div>
  );
}
