import { Routes, Route, Navigate, useLocation } from 'react-router';
import { useAuth } from './contexts/AuthContext';
import { mayOpen } from './lib/access';

// Layout
import Layout, { firstPage } from './components/Layout';
import NoAccess from './components/NoAccess';
import PassiveModeBanner from './components/PassiveModeBanner';
import AskWindow from './components/page/AskWindow';

// Auth pages
import Login        from './pages/Login';
import AuthCallback from './pages/AuthCallback';
import Wallboard    from './pages/Wallboard';
import Setup        from './pages/Setup';
import SetupWizard  from './pages/SetupWizard';

// Teacher pages
import Classes      from './pages/Classes';
import ClassDetail  from './pages/ClassDetail';
import ActiveLesson from './pages/ActiveLesson';
import FiltersPage from './pages/FiltersPage';
import PenaltyBox      from './pages/PenaltyBox';
import LockdownTests   from './pages/LockdownTests';
import PhoneDirectory  from './pages/PhoneDirectory';

// Admin pages
import AdminDashboard  from './pages/admin/AdminDashboard';
import UsersPage       from './pages/admin/UsersPage';
import UserDetail      from './pages/admin/UserDetail';
import PolicyMapPage from './pages/admin/PolicyMapPage';
import PoliciesPage      from './pages/admin/PoliciesPage';
import PolicyEditor      from './pages/admin/PolicyEditor';
import SchoolFiltersPage   from './pages/admin/SchoolFiltersPage';
import UnblockRequestsPage from './pages/admin/UnblockRequestsPage';
import StaffFilterPage from './pages/admin/StaffFilterPage';
import GroupsPage          from './pages/admin/GroupsPage';
import CustomRolesPage     from './pages/admin/CustomRolesPage';
import FilterGroupsPage   from './pages/admin/FilterGroupsPage';
import DnsLogs         from './pages/admin/DnsLogs';
import DnsStats        from './pages/admin/DnsStats';
import DnsRecordsPage  from './pages/admin/DnsRecordsPage';
import BrowserHistoryPage from './pages/admin/BrowserHistoryPage';
import WebActivityPage from './pages/admin/WebActivityPage';
import BlocklistsPage     from './pages/admin/BlocklistsPage';
import ContentCategories  from './pages/admin/ContentCategories';
import ImportWebsitesPage from './pages/admin/ImportWebsitesPage';
import WindowsImportPage from './pages/admin/WindowsImportPage';
import SiteReviewPage from './pages/admin/SiteReviewPage';
import UnblurredPicturesPage from './pages/admin/UnblurredPicturesPage';
import PassiveModePage from './pages/admin/PassiveModePage';
import IpamFullPage    from './pages/admin/IpamFullPage';
import DhcpManagement    from './pages/admin/DhcpManagement';
import DhcpV6Management from './pages/admin/DhcpV6Management';
import SettingsPage    from './pages/admin/SettingsPage';
import IntegrationsPage from './pages/admin/IntegrationsPage';
import PhoneSystemPage  from './pages/admin/PhoneSystemPage';
import HaPage          from './pages/admin/HaPage';
import SystemUpdatesPage from './pages/admin/SystemUpdatesPage';
import NtpPage         from './pages/admin/NtpPage';
import AiPage          from './pages/admin/AiPage';
import NetworkPage     from './pages/admin/NetworkPage';
import NetworkToolsPage from './pages/admin/NetworkToolsPage';
import NetworkDeviceDetail from './pages/admin/NetworkDeviceDetail';
import SystemHealthPage from './pages/admin/SystemHealthPage';
import RosterPage          from './pages/admin/RosterPage';
import RadiusPage          from './pages/admin/RadiusPage';
import ScreenshotsPage     from './pages/admin/ScreenshotsPage';
import SafetyAlertsPage    from './pages/admin/SafetyAlertsPage';
import ChatAuditPage       from './pages/admin/ChatAuditPage';
import AiChatsPage         from './pages/admin/AiChatsPage';
import AiChatDetailPage    from './pages/admin/AiChatDetailPage';
import DeviceViewAuditPage from './pages/admin/DeviceViewAuditPage';
import ImpersonationAuditPage from './pages/admin/ImpersonationAuditPage';
import BackupPage          from './pages/admin/BackupPage';
import SecurityScanPage    from './pages/admin/SecurityScanPage';
import ReportsPage         from './pages/admin/ReportsPage';
import LostModePage        from './pages/admin/LostModePage';
import FilterBypassPage    from './pages/admin/FilterBypassPage';
import HelpCenterPage      from './pages/admin/HelpCenterPage';
import VpnPage             from './pages/admin/VpnPage';
import UsagePage           from './pages/admin/usage/UsagePage';
import ScreenTimePage      from './pages/admin/ScreenTimePage';
import BellSchedulePage    from './pages/admin/BellSchedulePage';
import InfosecIqDashboard      from './pages/admin/infoseciq/InfosecIqDashboard';
import InfosecIqLearners       from './pages/admin/infoseciq/InfosecIqLearners';
import InfosecIqCampaigns      from './pages/admin/infoseciq/InfosecIqCampaigns';
import InfosecIqCampaignDetail from './pages/admin/infoseciq/InfosecIqCampaignDetail';
import InfosecIqGradeCards     from './pages/admin/infoseciq/InfosecIqGradeCards';

