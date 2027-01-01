import { useEffect, useRef, useState } from 'react';
import { Outlet, NavLink, useNavigate, useLocation, matchPath } from 'react-router';
import { Icon as MdiIcon } from '@mdi/react';
import {
  mdiViewDashboardOutline,
  mdiChartLine,
  mdiAccountMultipleOutline,
  mdiFileDocumentOutline,
  mdiAccountGroupOutline,
  mdiFormatListBulletedSquare,
  mdiChartBar,
  mdiShieldOutline,
  mdiTagOutline,
  mdiFileImportOutline,
  mdiShieldSearch,
  mdiImageOutline,
  mdiCameraOutline,
  mdiLockOutline,
  mdiLock,
  mdiRobotOutline,
  mdiForumOutline,
  mdiIpNetworkOutline,
  mdiDnsOutline,
  mdiServerOutline,
  mdiSitemap,
  mdiSwapHorizontal,
  mdiClockOutline,
  mdiPuzzleOutline,
  mdiAccountSyncOutline,
  mdiCogOutline,
  mdiHomeOutline,
  mdiFlagOutline,
  mdiFilterOutline,
  mdiLogoutVariant,
  mdiEmailOutline,
  mdiPhoneOutline,
  mdiChatOutline,
  mdiHistory,
  mdiPulse,
  mdiEyeOutline,
  mdiVpn,
  mdiAccountKeyOutline,
  mdiBellAlertOutline,
  mdiIncognito,
  mdiBackupRestore,
  mdiShieldAlertOutline,
  mdiClipboardTextMultipleOutline,
  mdiLaptopOff,
  mdiWifiAlert,
  mdiHelpCircleOutline,
  mdiNetworkOutline,
  mdiLaptop,
  mdiKeyVariant,
  mdiSync,
  mdiUpdate,
  mdiTablet,
  mdiWifiOff,
  mdiCalendarClock,
  mdiMonitor,
  mdiShieldCheckOutline,
  mdiFlaskOutline,
  mdiPresentationPlay,
  mdiBookOpenOutline,
  mdiChevronRight,
  mdiDockLeft,
  mdiFormatListBulleted,
} from '@mdi/js';
import logo from '../assets/logo.png';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import { UpdateStatusBar } from './UpdateProgress';
import NoAccess from './NoAccess';
import { PAGE_ACCESS, hasAccess } from '../lib/access';

const VERSION = '0.47.0';

function Icon({ path }) {
  return <MdiIcon path={path} size="1em" className="flex-shrink-0" />;
}

// Self-harm/violence-tier safety events (risk_score >= 85) page every
// logged-in staff member in real time via the 'role:staff' socket room
// (backend/src/sockets/index.js), not just whoever has the right class
// room open — too urgent to rely on someone happening to check the queue.
function UrgentAlertBanner({ socket, navigate }) {
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => setAlerts(a => [...a, payload]);
    socket.on('safety:urgent_alert', onAlert);
    return () => socket.off('safety:urgent_alert', onAlert);
  }, [socket]);

  if (!alerts.length) return null;

  return (
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <span className="font-semibold text-sm">⚠ Urgent safety alert{alerts.length > 1 ? `s (${alerts.length})` : ''}:</span>
      <span className="text-sm">
        {alerts[alerts.length - 1].category} content flagged (risk {alerts[alerts.length - 1].riskScore}) — review immediately.
      </span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate('/admin/screenshots'); }}
      >
        Review now
      </button>
      <button
        className="text-white/80 hover:text-white text-xs"
        onClick={() => setAlerts([])}
      >
        Dismiss
      </button>
    </div>
  );
}

// Shown whenever the current session is an impersonation token (see
// routes/impersonation.js) -- the one place in the UI that makes "you are
// not actually this teacher" unmissable, since the session otherwise looks
// and behaves exactly like a real teacher login by design (same userId,
// same role, same data). Purple rather than the red/amber alert banners
// above since this isn't an alert, just a persistent status the admin
// needs to keep seeing for as long as the session lasts.
// An urgent AI chat. The server only sends it to people who may read it, and
// leaves out the name and the text.
function AiChatBanner({ socket, navigate }) {
  const qc = useQueryClient();
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => {
      setAlerts(a => [...a, payload]);
      qc.invalidateQueries({ queryKey: ['ai-chats'] });
      qc.invalidateQueries({ queryKey: ['ai-chats-waiting'] });
    };
    socket.on('ai-chats:urgent', onAlert);
    return () => socket.off('ai-chats:urgent', onAlert);
  }, [socket, qc]);

  if (!alerts.length) return null;
  const latest = alerts.at(-1);

  return (
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <span className="font-semibold text-sm">⚠ Urgent AI chat{alerts.length > 1 ? `s (${alerts.length})` : ''}:</span>
      <span className="text-sm">{latest.category}, on {latest.service}. Review it now.</span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate(alerts.length > 1 ? '/admin/ai-chats' : `/admin/ai-chats/${latest.id}`); }}
      >
        Review now
      </button>
      <button className="text-white/80 hover:text-white text-xs" onClick={() => setAlerts([])}>
        Dismiss
      </button>
    </div>
  );
}

