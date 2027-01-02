import { useAuth } from '../../contexts/AuthContext';
import PageHeader from '../../components/page/PageHeader';
import SideMenu from '../../components/page/SideMenu';
import AutomaticPromotion from './ha/AutomaticPromotion';
import Certificate from './ha/Certificate';
import FirewallPorts from './ha/FirewallPorts';
import JoinCluster from './ha/JoinCluster';
import Replication from './ha/Replication';
import Servers from './ha/Servers';
import SiteAddress from './ha/SiteAddress';
import SharedAddress from './ha/SharedAddress';
import TwoPrimaries from './ha/TwoPrimaries';

const BASE = '/admin/ha';
const PAGES = [
  ['Cluster', [['', 'Servers', Servers], ['join', 'Join a Cluster', JoinCluster]]],
  ['Failover', [['shared-address', 'Shared Address', SharedAddress], ['automatic-promotion', 'Automatic Promotion', AutomaticPromotion], ['replication', 'Database Replication', Replication]]],
  ['Network', [['site-address', 'Site Address', SiteAddress], ['certificate', 'TLS Certificate', Certificate], ['firewall', 'Firewall Ports', FirewallPorts]]],
];
const address = key => (key ? `${BASE}/${key}` : BASE);

// page comes from the address, see App.jsx.
export default function HaPage({ page = '' }) {
  const may = useAuth().user?.role === 'superadmin';
  const [, , Page] = PAGES.flatMap(([, pages]) => pages).find(([key]) => key === page);
  return (
    <div className="p-6 max-w-7xl mx-auto">
      <PageHeader title="High Availability">Keeps ClassHawk working when one server stops.</PageHeader>
      <TwoPrimaries />
      <SideMenu label="High Availability" current={address(page)}
        groups={PAGES.map(([heading, pages]) => [heading, pages.map(([key, label]) => [address(key), label])])}>
        <Page may={may} />
      </SideMenu>
    </div>
  );
}
