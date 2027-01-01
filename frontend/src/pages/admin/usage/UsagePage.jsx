import { useSearchParams } from 'react-router';
import { Icon } from '@mdi/react';
import { mdiDownloadOutline } from '@mdi/js';
import { useAuth } from '../../../contexts/AuthContext';
import { can, canHere } from '../../../lib/access';
import { downloadFile } from '../../../lib/download';
import { tell } from '../../../lib/ask';
import Choice from '../../../components/page/Choice';
import PageHeader from '../../../components/page/PageHeader';
import Tabs from '../../../components/page/Tabs';
import OverviewTab from './OverviewTab';
import PeopleTab from './PeopleTab';
import ChangesTab from './ChangesTab';

const DAYS = [['7', '7 Days'], ['30', '30 Days'], ['year', 'School Year']];
const PARTS = { overview: OverviewTab, people: PeopleTab, changes: ChangesTab };
const FILES = {
  overview: ['/analytics/usage/export.csv', 'classguard-usage.csv'],
  people:   ['/analytics/usage/export.csv', 'classguard-usage-by-person.csv'],
  changes:  ['/analytics/changes/export.csv', 'classguard-changes.csv'],
};

// What is chosen is in the address, so Back and a saved link work.
export default function UsagePage() {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const tabs = [
    ...(canHere(user, 'staff_analytics.view') ? [['overview', 'Overview'], ['people', 'Teachers']] : []),
    ...(can(user, 'change_log.view') ? [['changes', 'Changes']] : []),
  ];
  const tab  = tabs.some(([key]) => key === params.get('tab')) ? params.get('tab') : tabs[0][0];
  const days = DAYS.some(([key]) => key === params.get('days')) ? params.get('days') : '30';
  const show = (next) => setParams(now => {
    const all = { ...Object.fromEntries(now), ...next };
    return Object.fromEntries(Object.entries(all).filter(([, v]) => v));
  });

  const search = new URLSearchParams({ days, ...(params.get('school') && { school: params.get('school') }) });
  if (tab === 'changes' && params.get('area')) search.set('area', params.get('area'));
  const [path, name] = FILES[tab];
  const save = () => downloadFile(`${path}?${search}&tab=${tab}`, name).catch(err => tell(err.message));
  const Part = PARTS[tab];

  return (
    <div className="p-4 sm:p-6 max-w-7xl mx-auto">
      <PageHeader title="ClassGuard Usage" actions={(
        <button type="button" className="btn-secondary inline-flex items-center gap-1.5" onClick={save}>
          <Icon path={mdiDownloadOutline} size={0.7} />Export
        </button>
      )}>
        How staff use ClassGuard.
      </PageHeader>
      <Tabs tabs={tabs} value={tab} onChange={key => show({ tab: key, page: '', feature: '', unused: '', area: '' })} />
      <Part search={search} params={params} show={show}
        time={<Choice label="Time" options={DAYS} value={days} onChange={value => show({ days: value, page: '' })} />} />
    </div>
  );
}