function ImpersonationBanner({ user, navigate }) {
  const { endImpersonation } = useAuth();
  const [ending, setEnding] = useState(false);
  if (!user?.impersonatedBy) return null;

  const handleExit = async () => {
    setEnding(true);
    await endImpersonation();
    navigate('/admin');
  };

  return (
    <div className="bg-purple-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <MdiIcon path={mdiIncognito} size="1.1em" className="flex-shrink-0" />
      <span className="font-semibold text-sm">
        Viewing as {user.full_name || user.email} (Teacher)
      </span>
      <span className="text-sm text-purple-200">
        — you are {user.impersonatedBy.name || user.impersonatedBy.email}, impersonating this account. Every change you make is logged.
      </span>
      <button
        className="ml-auto bg-white text-purple-700 text-xs font-semibold px-3 py-1 rounded hover:bg-purple-50 disabled:opacity-60"
        onClick={handleExit}
        disabled={ending}
      >
        {ending ? 'Exiting…' : 'Exit impersonation'}
      </button>
    </div>
  );
}

// Confirmed filter bypass (services/filterBypassDetection.js) -- a
// student-safety event like the urgent banner above, not infra, since the
// whole point is the content filter has stopped applying to this device.
function FilterBypassBanner({ socket, navigate }) {
  const [alerts, setAlerts] = useState([]);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => setAlerts(a => [...a, payload]);
    socket.on('safety:filter_bypass', onAlert);
    return () => socket.off('safety:filter_bypass', onAlert);
  }, [socket]);

  if (!alerts.length) return null;
  const latest = alerts[alerts.length - 1];

  return (
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <span className="font-semibold text-sm">⚠ Possible filter bypass{alerts.length > 1 ? `s (${alerts.length})` : ''}:</span>
      <span className="text-sm">
        {latest.studentName}'s device ({latest.ipAddress}) has generated no web traffic through the filter for several minutes.
      </span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate('/admin/filter-bypass'); }}
      >
        Review now
      </button>
      <button
        className="text-white/80 hover:text-white text-xs"
        onClick={() => setAlerts([])}
      >
        Dismiss
      </button>
    </div>
  );
}

// Upstream internet/DNS outage or recovery — same staff-wide socket room as
// the safety banner above, but amber rather than red since this is an
// infra concern, not a student-safety emergency, and it's just as relevant
// to "is the down alert itself going to reach anyone" if email can't.
function InternetHealthBanner({ socket, navigate }) {
  const [alert, setAlert] = useState(null);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => setAlert(payload);
    socket.on('system:internet_alert', onAlert);
    return () => socket.off('system:internet_alert', onAlert);
  }, [socket]);

  if (!alert) return null;

  return (
    <div className="bg-amber-500 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <span className="font-semibold text-sm">
        {alert.kind === 'down' ? '⚠ Internet issue:' : '✓ Internet recovered:'}
      </span>
      <span className="text-sm">
        {alert.kind === 'down'
          ? `${alert.what} appears to be down.${alert.error ? ` (${alert.error})` : ''}`
          : `${alert.what} is back up.`}
      </span>
      <button
        className="ml-auto bg-white text-amber-700 text-xs font-semibold px-3 py-1 rounded hover:bg-amber-50"
        onClick={() => { setAlert(null); navigate('/admin'); }}
      >
        View dashboard
      </button>
      <button
        className="text-white/80 hover:text-white text-xs"
        onClick={() => setAlert(null)}
      >
        Dismiss
      </button>
    </div>
  );
}

// Floating, page-aware help button -- resolves the current route to its
// linked Knowledge Base article(s) (see routes/knowledgeBase.js's
// /for-page lookup) so every page has a help link without needing one
// wired into each individual page component. Falls back to the general
// Help Center list if nothing's linked yet for this page, or if there's
// more than one match.
function ContextualHelpButton({ navigate }) {
  const location = useLocation();
  const { data: matches = [] } = useQuery({
    queryKey: ['kb-for-page', location.pathname],
    queryFn: () => api.get(`/kb/for-page?path=${encodeURIComponent(location.pathname)}`),
    staleTime: 60_000,
  });

  // Full-screen live surfaces (ClassPulse teach view, active lesson) put
  // their primary action buttons in the bottom-right corner, exactly where
  // this floats — hide it there rather than covering "Next" mid-lesson.
  if (/^\/classpulse\/sessions\/[^/]+\/teach/.test(location.pathname) ||
      /^\/classes\/[^/]+\/lesson/.test(location.pathname)) {
    return null;
  }

  // The API already orders matches most-specific-first (exact path match,
  // then longest matching prefix) -- so the first result is always the
  // right one to jump to directly, even when a broader article (e.g.
  // Dashboard's bare '/admin') also technically matches as a prefix.
  const go = () => {
    if (matches.length) navigate(`/help/${matches[0].slug}`);
    else navigate('/help');
  };

  // A bare icon is too easy to miss/mistake for a generic widget (chat,
  // support bubble, etc.) — show the actual article title as a label
  // whenever this page has a linked guide, so the link to it is
  // unmistakable, not just discoverable if you already know to look.
  const label = matches.length ? matches[0].title : 'Help Center';

  return (
    <button
      onClick={go}
      title={matches.length ? `Help: ${matches[0].title}` : 'Help Center'}
      className="fixed bottom-5 right-5 z-40 h-11 pl-3 pr-4 rounded-full bg-slate-800 text-white shadow-lg flex items-center gap-2 hover:bg-slate-700 max-w-[260px]"
    >
      <MdiIcon path={mdiHelpCircleOutline} size="1.3em" className="flex-shrink-0" />
      <span className="text-sm font-medium truncate">{label}</span>
    </button>
  );
}