// ClassPulse
import ClassPulseHub      from './pages/classpulse/ClassPulseHub';
import LessonLibrary      from './pages/classpulse/LessonLibrary';
import LessonBuilder      from './pages/classpulse/LessonBuilder';
import TeachSession       from './pages/classpulse/TeachSession';
import SessionResults     from './pages/classpulse/SessionResults';
import Gradebook          from './pages/classpulse/Gradebook';
import GradeAnswers       from './pages/classpulse/GradeAnswers';
import LessonNotes        from './pages/classpulse/LessonNotes';
import PracticeSession    from './pages/classpulse/PracticeSession';
import JoinWithCode       from './pages/classpulse/JoinWithCode';
import PresentSession     from './pages/classpulse/PresentSession';
import MyLesson           from './pages/classpulse/MyLesson';
import StudentJoin        from './pages/classpulse/StudentJoin';
import ClassPulseAdminPage from './pages/admin/ClassPulseAdminPage';
import StudentCardsPage from './pages/admin/StudentCardsPage';

// Fleet pages
import FleetOverview    from './pages/fleet/FleetOverview';
import FleetDevices     from './pages/fleet/FleetDevices';
import FleetChromebooks from './pages/fleet/FleetChromebooks';
import FleetApple       from './pages/fleet/FleetApple';
import FleetMacApp      from './pages/fleet/FleetMacApp';
import FleetPcApp       from './pages/fleet/FleetPcApp';
import MacAppUse        from './pages/fleet/MacAppUse';
import OverrideCodes    from './pages/fleet/OverrideCodes';
import FleetCrossSync   from './pages/fleet/FleetCrossSync';
import FleetOffline     from './pages/fleet/FleetOffline';
import FleetUnprotected from './pages/fleet/FleetUnprotected';
import FleetLifecycle   from './pages/fleet/FleetLifecycle';

// Signed-in staff only. What each page needs on top of that is in
// lib/access.js: Layout checks it for the pages inside it, and pages outside
// the layout name their own path here.
function RequireAuth({ children, path }) {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-slate-400 text-sm">Loading…</div>
      </div>
    );
  }

  // The link in the Google Slides panel has to survive signing in
  if (!user) return <Navigate to={location.pathname === '/classpulse/lessons/new' ? `/login?next=${encodeURIComponent(location.pathname + location.search)}` : '/login'} replace />;
  if (user.role === 'student') return <Navigate to="/login?error=insufficient_role" replace />;

  // Redirect superadmins through the setup wizard on first login
  if (user.role === 'superadmin' && !user.wizardComplete && location.pathname !== '/wizard') {
    return <Navigate to="/wizard" replace />;
  }

  if (path && !mayOpen(user, path)) return <NoAccess />;

  return children;
}

function DefaultRedirect() {
  const { user } = useAuth();
  return <Navigate to={firstPage(user)} replace />;
}

