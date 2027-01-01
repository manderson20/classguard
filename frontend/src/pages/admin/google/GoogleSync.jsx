import { Link } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiAccountGroupOutline, mdiAlertOutline, mdiCheckCircleOutline, mdiLaptop } from '@mdi/js';
import SyncButton from '../../../components/admin/SyncButton';
import { useAuth } from '../../../contexts/AuthContext';
import PageTitle from './PageTitle';

const PRIMARY = 'btn-primary text-sm whitespace-nowrap';
const SECONDARY = 'btn-secondary text-sm whitespace-nowrap';

function State({ source }) {
  const { lastSync, lastError } = source;
  return (
    <div className="sm:text-right">
      <div className={`text-sm font-medium inline-flex items-center gap-1 ${lastError ? 'text-red-700' : lastSync ? 'text-green-700' : 'text-slate-600'}`}>
        {(lastError || lastSync) && <Icon path={lastError ? mdiAlertOutline : mdiCheckCircleOutline} size={0.65}/>}
        {lastError ? 'Problem' : lastSync ? 'Synced' : 'Never Synced'}
      </div>
      {lastSync && <div className="text-xs text-slate-500">{new Date(lastSync).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</div>}
    </div>
  );
}

function SyncCard({ icon, title, count, source, buttons, children }) {
  return (
    <div className="card p-5">
      <div className="flex flex-wrap items-center gap-4">
        <Icon path={icon} size={1.1} className="text-primary-600 flex-shrink-0"/>
        <div className="flex-1 min-w-[12rem]">
          <h3 className="font-semibold text-slate-900">{title}</h3>
          <div className="text-sm text-slate-500 mt-0.5">{count}</div>
        </div>
        <State source={source}/>
        <div className="flex gap-2">{buttons}</div>
      </div>
      {children}
    </div>
  );
}

const Problem = ({ children }) => (
  <p className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{children}</p>
);

// Users and Chromebooks sync separately: one can fail while the other works.
export default function GoogleSync({ status }) {
  const { can } = useAuth();
  const { google, googleDevices } = status;
  if (!google) return <p className="text-sm text-slate-500">Loading…</p>;
  const maySync = google.configured && can('integrations.edit');

  return (
    <div>
      <PageTitle title="Sync">Runs every night after the first sync. Use the buttons to sync now.</PageTitle>
      {!google.configured && (
        <p className="card p-4 mb-4 text-sm text-slate-700">
          Google isn&apos;t connected yet. Start with <Link to="/admin/integrations/google/service-account" className="text-primary-700 font-medium hover:underline">Service Account</Link>.
        </p>
      )}
      <div className="flex flex-col gap-4">
        <SyncCard icon={mdiAccountGroupOutline} title="Users, Groups and Organizational Units" source={google}
          count={`${google.users.toLocaleString()} users, ${google.groups.toLocaleString()} groups`}
          buttons={maySync && <SyncButton label="Sync Users" endpoint="/integrations/sync/google" className={PRIMARY}/>}>
          {google.missing > 0 ? (
            <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 flex flex-wrap items-center gap-3">
              <div className="flex-1 min-w-[16rem] text-sm text-slate-800">
                <p>{google.lastError}</p>
                <p className="mt-1 font-semibold">Only turn them off if these people left. They can&apos;t sign in after that.</p>
              </div>
              {maySync && (
                <SyncButton label={`Turn Off ${google.missing} Accounts`} endpoint="/integrations/sync/google" body={{ turn_off: google.missing }} className={SECONDARY}
                  confirmText={`Turn off ${google.missing} accounts that are missing from Google's list?`} confirmDetail="Those people can't sign in to ClassGuard any more."/>
              )}
            </div>
          ) : google.lastError && <Problem>{google.lastError}</Problem>}
        </SyncCard>

        <SyncCard icon={mdiLaptop} title="Chromebooks" source={googleDevices} count={`${googleDevices.deviceCount.toLocaleString()} devices`}
          buttons={<>
            <Link to="/admin/integrations/devices" state={{ source: 'google_admin' }} className={SECONDARY}>View Chromebooks</Link>
            {maySync && <SyncButton label="Sync Chromebooks" endpoint="/integrations/sync/google-devices" className={PRIMARY}/>}
          </>}>
          {googleDevices.lastError && <Problem>{googleDevices.lastError}</Problem>}
        </SyncCard>
      </div>
    </div>
  );
}