// HA auto-promotion firing — superadmin-only room (backend/src/sockets/
// index.js), since "a node just auto-promoted its database" is meaningless
// noise to a teacher or building admin. Red, not amber, since unlike the
// internet-health banner above this is irreversible and may mean the
// cluster has just split-brained.
function HaAutoPromoteBanner({ socket, navigate }) {
  const [alert, setAlert] = useState(null);

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => setAlert(payload);
    socket.on('system:ha_auto_promote', onAlert);
    return () => socket.off('system:ha_auto_promote', onAlert);
  }, [socket]);

  if (!alert) return null;

  return (
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <span className="font-semibold text-sm">
        {alert.ok ? '⚠ High Availability promoted a server:' : '⚠ High Availability could not promote a server:'}
      </span>
      <span className="text-sm">
        {alert.ok
          ? `Node ${alert.node_id} auto-promoted itself to primary. Check for split-brain before trusting both copies agree.`
          : `Node ${alert.node_id} tried to auto-promote and failed (${alert.error}). Still read-only — needs manual attention.`}
      </span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlert(null); navigate('/admin/ha'); }}
      >
        View High Availability
      </button>
      <button
        className="text-white/80 hover:text-white text-xs"
        onClick={() => setAlert(null)}
      >
        Dismiss
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Nav definitions
// ---------------------------------------------------------------------------

// Sidebar nav-view switcher options — a dropdown instead of a fixed
// admin/teacher toggle specifically so adding a future view (e.g. a
// counselor- or IT-focused nav) is just one more entry here, not a UI
// rewrite. Adding an entry alone doesn't render anything new on its own —
// it still needs its own sections in SECTIONS_BY_VIEW
// below — but the switcher control itself scales to any number of views.
const NAV_VIEWS = [
  { value: 'admin',   label: 'Admin' },
  { value: 'teacher', label: 'Teacher' },
];

// Every section needs an icon: the flyout menu shows it beside the category.
const TEACHER_SECTIONS = [
  {
    label: 'Classroom',
    icon: mdiHomeOutline,
    items: [
      { to: '/classes',          icon: mdiHomeOutline,      label: 'My Classes'      },
      { to: '/filters',          icon: mdiFilterOutline,    label: 'My Filters'      },
      { to: '/penalty-box',      icon: mdiFlagOutline,      label: 'Penalty Box'     },
      { to: '/mac-app-use',      icon: mdiChartBar,         label: 'Mac App Use'     },
      { to: '/override-code',    icon: mdiKeyVariant,       label: 'My Mac Override Code' },
      { to: '/phone-directory',  icon: mdiPhoneOutline,     label: 'Phone Directory' },
      { to: '/lockdown',         icon: mdiLock,             label: 'Lockdown Tests'  },
      { to: '/help',             icon: mdiHelpCircleOutline, label: 'Help Center'   },
    ],
  },
  {
    label: 'ClassPulse',
    icon: mdiPresentationPlay,
    items: [
      { to: '/classpulse',         icon: mdiPresentationPlay, label: 'Hub', end: true },
      { to: '/classpulse/lessons', icon: mdiBookOpenOutline,  label: 'Lesson Library' },
    ],
  },
];