export default function App() {
  return (
    <>
    <AskWindow />
    <Routes>
      <Route path="/setup"          element={<Setup />} />
      <Route path="/login"         element={<Login />} />
      <Route path="/auth/callback" element={<AuthCallback />} />
      {/* Chrome-less; auths via JWT or kiosk metrics token inside the page. */}
      <Route path="/wallboard"     element={<Wallboard />} />

      {/* First-time setup wizard — requires auth but bypasses Layout */}
      <Route path="/wizard" element={<RequireAuth><PassiveModeBanner /><SetupWizard /></RequireAuth>} />

      {/* Practice run: the teacher's and a student's page side by side, without the menu */}
      <Route path="/classpulse/lessons/:id/practice" element={<RequireAuth path="/classpulse/lessons/:id/practice"><PracticeSession /></RequireAuth>} />

      {/* Projector view — chrome-free like the preview; goes on the board */}
      <Route path="/classpulse/sessions/:id/present" element={<RequireAuth path="/classpulse/sessions/:id/present"><PresentSession /></RequireAuth>} />

      <Route element={<RequireAuth><Layout /></RequireAuth>}>
        <Route index element={<DefaultRedirect />} />

        <Route path="/classes"                 element={<Classes />} />
        <Route path="/classes/:classId"        element={<ClassDetail />} />
        <Route path="/classes/:classId/lesson" element={<ActiveLesson />} />
        <Route path="/filters"                 element={<FiltersPage />} />
        <Route path="/penalty-box"             element={<PenaltyBox />} />
        <Route path="/phone-directory"         element={<PhoneDirectory />} />
        <Route path="/lockdown"                element={<LockdownTests />} />
        <Route path="/help"                    element={<HelpCenterPage />} />
        <Route path="/help/:slug"              element={<HelpCenterPage />} />
        {/* ClassPulse — teacher-accessible */}
        <Route path="/classpulse"                      element={<ClassPulseHub />} />
        <Route path="/classpulse/lessons"              element={<LessonLibrary />} />
        <Route path="/classpulse/lessons/new"          element={<LessonBuilder />} />
        <Route path="/classpulse/lessons/:id/edit"     element={<LessonBuilder />} />
        <Route path="/classpulse/sessions/:id/teach"   element={<TeachSession />} />
        <Route path="/classpulse/sessions/:id/results" element={<SessionResults />} />
        <Route path="/classpulse/gradebook"            element={<Gradebook />} />
        <Route path="/classpulse/sessions/:id/grade"   element={<GradeAnswers />} />

        {/* Admin */}
        <Route path="/admin"                        element={<AdminDashboard />} />
        <Route path="/admin/usage"                  element={<UsagePage />} />
        <Route path="/admin/screen-time"            element={<ScreenTimePage />} />
        <Route path="/admin/bell-schedule"          element={<BellSchedulePage />} />
        <Route path="/admin/users"                  element={<UsersPage />} />
        <Route path="/admin/users/:userId"          element={<UserDetail />} />
        <Route path="/admin/policies"               element={<PoliciesPage />} />
        <Route path="/admin/policy-map"             element={<PolicyMapPage />} />
        <Route path="/admin/policies/:policyId"     element={<PolicyEditor />} />
        <Route path="/admin/school-filters"          element={<SchoolFiltersPage />} />
        <Route path="/admin/unblock-requests"        element={<UnblockRequestsPage />} />
        <Route path="/admin/staff-filter"            element={<StaffFilterPage />} />
        <Route path="/admin/groups"                 element={<GroupsPage />} />
        <Route path="/admin/filter-groups"          element={<FilterGroupsPage />} />
        <Route path="/admin/dns/logs"               element={<DnsLogs />} />
        <Route path="/admin/dns/stats"              element={<DnsStats />} />
        <Route path="/admin/dns/records"            element={<DnsRecordsPage />} />
        <Route path="/admin/browser-history"        element={<BrowserHistoryPage />} />
        <Route path="/admin/web-activity"           element={<WebActivityPage />} />
        <Route path="/admin/blocklists"             element={<BlocklistsPage />} />
        <Route path="/admin/categories"            element={<ContentCategories />} />
        <Route path="/admin/site-review"           element={<SiteReviewPage />} />
        <Route path="/admin/unblurred-pictures"    element={<UnblurredPicturesPage />} />
        <Route path="/admin/passive-mode"          element={<PassiveModePage />} />
        <Route path="/admin/import-websites"       element={<ImportWebsitesPage />} />
        <Route path="/admin/ipam"                   element={<IpamFullPage page="subnets" />} />
        <Route path="/admin/ipam/vlans" element={<IpamFullPage page="vlans" />} />
        <Route path="/admin/ipam/vrfs" element={<IpamFullPage page="vrfs" />} />
        <Route path="/admin/ipam/sections" element={<IpamFullPage page="sections" />} />
        <Route path="/admin/ipam/locations" element={<IpamFullPage page="locations" />} />
        <Route path="/admin/ipam/bgp" element={<IpamFullPage page="bgp" />} />
        <Route path="/admin/ipam/nat" element={<IpamFullPage page="nat" />} />
        <Route path="/admin/ipam/multicast" element={<IpamFullPage page="multicast" />} />
        <Route path="/admin/ipam/calculator" element={<IpamFullPage page="calculator" />} />
        <Route path="/admin/ipam/activity" element={<IpamFullPage page="activity" />} />
        <Route path="/admin/phones"                 element={<PhoneSystemPage page="phones" />} />
        <Route path="/admin/phones/ring-groups" element={<PhoneSystemPage page="ring-groups" />} />
        <Route path="/admin/phones/paging-groups" element={<PhoneSystemPage page="paging-groups" />} />
        <Route path="/admin/phones/parking-lots" element={<PhoneSystemPage page="parking-lots" />} />
        <Route path="/admin/phones/caller-id" element={<PhoneSystemPage page="caller-id" />} />
        <Route path="/admin/phones/did-numbers" element={<PhoneSystemPage page="did-numbers" />} />
        <Route path="/admin/phones/extension-rules" element={<PhoneSystemPage page="extension-rules" />} />
        <Route path="/admin/phones/change-workflow" element={<PhoneSystemPage page="change-workflow" />} />
        <Route path="/admin/dhcp"                   element={<DhcpManagement />} />
        <Route path="/admin/dhcpv6"                element={<DhcpV6Management />} />
        <Route path="/admin/windows-import"        element={<WindowsImportPage />} />
        <Route path="/admin/integrations"           element={<IntegrationsPage />} />
        <Route path="/admin/integrations/devices" element={<IntegrationsPage page="devices" />} />
        <Route path="/admin/integrations/mosyle" element={<IntegrationsPage page="mosyle" />} />
        <Route path="/admin/integrations/snipe-it" element={<IntegrationsPage page="snipe-it" />} />
        <Route path="/admin/integrations/zammad" element={<IntegrationsPage page="zammad" />} />
        <Route path="/admin/integrations/zabbix" element={<IntegrationsPage page="zabbix" />} />
        <Route path="/admin/integrations/infosec-iq" element={<IntegrationsPage page="infosec-iq" />} />
        <Route path="/admin/integrations/api-tokens" element={<IntegrationsPage page="api-tokens" />} />
        <Route path="/admin/integrations/ipam-import" element={<IntegrationsPage page="ipam-import" />} />
        <Route path="/admin/integrations/google/service-account" element={<IntegrationsPage google="service-account" />} />
        <Route path="/admin/integrations/google/sync" element={<IntegrationsPage google="sync" />} />
        <Route path="/admin/integrations/google/account-type-rules" element={<IntegrationsPage google="account-type-rules" />} />
        <Route path="/admin/integrations/google/sign-in" element={<IntegrationsPage google="sign-in" />} />
        <Route path="/admin/integrations/google/secure-ldap" element={<IntegrationsPage google="secure-ldap" />} />
        <Route path="/admin/integrations/google/chrome-extension" element={<IntegrationsPage google="chrome-extension" />} />
        <Route path="/admin/integrations/google/youtube-key" element={<IntegrationsPage google="youtube-key" />} />
        <Route path="/admin/ha"                     element={<HaPage />} />
        <Route path="/admin/ha/join" element={<HaPage page="join" />} />
        <Route path="/admin/ha/shared-address" element={<HaPage page="shared-address" />} />
        <Route path="/admin/ha/automatic-promotion" element={<HaPage page="automatic-promotion" />} />
        <Route path="/admin/ha/replication" element={<HaPage page="replication" />} />
        <Route path="/admin/ha/site-address" element={<HaPage page="site-address" />} />
        <Route path="/admin/ha/certificate" element={<HaPage page="certificate" />} />
        <Route path="/admin/ha/firewall" element={<HaPage page="firewall" />} />
        <Route path="/admin/system-updates"         element={<SystemUpdatesPage />} />
        <Route path="/admin/ntp"                    element={<NtpPage />} />
        <Route path="/admin/ai"                     element={<AiPage />} />
        <Route path="/admin/network"                element={<NetworkPage />} />
        <Route path="/admin/network/device/:mac"    element={<NetworkDeviceDetail />} />
        <Route path="/admin/network-tools"           element={<NetworkToolsPage />} />
        <Route path="/admin/roster"                 element={<RosterPage />} />
        <Route path="/admin/radius"                 element={<RadiusPage page="overview" />} />
        <Route path="/admin/radius/sessions" element={<RadiusPage page="sessions" />} />
        <Route path="/admin/radius/sign-in-log" element={<RadiusPage page="sign-in-log" />} />
        <Route path="/admin/radius/user-devices" element={<RadiusPage page="user-devices" />} />
        <Route path="/admin/radius/devices" element={<RadiusPage page="devices" />} />
        <Route path="/admin/radius/policies" element={<RadiusPage page="policies" />} />
        <Route path="/admin/radius/nas-clients" element={<RadiusPage page="nas-clients" />} />
        <Route path="/admin/radius/unifi" element={<RadiusPage page="unifi" />} />
        <Route path="/admin/radius/certificates" element={<RadiusPage page="certificates" />} />
        <Route path="/admin/radius/high-availability" element={<RadiusPage page="high-availability" />} />
        <Route path="/admin/screenshots"            element={<ScreenshotsPage />} />
        <Route path="/admin/safety-alerts"          element={<SafetyAlertsPage />} />
        <Route path="/admin/chat"                   element={<ChatAuditPage />} />
        <Route path="/admin/ai-chats"               element={<AiChatsPage />} />
        <Route path="/admin/ai-chats/:id"           element={<AiChatDetailPage />} />
        <Route path="/admin/device-view-audit"      element={<DeviceViewAuditPage />} />
        <Route path="/admin/impersonation-audit"    element={<ImpersonationAuditPage />} />
        <Route path="/admin/backup"                 element={<BackupPage />} />
        <Route path="/admin/security-scan"          element={<SecurityScanPage />} />
        <Route path="/admin/classpulse"             element={<ClassPulseAdminPage />} />
        <Route path="/admin/student-cards"          element={<StudentCardsPage />} />
        <Route path="/admin/reports"                element={<ReportsPage />} />
        <Route path="/admin/lost-mode"               element={<LostModePage />} />
        <Route path="/admin/filter-bypass"           element={<FilterBypassPage />} />
        <Route path="/admin/settings"               element={<SettingsPage page="branding" />} />
        <Route path="/admin/settings/time-zone" element={<SettingsPage page="time-zone" />} />
        <Route path="/admin/settings/sign-in" element={<SettingsPage page="sign-in" />} />
        <Route path="/admin/settings/dns" element={<SettingsPage page="dns" />} />
        <Route path="/admin/settings/retention" element={<SettingsPage page="retention" />} />
        <Route path="/admin/settings/communications" element={<SettingsPage page="communications" />} />
        <Route path="/admin/settings/about" element={<SettingsPage page="about" />} />
        <Route path="/admin/system-health"           element={<SystemHealthPage />} />
        <Route path="/admin/vpn"                    element={<VpnPage />} />

        <Route path="/admin/custom-roles"         element={<CustomRolesPage />} />

        {/* Device Fleet */}
        <Route path="/fleet"              element={<FleetOverview />} />
        <Route path="/fleet/devices"      element={<FleetDevices />} />
        <Route path="/fleet/chromebooks"  element={<FleetChromebooks />} />
        <Route path="/fleet/apple"        element={<FleetApple />} />
        <Route path="/fleet/mac-app"      element={<FleetMacApp />} />
        <Route path="/fleet/pc-app"       element={<FleetPcApp />} />
        <Route path="/fleet/mac-app-use"  element={<MacAppUse />} />
        <Route path="/mac-app-use"        element={<MacAppUse />} />
        <Route path="/fleet/override-codes" element={<OverrideCodes />} />
        <Route path="/override-code"      element={<OverrideCodes own />} />
        <Route path="/fleet/cross-sync"   element={<FleetCrossSync />} />
        <Route path="/fleet/unprotected"  element={<FleetUnprotected />} />
        <Route path="/fleet/offline"      element={<FleetOffline />} />
        <Route path="/fleet/lifecycle"    element={<FleetLifecycle />} />

        {/* Infosec IQ */}
        <Route path="/admin/infoseciq"                    element={<InfosecIqDashboard />} />
        <Route path="/admin/infoseciq/learners"           element={<InfosecIqLearners />} />
        <Route path="/admin/infoseciq/campaigns"          element={<InfosecIqCampaigns />} />
        <Route path="/admin/infoseciq/campaigns/:id"      element={<InfosecIqCampaignDetail />} />
        <Route path="/admin/infoseciq/grade-cards"        element={<InfosecIqGradeCards />} />
      </Route>

      {/* Public student join page — outside RequireAuth, works on any Chromebook */}
      <Route path="/my-lesson" element={<MyLesson />} />
      <Route path="/pulse" element={<JoinWithCode />} />
      <Route path="/pulse/notes/:id" element={<LessonNotes />} />
      <Route path="/pulse/:code" element={<StudentJoin />} />

      <Route path="/admin/ipam/subnets/*" element={<Navigate to="/admin/dhcp" replace />} />
      <Route path="/admin/policy-simulator" element={<Navigate to="/admin/policy-map?tab=check" replace />} />
      <Route path="/admin/policy-inheritance" element={<Navigate to="/admin/policy-map?tab=inheritance" replace />} />
      <Route path="/admin/staff-analytics" element={<Navigate to="/admin/usage" replace />} />
      <Route path="/admin/dry-run" element={<Navigate to="/admin/passive-mode" replace />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
    </>
  );
}