const ADMIN_SECTIONS = [
  {
    label: 'Overview',
    icon: mdiViewDashboardOutline,
    items: [
      { to: '/admin',                 icon: mdiViewDashboardOutline,   label: 'Dashboard',      end: true },
      { to: '/admin/staff-analytics', icon: mdiChartLine,              label: 'Staff Analytics' },
      { to: '/admin/screen-time',     icon: mdiClockOutline,           label: 'Screen Time'     },
      { to: '/admin/users',           icon: mdiAccountMultipleOutline, label: 'Users' },
      { to: '/help',                  icon: mdiHelpCircleOutline,      label: 'Help Center'     },
    ],
  },
  {
    label: 'Policies & Safety',
    icon: mdiShieldOutline,
    items: [
      { to: '/admin/policies',          icon: mdiFileDocumentOutline,  label: 'Policies' },
      { to: '/admin/filter-groups',     icon: mdiAccountGroupOutline,  label: 'Filter Groups' },
      { to: '/admin/policy-simulator',  icon: mdiFilterOutline,        label: 'Filter Simulator' },
      { to: '/admin/groups',            icon: mdiAccountGroupOutline,  label: 'Groups' },
      { to: '/admin/blocklists',        icon: mdiShieldOutline,        label: 'Blocklists' },
      { to: '/admin/categories',  icon: mdiTagOutline,          label: 'Categories' },
      { to: '/admin/import-websites', icon: mdiFileImportOutline, label: 'Import Website List' },
      { to: '/admin/site-review', icon: mdiShieldSearch, label: 'Site Review', badge: 'sites' },
      { to: '/admin/unblurred-pictures', icon: mdiImageOutline, label: 'Unblurred Pictures' },
      { to: '/admin/passive-mode', icon: mdiEyeOutline, label: 'Passive Mode' },
      { to: '/admin/screenshots',       icon: mdiCameraOutline,  label: 'Screenshots' },
      { to: '/admin/browser-history',   icon: mdiHistory,        label: 'Browser History' },
      { to: '/admin/chat',              icon: mdiChatOutline,    label: 'Chat Audit' },
      { to: '/admin/ai-chats',          icon: mdiForumOutline,   label: 'AI Chats', badge: 'aiChats' },
      { to: '/admin/device-view-audit', icon: mdiEyeOutline,     label: 'Device View Audit' },
      { to: '/admin/impersonation-audit', icon: mdiIncognito,   label: 'Impersonation Audit' },
      { to: '/admin/ai',                icon: mdiRobotOutline,   label: 'AI Classifier' },
      { to: '/admin/safety-alerts',     icon: mdiBellAlertOutline, label: 'Safety Alerts' },
      { to: '/admin/filter-bypass',     icon: mdiWifiAlert,     label: 'Filter Bypass Alerts' },
      { to: '/admin/unblock-requests',  icon: mdiEmailOutline,   label: 'Unblock Requests', badge: 'unblock' },
      { to: '/admin/infoseciq',         icon: mdiShieldCheckOutline, label: 'Infosec IQ', children: [
        { to: '/admin/infoseciq',              label: 'Dashboard'    },
        { to: '/admin/infoseciq/grade-cards',  label: 'Grade Cards'  },
        { to: '/admin/infoseciq/learners',     label: 'Learners'     },
        { to: '/admin/infoseciq/campaigns',    label: 'Campaigns'    },
      ]},
      { to: '/admin/classpulse', icon: mdiPresentationPlay, label: 'ClassPulse' },
    ],
  },
  {
    label: 'DNS & Network',
    icon: mdiIpNetworkOutline,
    items: [
      { to: '/admin/dns/logs',     icon: mdiFormatListBulletedSquare, label: 'DNS Logs' },
      { to: '/admin/dns/stats',    icon: mdiChartBar,                 label: 'DNS Statistics' },
      { to: '/admin/dns/records',  icon: mdiDnsOutline,               label: 'DNS Records' },
      { to: '/admin/radius',    icon: mdiLockOutline,              label: 'RADIUS / NAC' },
      { to: '/admin/ipam',      icon: mdiIpNetworkOutline,         label: 'IPAM' },
      { to: '/admin/dhcp',      icon: mdiServerOutline,            label: 'DHCP' },
      { to: '/admin/dhcpv6',    icon: mdiServerOutline,            label: 'DHCPv6' },
      { to: '/admin/network',   icon: mdiSitemap,                  label: 'Network Infrastructure' },
      { to: '/admin/network-tools', icon: mdiNetworkOutline,       label: 'Network Tools' },
      { to: '/admin/phones',    icon: mdiPhoneOutline,             label: 'Phone System' },
    ],
  },
  {
    label: 'Device Fleet',
    icon: mdiLaptop,
    items: [
      { to: '/fleet',             icon: mdiViewDashboardOutline, label: 'Overview', end: true },
      { to: '/fleet/devices',     icon: mdiLaptop,               label: 'All Devices' },
      { to: '/fleet/chromebooks', icon: mdiMonitor,              label: 'Chromebooks' },
      { to: '/fleet/apple',       icon: mdiTablet,               label: 'Apple Devices' },
      { to: '/fleet/mac-app',     icon: mdiLaptop,               label: 'Mac App' },
      { to: '/fleet/mac-app-use', icon: mdiChartBar,             label: 'Mac App Use' },
      { to: '/fleet/override-codes', icon: mdiKeyVariant,        label: 'Mac Override Codes' },
      { to: '/fleet/cross-sync',  icon: mdiSync,                 label: 'Cross-System Sync' },
      { to: '/fleet/offline',     icon: mdiWifiOff,              label: 'Offline Devices' },
      { to: '/fleet/lifecycle',   icon: mdiCalendarClock,        label: 'Lifecycle & Warranty' },
    ],
  },
  {
    label: 'System',
    icon: mdiCogOutline,
    items: [
      { to: '/admin/roster',       icon: mdiAccountSyncOutline, label: 'Roster Sync' },
      { to: '/admin/bell-schedule', icon: mdiClockOutline,      label: 'Bell Schedule' },
      { to: '/admin/integrations', icon: mdiPuzzleOutline,      label: 'Integrations' },
      { to: '/admin/ha',           icon: mdiSwapHorizontal,     label: 'High Availability' },
      { to: '/admin/vpn',          icon: mdiVpn,                label: 'VPN' },
      { to: '/admin/ntp',          icon: mdiClockOutline,       label: 'NTP' },
      { to: '/admin/system-health', icon: mdiPulse,             label: 'System Health' },
      { to: '/admin/system-updates', icon: mdiUpdate,           label: 'System Updates' },
      { to: '/admin/backup',        icon: mdiBackupRestore,     label: 'Backup & Restore' },
      { to: '/admin/security-scan', icon: mdiShieldAlertOutline, label: 'Security Scan' },
      { to: '/admin/reports', icon: mdiClipboardTextMultipleOutline, label: 'Reports' },
      { to: '/admin/lost-mode', icon: mdiLaptopOff, label: 'Lost Mode' },
      { to: '/admin/settings',     icon: mdiCogOutline,         label: 'Settings' },
      { to: '/admin/custom-roles', icon: mdiAccountKeyOutline,  label: 'Roles & Permissions' },
      { to: '/admin/dry-run',      icon: mdiFlaskOutline,        label: 'Dry Run Mode' },
    ],
  },
];

// The pages a person can open, by menu view. Categories with nothing left in
// them drop out, and so does a view that would only hold the Help Center.
function visibleSections(user, sections) {
  const visible = sections
    .map(section => ({ ...section, items: section.items.filter(item => hasAccess(user, PAGE_ACCESS[item.to])) }))
    .filter(section => section.items.length > 0);
  return visible.some(section => section.items.some(item => item.to !== '/help')) ? visible : [];
}

const SECTIONS_BY_VIEW = { admin: ADMIN_SECTIONS, teacher: TEACHER_SECTIONS };

// Where to go after signing in.
export function firstPage(user) {
  if (hasAccess(user, PAGE_ACCESS['/classes'])) return '/classes';
  return visibleSections(user, ADMIN_SECTIONS)[0]?.items[0].to
    || visibleSections(user, TEACHER_SECTIONS)[0]?.items[0].to
    || '/help';
}

// Shows a page only to people whose roles allow it, and says when they can look
// but not change anything. A page missing from PAGE_ACCESS stays closed.
function PageAccess({ user }) {
  const { pathname } = useLocation();
  // Exact paths win over patterns, so /classpulse/lessons/new isn't read as
  // a lesson called "new".
  const page = PAGE_ACCESS[pathname] ? pathname : Object.keys(PAGE_ACCESS).find(p => matchPath(p, pathname));
  if (pathname !== '/' && !hasAccess(user, PAGE_ACCESS[page])) return <NoAccess />;

  const area = [PAGE_ACCESS[page]].flat()[0]?.split('.')[0];
  return (
    <>
      {user.readOnlyAreas?.includes(area) && (
        <p className="px-6 py-2 text-sm text-slate-600 bg-slate-200/70 border-b border-slate-200">
          <span className="font-semibold">View only.</span> Your roles let you see this page but not make changes.
        </p>
      )}
      <Outlet />
    </>
  );
}

// Says why nothing happened when the API refuses a change (see main.jsx).
function DeniedNotice() {
  const [message, setMessage] = useState(null);
  useEffect(() => {
    let timer;
    const onDenied = (e) => {
      setMessage(e.detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(null), 8000);
    };
    window.addEventListener('cg:denied', onDenied);
    return () => { window.removeEventListener('cg:denied', onDenied); clearTimeout(timer); };
  }, []);

  return (
    <div role="status" className="fixed bottom-20 right-5 z-50 max-w-sm">
      {message && (
        <div className="flex items-start gap-3 rounded-lg bg-slate-900 text-white text-sm px-4 py-3 shadow-lg">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} className="text-slate-300 hover:text-white text-xs mt-0.5">
            Dismiss
          </button>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// NavItem
// ---------------------------------------------------------------------------
function NavBadge({ count }) {
  if (!(count > 0)) return null;
  return (
    <span className="ml-auto bg-amber-500 text-white text-[10px] font-bold rounded-full min-w-[18px] h-[18px] flex items-center justify-center px-1 leading-none">
      {count > 99 ? '99+' : count}
    </span>
  );
}

function NavItem({ to, icon, label, end = false, badgeCount, children, expanded = false, onNavigate }) {
  const location = useLocation();
  const isParentActive = children && location.pathname.startsWith(to);

  if (children) {
    return (
      <div>
        <NavLink
          to={to}
          end
          onClick={onNavigate}
          className={({ isActive }) =>
            `flex items-center gap-2.5 px-3 py-[7px] rounded-md text-[13px] font-medium transition-all duration-100 ${
              isActive || isParentActive
                ? 'bg-primary-600 text-white shadow-sm'
                : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
            }`
          }
        >
          <Icon path={icon} />
          <span className="flex-1">{label}</span>
        </NavLink>
        {(expanded || isParentActive) && (
          <div className="ml-4 mt-0.5 flex flex-col gap-0.5 border-l border-slate-700 pl-2">
            {children.map(child => (
              <NavLink
                key={child.to}
                to={child.to}
                end={child.to === to}
                onClick={onNavigate}
                className={({ isActive }) =>
                  `px-2 py-[5px] rounded text-[12px] font-medium transition-all duration-100 ${
                    isActive
                      ? 'text-white bg-slate-700'
                      : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                  }`
                }
              >
                {child.label}
              </NavLink>
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        `flex items-center gap-2.5 px-3 py-[7px] rounded-md text-[13px] font-medium transition-all duration-100 ${
          isActive
            ? 'bg-primary-600 text-white shadow-sm'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
        }`
      }
    >
      <Icon path={icon} />
      <span className="flex-1">{label}</span>
      <NavBadge count={badgeCount} />
    </NavLink>
  );
}

// ---------------------------------------------------------------------------
// Flyout menu — the sidebar lists only the categories, and clicking one opens
// a panel beside it with that category's pages.
// ---------------------------------------------------------------------------

// Same matching rules as NavLink, so the highlighted category always holds
// the page that the panel highlights.
function isItemActive({ to, end }, pathname) {
  return pathname === to || (!end && pathname.startsWith(`${to}/`));
}

function CategoryButton({ section, isOpen, onToggle }) {
  const { pathname } = useLocation();
  const isCurrent = section.items.some(item => isItemActive(item, pathname));
  const badgeCount = section.items.reduce((sum, item) => sum + (item.badgeCount || 0), 0);

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={isOpen}
      className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-md text-[13px] font-medium text-left transition-all duration-100 ${
        isCurrent
          ? 'bg-primary-600 text-white shadow-sm'
          : isOpen
            ? 'bg-slate-700 text-white'
            : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
      }`}
    >
      <Icon path={section.icon} />
      <span className="flex-1">{section.label}</span>
      <NavBadge count={badgeCount} />
      <Icon path={mdiChevronRight} />
    </button>
  );
}

function FlyoutPanel({ section, onClose }) {
  const panelRef = useRef(null);
  // Long categories use two columns so they fit without scrolling.
  const rows = section.items.reduce((sum, item) => sum + 1 + (item.children?.length || 0), 0);
  const twoColumns = rows > 10;

  // Moves keyboard users straight into the panel, which otherwise comes after
  // everything else in the sidebar.
  useEffect(() => { panelRef.current?.focus(); }, []);

  return (
    <nav
      ref={panelRef}
      tabIndex={-1}
      aria-label={section.label}
      className={`absolute inset-y-0 left-56 z-50 max-w-[calc(100vw-14rem)] overflow-y-auto px-3 py-4 shadow-2xl border-l border-slate-700 focus:outline-none ${
        twoColumns ? 'w-[27rem]' : 'w-60'
      }`}
      style={{ backgroundColor: '#0f172a' }}
    >
      <p className="px-3 mb-3 text-sm font-semibold text-white">{section.label}</p>
      <div className={twoColumns ? 'columns-2 gap-2' : ''}>
        {section.items.map(item => (
          <div key={item.to} className="break-inside-avoid pb-0.5">
            <NavItem {...item} expanded onNavigate={onClose} />
          </div>
        ))}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// DryRunBanner — visible to all admins while dry run or passive mode is on.
// Polls the API every 30s so the countdown and expiry reflect live state.
// ---------------------------------------------------------------------------
function DryRunBanner({ isSuperAdmin, navigate, can }) {
  const { data, refetch } = useQuery({
    queryKey: ['dry-run-state'],
    queryFn:  () => api.get('/dry-run'),
    refetchInterval: 30_000,
  });

  const [disabling, setDisabling] = useState(false);

  if (!data?.active) return null;

  // Passive mode can stay on for months, so it gets a calmer bar, without a
  // button that would start blocking.
  if (data.passive) {
    return (
      <div className="bg-sky-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
        <MdiIcon path={mdiEyeOutline} size="1.1em" />
        <span className="font-semibold text-sm">Passive Mode is on: ClassGuard isn’t blocking websites{data.test_classes > 0 && `, except for ${data.test_classes} test class${data.test_classes === 1 ? '' : 'es'}`}</span>
        {can('passive_results.view') && (
          <button className="ml-auto text-white text-xs underline" onClick={() => navigate('/admin/passive-mode')}>Results</button>
        )}
      </div>
    );
  }

  const expiresAt  = data.expiresAt ? new Date(data.expiresAt) : null;
  const timeLeft   = expiresAt ? expiresAt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;

  const handleDisable = async () => {
    setDisabling(true);
    try {
      await api.delete('/dry-run');
      refetch();
    } catch {
      // ignore — refetch will clear if Redis TTL fires
    } finally {
      setDisabling(false);
    }
  };

  return (
    <div className="bg-orange-500 text-white px-4 py-2 flex items-center gap-3 flex-wrap">
      <MdiIcon path={mdiFlaskOutline} size="1.1em" />
      <span className="font-semibold text-sm">Dry Run Mode is on: sites aren’t being blocked</span>
      {timeLeft && (
        <span className="text-sm text-white/80">Expires at {timeLeft}</span>
      )}
      <div className="ml-auto flex items-center gap-2">
        <button
          className="text-white/80 hover:text-white text-xs underline"
          onClick={() => navigate('/admin/dry-run')}
        >
          Details
        </button>
        {isSuperAdmin && (
          <button
            className="bg-white text-orange-700 text-xs font-semibold px-3 py-1 rounded hover:bg-orange-50 disabled:opacity-60"
            onClick={handleDisable}
            disabled={disabling}
          >
            {disabling ? 'Disabling…' : 'Disable Now'}
          </button>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
export default function Layout() {
  const { user, logout, can } = useAuth();
  const { connected, socket } = useSocket();
  const navigate               = useNavigate();
  const isSuperAdmin = user?.role === 'superadmin';

  // Someone with both admin and classroom pages switches between two menus.
  // Everyone else gets the one they have. Per-browser, not per-user — the
  // realistic case is one admin on their own machine. Teachers start on the
  // Teacher menu even when an extra role gives them admin pages.
  // A saved view that no longer exists (e.g. the old 'fleet') falls back to Admin.
  const isTeacher  = user?.role === 'teacher';
  const navViewKey = isTeacher ? 'cg_nav_view_teacher' : 'cg_nav_view';
  const [navView, setNavView] = useState(() => {
    const saved = localStorage.getItem(navViewKey);
    if (NAV_VIEWS.some(v => v.value === saved)) return saved;
    return isTeacher ? 'teacher' : NAV_VIEWS[0].value;
  });
  useEffect(() => {
    localStorage.setItem(navViewKey, navView);
  }, [navView, navViewKey]);

  const sectionsByView = Object.fromEntries(
    NAV_VIEWS.map(v => [v.value, visibleSections(user, SECTIONS_BY_VIEW[v.value])])
  );
  const availableViews = NAV_VIEWS.filter(v => sectionsByView[v.value].length > 0);
  const navViewOptions = availableViews.length > 1 ? availableViews : [];
  const currentNavView = availableViews.some(v => v.value === navView)
    ? navView
    : availableViews[0]?.value || 'teacher';

  const { data: pendingData } = useQuery({
    queryKey: ['unblock-pending-count'],
    queryFn:  () => api.get('/unblock-requests/pending-count'),
    enabled:  can('unblock_requests.view'),
    refetchInterval: 60_000,
  });
  const canReadAiChats = can('ai_chats.view') || can('ai_chats_staff.view');
  const { data: aiChatData } = useQuery({
    queryKey: ['ai-chats-waiting'],
    queryFn:  () => api.get('/ai-chats/waiting-count'),
    enabled:  canReadAiChats,
    refetchInterval: 60_000,
  });
  const { data: siteData } = useQuery({
    queryKey: ['site-review-count'],
    queryFn:  () => api.get('/site-reviews/pending-count'),
    enabled:  can('site_reviews.view'),
    refetchInterval: 60_000,
  });
  const badgeCounts = { unblock: pendingData?.count || 0, sites: siteData?.count || 0, aiChats: aiChatData?.count || 0 };

  const navSections = sectionsByView[currentNavView].map(section => ({
    ...section,
    items: section.items.map(item => ({ ...item, badgeCount: badgeCounts[item.badge] || 0 })),
  }));

  // Menu style: 'flyout' (categories, pages in a panel) or 'list' (everything
  // in the sidebar). Per-browser like navView. Until someone chooses, admins
  // get the flyout; teachers keep the list, since theirs is short enough to
  // never scroll and a flyout would only add a click.
  const [savedNavStyle, setSavedNavStyle] = useState(() => localStorage.getItem('cg_nav_style'));
  const isFlyout = (savedNavStyle || (isTeacher ? 'list' : 'flyout')) === 'flyout';
  const [openCategory, setOpenCategory] = useState(null);
  const openSection = isFlyout ? navSections.find(section => section.label === openCategory) : null;
  const menuRef = useRef(null);

  const navStyleLabel = isFlyout ? 'Switch to full list' : 'Switch to flyout menu';
  const toggleNavStyle = () => {
    const next = isFlyout ? 'list' : 'flyout';
    localStorage.setItem('cg_nav_style', next);
    setSavedNavStyle(next);
    setOpenCategory(null);
  };

  useEffect(() => {
    if (!openCategory) return;
    const onPointerDown = (e) => {
      if (!menuRef.current?.contains(e.target)) setOpenCategory(null);
    };
    const onKeyDown = (e) => {
      if (e.key !== 'Escape') return;
      menuRef.current?.querySelector('[aria-expanded="true"]')?.focus();
      setOpenCategory(null);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [openCategory]);

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <div className="flex h-screen bg-slate-100">

      {/* ---------------------------------------------------------------- */}
      {/* Sidebar                                                           */}
      {/* ---------------------------------------------------------------- */}
      <div ref={menuRef} className="relative flex flex-shrink-0">
      <aside
        className="w-56 flex-shrink-0 flex flex-col overflow-hidden"
        style={{ backgroundColor: '#0f172a' }}
      >
        {/* Logo area */}
        <div className="px-4 py-4 flex-shrink-0" style={{ borderBottom: '1px solid #1e293b' }}>
          {/*
            brightness(0) converts every pixel to black (preserving alpha),
            then invert(1) flips it to white — giving a clean white logo on
            any dark background with zero PNG editing required.
          */}
          <img
            src={logo}
            alt="ClassGuard"
            className="h-8 w-auto object-contain select-none"
            style={{ filter: 'brightness(0) invert(1)' }}
            draggable={false}
          />
          <div className="mt-2.5 flex items-center gap-1.5">
            <span
              className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${
                connected ? 'bg-emerald-400' : 'bg-amber-400'
              }`}
            />
            <span className="text-[11px]" style={{ color: '#475569' }}>
              {connected ? 'Live' : 'Reconnecting…'}
            </span>
            <button
              type="button"
              onClick={toggleNavStyle}
              title={navStyleLabel}
              aria-label={navStyleLabel}
              className="ml-auto -my-1 p-1 rounded text-base text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            >
              <Icon path={isFlyout ? mdiFormatListBulleted : mdiDockLeft} />
            </button>
          </div>
        </div>

        {/* Nav-view switcher — admins only (admin / teacher views) */}
        {navViewOptions.length > 0 && (
          <div className="px-3 pt-3 flex-shrink-0">
            <select
              value={currentNavView}
              onChange={e => { setNavView(e.target.value); setOpenCategory(null); }}
              className="w-full bg-slate-800 text-white text-[12px] font-medium rounded-md py-1.5 px-2 border border-slate-700 focus:outline-none focus:ring-1 focus:ring-primary-500"
            >
              {navViewOptions.map(v => (
                <option key={v.value} value={v.value} className="bg-slate-800 text-white">
                  {v.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Nav */}
        <nav aria-label="Main" className={`flex-1 overflow-y-auto px-2 py-3 ${isFlyout ? 'space-y-1' : 'space-y-5'}`}>
          {isFlyout ? navSections.map(section => (
            <CategoryButton
              key={section.label}
              section={section}
              isOpen={section.label === openSection?.label}
              onToggle={() => setOpenCategory(open => (open === section.label ? null : section.label))}
            />
          )) : navSections.map(section => (
            <section key={section.label}>
              <p className="px-3 mb-1.5 text-[10px] font-semibold uppercase tracking-widest" style={{ color: '#475569' }}>
                {section.label}
              </p>
              <div className="space-y-0.5">
                {section.items.map(item => <NavItem key={item.to} {...item} />)}
              </div>
            </section>
          ))}
        </nav>

        {/* Footer */}
        <div className="px-4 py-3 flex-shrink-0" style={{ borderTop: '1px solid #1e293b' }}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-[13px] font-semibold text-slate-300 truncate leading-none">
                {user?.given_name || user?.full_name?.split(' ')[0] || user?.email}
              </p>
              <p className="text-[11px] mt-0.5 truncate" style={{ color: '#475569' }} title={user?.roles?.join(', ')}>
                {user?.roles?.join(', ')}
              </p>
            </div>
            <button
              onClick={handleLogout}
              title="Sign out"
              className="text-slate-500 hover:text-slate-300 transition-colors flex-shrink-0"
            >
              <MdiIcon path={mdiLogoutVariant} size="1.15em" />
            </button>
          </div>
          <p className="mt-2 text-[10px] tabular-nums" style={{ color: '#334155' }}>
            v{VERSION}
          </p>
        </div>
      </aside>
      {openSection && (
        <FlyoutPanel key={openSection.label} section={openSection} onClose={() => setOpenCategory(null)} />
      )}
      </div>

      {/* Main content */}
      <div className="flex-1 flex flex-col overflow-hidden">
        <ImpersonationBanner user={user} navigate={navigate} />
        {can('ha_monitoring.view') && <UpdateStatusBar />}
        <UrgentAlertBanner socket={socket} navigate={navigate} />
        {canReadAiChats && <AiChatBanner socket={socket} navigate={navigate} />}
        <FilterBypassBanner socket={socket} navigate={navigate} />
        <InternetHealthBanner socket={socket} navigate={navigate} />
        {isSuperAdmin && <HaAutoPromoteBanner socket={socket} navigate={navigate} />}
        {can('dry_run.view') && <DryRunBanner isSuperAdmin={isSuperAdmin} navigate={navigate} can={can} />}
        <main className="flex-1 overflow-auto bg-slate-100 pb-20">
          <PageAccess user={user} />
        </main>
        <DeniedNotice />
        <ContextualHelpButton navigate={navigate} />
      </div>
    </div>
  );
}
