import { useEffect, useRef, useState } from 'react';
import { Link, Outlet, NavLink, useNavigate, useLocation, matchPath } from 'react-router';
import { Icon as MdiIcon } from '@mdi/react';
import {
  mdiClipboardListOutline,
  mdiViewDashboardOutline,
  mdiChartLine,
  mdiAccountMultipleOutline,
  mdiFileDocumentOutline,
  mdiFileTreeOutline,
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
  mdiHumanMaleBoard, mdiRobotOutline, mdiSchoolOutline,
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
  mdiPresentationPlay, mdiCardAccountDetailsOutline,
  mdiBookOpenOutline,
  mdiBriefcaseOutline,
  mdiChevronRight,
  mdiDockLeft,
  mdiFormatListBulleted,
  mdiMenu,
  mdiClose,
} from '@mdi/js';
import logo from '../assets/logo.png';
import { useAuth } from '../contexts/AuthContext';
import { useSocket } from '../contexts/SocketContext';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../lib/api';
import NewAddressBanner from './NewAddressBanner';
import PassiveModeBanner from './PassiveModeBanner';
import { UpdateStatusBar } from './UpdateProgress';
import NoAccess from './NoAccess';
import HelpPanel from './help/HelpPanel';
import ClassStrip from './classes/ClassStrip';
import { PAGE_ACCESS, canHere, mayOpen } from '../lib/access';
import useHelpArticle from '../lib/useHelpArticle';
import useSmallScreen from '../lib/useSmallScreen';
import { version } from '../../package.json';


function Icon({ path }) {
  return <MdiIcon path={path} size="1em" className="flex-shrink-0" />;
}

// Self-harm/violence-tier safety events (risk_score >= 85), shown in real time
// on whichever page is open. The server only sends them to people who may open
// Screenshots, where "Review now" goes. Possible self-harm (waiting) stays until
// someone starts on it: hiding it here doesn't hide it for anyone else.
function UrgentAlertBanner({ socket, navigate }) {
  const qc = useQueryClient();
  const { canHere: mayHere } = useAuth();
  const [alerts, setAlerts] = useState([]);
  const [hidden, setHidden] = useState([]);
  const { data } = useQuery({
    queryKey: ['urgent-waiting'], queryFn: () => api.get('/extension/urgent-waiting'), enabled: mayHere('screenshots.view'), refetchInterval: 60_000,
  });

  useEffect(() => {
    if (!socket) return;
    const onAlert = (payload) => {
      if (!payload.waiting) { setAlerts(a => [...a, payload]); return; }
      setHidden(ids => ids.filter(id => id !== payload.screenshotId));
      qc.invalidateQueries({ queryKey: ['urgent-waiting'] });
    };
    socket.on('safety:urgent_alert', onAlert);
    return () => socket.off('safety:urgent_alert', onAlert);
  }, [socket, qc]);

  const waiting = (data?.ids || []).filter(id => !hidden.includes(id));
  return <>
    {waiting.length > 0 && (
      <div role="alert" className="bg-red-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
        <span className="font-semibold text-sm">Possible Self-Harm</span>
        <span className="text-sm">{waiting.length === 1 ? 'Nobody has started on an urgent alert.' : `Nobody has started on ${waiting.length} urgent alerts.`}</span>
        <button className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
          onClick={() => navigate(waiting.length === 1 ? `/admin/screenshots?alert=${waiting[0]}` : '/admin/screenshots')}>Review Now</button>
        <button className="text-white/90 hover:text-white text-xs" title="Others still see it" onClick={() => setHidden(ids => [...ids, ...waiting])}>Hide Here</button>
      </div>
    )}
    {alerts.length > 0 && (
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">Urgent Safety Alert{alerts.length > 1 ? `s (${alerts.length})` : ''}</span>
      <span className="text-sm">
        A student opened a page flagged for {String(alerts[alerts.length - 1].category || 'concerning content').replaceAll('_', ' ')}.
      </span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate('/admin/screenshots'); }}
      >
        Review Now
      </button>
      <button
        className="text-white/80 hover:text-white text-xs"
        onClick={() => setAlerts([])}
      >
        Dismiss
      </button>
    </div>
    )}
  </>;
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
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">⚠ Urgent AI Chat{alerts.length > 1 ? `s (${alerts.length})` : ''}:</span>
      <span className="text-sm">{latest.category}, on {latest.service}. Review it now.</span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate(alerts.length > 1 ? '/admin/ai-chats' : `/admin/ai-chats/${latest.id}`); }}
      >
        Review Now
      </button>
      <button className="text-white/80 hover:text-white text-xs" onClick={() => setAlerts([])}>
        Dismiss
      </button>
    </div>
  );
}

// New unblock requests. The server only sends them to people who may answer.
// Blue, because nothing is wrong: someone is waiting for an answer.
function UnblockRequestBanner({ socket, navigate }) {
  const qc = useQueryClient();
  const [requests, setRequests] = useState([]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => {
      qc.invalidateQueries({ queryKey: ['unblock-requests'] });
      qc.invalidateQueries({ queryKey: ['unblock-pending-count'] });
    };
    const onNew  = (r) => { setRequests(list => [...list.filter(x => x.id !== r.id), r]); refresh(); };
    const onDone = ({ id }) => { setRequests(list => list.filter(x => x.id !== id)); refresh(); };
    socket.on('unblock:requested', onNew);
    socket.on('unblock:done', onDone);
    return () => { socket.off('unblock:requested', onNew); socket.off('unblock:done', onDone); };
  }, [socket, qc]);

  if (!requests.length) return null;
  const latest = requests.at(-1);

  return (
    <div role="status" className="bg-blue-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">{requests.length > 1 ? `${requests.length} new unblock requests` : 'New unblock request'}:</span>
      <span className="text-sm min-w-0 break-words">
        {latest.name}{latest.className && `, for ${latest.className},`} asks {latest.kind === 'pictures' ? 'to see the pictures on' : 'for'} {latest.domain}
        {requests.length > 1 && `, and ${requests.length - 1} more`}
      </span>
      <button
        className="ml-auto bg-white text-blue-800 text-xs font-semibold px-3 py-1 rounded hover:bg-blue-50"
        onClick={() => { setRequests([]); navigate('/admin/unblock-requests'); }}
      >
        Answer
      </button>
      <button className="text-white hover:underline text-xs" onClick={() => setRequests([])}>
        Dismiss
      </button>
    </div>
  );
}

// A teacher asked for a student to be put in the Penalty Box. Sent only to
// people who may answer.
function PenaltyRequestBanner({ socket, navigate }) {
  const qc = useQueryClient();
  const [requests, setRequests] = useState([]);

  useEffect(() => {
    if (!socket) return;
    const refresh = () => qc.invalidateQueries({ queryKey: ['penalty-requests'] });
    const onNew  = (r) => { setRequests(list => [...list.filter(x => x.id !== r.id), r]); refresh(); };
    const onDone = ({ id }) => { setRequests(list => list.filter(x => x.id !== id)); refresh(); };
    socket.on('penalty:requested', onNew);
    socket.on('penalty:done', onDone);
    return () => { socket.off('penalty:requested', onNew); socket.off('penalty:done', onDone); };
  }, [socket, qc]);

  if (!requests.length) return null;
  const latest = requests.at(-1);

  return (
    <div role="status" className="bg-blue-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">{requests.length > 1 ? `${requests.length} new Penalty Box requests` : 'New Penalty Box request'}:</span>
      <span className="text-sm min-w-0 break-words">{latest.teacher} asks for {latest.name}{requests.length > 1 && `, and ${requests.length - 1} more`}</span>
      <button
        className="ml-auto bg-white text-blue-800 text-xs font-semibold px-3 py-1 rounded hover:bg-blue-50"
        onClick={() => { setRequests([]); navigate('/penalty-box'); }}
      >
        Answer
      </button>
      <button className="text-white hover:underline text-xs" onClick={() => setRequests([])}>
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
    <div className="bg-purple-700 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <MdiIcon path={mdiIncognito} size="1.1em" className="flex-shrink-0" />
      <span className="font-semibold text-sm">
        Viewing as {user.full_name || user.email} (Teacher)
      </span>
      <span className="text-sm text-purple-200">
        You are {user.impersonatedBy.name || user.impersonatedBy.email}, using this account. Every change you make is logged.
      </span>
      <button
        className="ml-auto bg-white text-purple-700 text-xs font-semibold px-3 py-1 rounded hover:bg-purple-50 disabled:opacity-60"
        onClick={handleExit}
        disabled={ending}
      >
        {ending ? 'Exiting…' : 'Exit Impersonation'}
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
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">⚠ Possible Filter Bypass{alerts.length > 1 ? `s (${alerts.length})` : ''}:</span>
      <span className="text-sm">
        {latest.studentName}'s device ({latest.ipAddress}) has generated no web traffic through the filter for several minutes.
      </span>
      <button
        className="ml-auto bg-white text-red-700 text-xs font-semibold px-3 py-1 rounded hover:bg-red-50"
        onClick={() => { setAlerts([]); navigate('/admin/filter-bypass'); }}
      >
        Review Now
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
    <div className="bg-yellow-200 text-slate-900 px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">
        {alert.kind === 'down' ? '⚠ Internet Issue:' : '✓ Internet Back:'}
      </span>
      <span className="text-sm">
        {alert.kind === 'down'
          ? `${alert.what} appears to be down.${alert.error ? ` (${alert.error})` : ''}`
          : `${alert.what} is back up.`}
      </span>
      <button
        className="ml-auto bg-white text-slate-900 text-xs font-semibold px-3 py-1 rounded hover:bg-slate-50"
        onClick={() => { setAlert(null); navigate('/admin'); }}
      >
        View Dashboard
      </button>
      <button
        className="text-slate-700 hover:text-slate-900 text-xs"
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
// On small screens it sits in the top bar, where it covers nothing.
function ContextualHelpButton({ inBar = false }) {
  const location = useLocation();
  const { to, label } = useHelpArticle(location.pathname);

  // Full-screen live surfaces (ClassPulse teach view, active lesson) put
  // their primary action buttons in the bottom-right corner, exactly where
  // this floats — hide it there rather than covering "Next" mid-lesson.
  if (!inBar && (/^\/classpulse\/sessions\/[^/]+\/teach/.test(location.pathname) ||
      /^\/classes\/[^/]+\/lesson/.test(location.pathname))) {
    return null;
  }

  if (inBar) {
    return (
      <Link to={to} title={`Help: ${label}`} aria-label={`Help: ${label}`} className="ml-auto p-2 text-2xl text-slate-300 hover:text-white">
        <Icon path={mdiHelpCircleOutline} />
      </Link>
    );
  }

  return (
    <Link
      to={to}
      title={`Help: ${label}`}
      className="peer-has-[[data-help]]:hidden fixed bottom-5 right-5 z-40 h-11 pl-3 pr-4 rounded-full bg-slate-800 text-white shadow-lg flex items-center gap-2 hover:bg-slate-700 max-w-[260px]"
    >
      <MdiIcon path={mdiHelpCircleOutline} size="1.3em" className="flex-shrink-0" />
      <span className="text-sm font-medium truncate">{label}</span>
    </Link>
  );
}

// HA auto-promotion firing — superadmin-only room (backend/src/sockets/
// index.js), since "a node just auto-promoted its database" is meaningless
// noise to a teacher or building admin. Red, not amber, since unlike the
// internet-health banner above this is irreversible and may mean the
// cluster has just split-brained.
// A school or OU that someone's role was limited to is gone, so the role covers
// fewer people. It stays until someone changes their roles.
function LostPlacesBanner() {
  const { data = [] } = useQuery({ queryKey: ['lost-places'], queryFn: () => api.get('/users/places/lost'), refetchInterval: 10 * 60_000 });
  if (!data.length) return null;
  const [first] = data;
  return (
    <div role="status" className="bg-amber-100 text-amber-950 border-b border-amber-300 px-4 py-2 flex items-center gap-x-3 gap-y-1 flex-wrap text-sm">
      <span>
        <b>{first.name}</b>: {first.places.join(', ')} no longer exists, so the {first.role} role covers fewer people.
        {data.length > 1 && ` ${data.length - 1} more.`}
      </span>
      <Link to={`/admin/users/${first.id}?roles=1`} className="ml-auto font-semibold underline">Edit Roles</Link>
    </div>
  );
}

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
    <div className="bg-red-600 text-white px-4 py-2 flex items-center gap-3 flex-wrap tap-targets">
      <span className="font-semibold text-sm">
        {alert.ok ? '⚠ High Availability promoted a server:' : '⚠ High Availability could not promote a server:'}
      </span>
      <span className="text-sm">
        {alert.ok
          ? `Server ${alert.node_id} made itself the primary. Check that the other server isn't still a primary too, because their data would then differ.`
          : `Server ${alert.node_id} tried to become the primary and failed (${alert.error}). Nothing can be saved on it until someone fixes this.`}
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
      { to: '/mac-app-use',      icon: mdiChartBar,         label: 'App Use'     },
      { to: '/override-code',    icon: mdiKeyVariant,       label: 'My Override Code' },
      { to: '/phone-directory',  icon: mdiPhoneOutline,     label: 'Phone Directory' },
      { to: '/lockdown',         icon: mdiLock,             label: 'Lockdown Tests'  },
      { to: '/help',             icon: mdiHelpCircleOutline, label: 'Help Center'   },
    ],
  },
  {
    label: 'WingBeat',
    icon: mdiPresentationPlay,
    items: [
      { to: '/classpulse',         icon: mdiPresentationPlay, label: 'Hub', end: true },
      { to: '/classpulse/lessons', icon: mdiBookOpenOutline,  label: 'Lesson Library' },
      { to: '/classpulse/gradebook', icon: mdiClipboardListOutline, label: 'Gradebook' },
    ],
  },
];

// Long categories are split into subcategories: give each page in them a group.
const ADMIN_SECTIONS = [
  {
    label: 'Overview',
    icon: mdiViewDashboardOutline,
    items: [
      { to: '/admin',                 icon: mdiViewDashboardOutline,   label: 'Dashboard',      end: true },
      // The same page teachers have as My Classes, for who can see every class.
      { to: '/classes',               icon: mdiHumanMaleBoard,         label: 'Classes', access: 'classes.view' },
      { to: '/admin/usage',           icon: mdiChartLine,              label: 'ClassHawk Usage' },
      { to: '/admin/screen-time',     icon: mdiClockOutline,           label: 'Screen Time'     },
      { to: '/admin/users',           icon: mdiAccountMultipleOutline, label: 'Users' },
      { to: '/help',                  icon: mdiHelpCircleOutline,      label: 'Help Center'     },
    ],
  },
  {
    label: 'Policies & Safety',
    icon: mdiShieldOutline,
    items: [
      { to: '/admin/policies', group: 'Policies & Groups', icon: mdiFileDocumentOutline, label: 'Policies' },
      { to: '/admin/policy-map', group: 'Policies & Groups', icon: mdiFileTreeOutline, label: 'Policy Map' },
      { to: '/admin/filter-groups', group: 'Policies & Groups', icon: mdiAccountGroupOutline, label: 'Filter Groups' },
      { to: '/admin/school-filters', group: 'Policies & Groups', icon: mdiSchoolOutline, label: 'School Filters' },
      { to: '/admin/groups', group: 'Policies & Groups', icon: mdiAccountGroupOutline, label: 'Groups' },
      { to: '/admin/blocklists', group: 'Websites & Pictures', icon: mdiShieldOutline, label: 'Blocklists' },
      { to: '/admin/categories', group: 'Websites & Pictures', icon: mdiTagOutline, label: 'Categories' },
      { to: '/admin/import-websites', group: 'Websites & Pictures', icon: mdiFileImportOutline, label: 'Import Website List' },
      { to: '/admin/site-review', group: 'Websites & Pictures', icon: mdiShieldSearch, label: 'Site Review', badge: 'sites' },
      { to: '/admin/unblurred-pictures', group: 'Websites & Pictures', icon: mdiImageOutline, label: 'Unblurred Pictures' },
      { to: '/admin/passive-mode', group: 'Policies & Groups', icon: mdiEyeOutline, label: 'Passive Mode' },
      { to: '/admin/screenshots', group: 'Student Activity', icon: mdiCameraOutline, label: 'Screenshots' },
      { to: '/admin/browser-history', group: 'Student Activity', icon: mdiHistory, label: 'Browser History' },
      { to: '/admin/web-activity', group: 'Student Activity', icon: mdiChartBar, label: 'Web Activity' },
      { to: '/admin/chat', group: 'Audits', icon: mdiChatOutline, label: 'Chat Audit' },
      { to: '/admin/ai-chats', group: 'Student Activity', icon: mdiForumOutline, label: 'AI Chats', badge: 'aiChats' },
      { to: '/admin/device-view-audit', group: 'Audits', icon: mdiEyeOutline, label: 'Device View Audit' },
      { to: '/admin/impersonation-audit', group: 'Audits', icon: mdiIncognito, label: 'Impersonation Audit' },
      { to: '/admin/ai', group: 'Websites & Pictures', icon: mdiRobotOutline, label: 'AI Classifier' },
      { to: '/admin/safety-alerts', group: 'Alerts & Requests', icon: mdiBellAlertOutline, label: 'Safety Alerts' },
      { to: '/admin/filter-bypass', group: 'Alerts & Requests', icon: mdiWifiAlert, label: 'Filter Bypass Alerts' },
      { to: '/admin/unblock-requests', group: 'Alerts & Requests', icon: mdiEmailOutline, label: 'Unblock Requests', badge: 'unblock' },
      { to: '/admin/staff-filter', group: 'Websites & Pictures', icon: mdiBriefcaseOutline, label: 'Staff Filter', badge: 'staff' },
      // The same page teachers have, for who answers their requests.
      { to: '/penalty-box', group: 'Alerts & Requests', icon: mdiFlagOutline, label: 'Penalty Box', badge: 'penalty', access: 'penalty_box_requests.view' },
      { to: '/admin/infoseciq', group: 'Lessons & Training', icon: mdiShieldCheckOutline, label: 'Infosec IQ', children: [
        { to: '/admin/infoseciq',              label: 'Dashboard'    },
        { to: '/admin/infoseciq/grade-cards',  label: 'Grade Cards'  },
        { to: '/admin/infoseciq/learners',     label: 'Learners'     },
        { to: '/admin/infoseciq/campaigns',    label: 'Campaigns'    },
      ]},
      { to: '/admin/classpulse', group: 'Lessons & Training', icon: mdiPresentationPlay, label: 'WingBeat' },
      { to: '/admin/student-cards', group: 'Lessons & Training', icon: mdiCardAccountDetailsOutline, label: 'Student Cards' },
    ],
  },
  {
    label: 'DNS & Network',
    icon: mdiIpNetworkOutline,
    items: [
      { to: '/admin/dns/logs', group: 'Domain Names (DNS)', icon: mdiFormatListBulletedSquare, label: 'DNS Logs' },
      { to: '/admin/dns/stats', group: 'Domain Names (DNS)', icon: mdiChartBar, label: 'DNS Statistics' },
      { to: '/admin/dns/records', group: 'Domain Names (DNS)', icon: mdiDnsOutline, label: 'DNS Records' },
      { to: '/admin/radius', group: 'Equipment & Access', icon: mdiLockOutline, label: 'Network Access (RADIUS)' },
      { to: '/admin/ipam', group: 'Network Addresses', icon: mdiIpNetworkOutline, label: 'IP Address Management' },
      { to: '/admin/dhcp', group: 'Network Addresses', icon: mdiServerOutline, label: 'DHCP' },
      { to: '/admin/dhcpv6', group: 'Network Addresses', icon: mdiServerOutline, label: 'DHCPv6' },
      { to: '/admin/windows-import', group: 'Network Addresses', icon: mdiFileImportOutline, label: 'Windows Import' },
      { to: '/admin/network', group: 'Equipment & Access', icon: mdiSitemap, label: 'Network Infrastructure' },
      { to: '/admin/network-tools', group: 'Equipment & Access', icon: mdiNetworkOutline, label: 'Network Tools' },
      { to: '/admin/phones', group: 'Equipment & Access', icon: mdiPhoneOutline, label: 'Phone System' },
    ],
  },
  {
    label: 'Device Fleet',
    icon: mdiLaptop,
    items: [
      { to: '/fleet', group: 'Devices', icon: mdiViewDashboardOutline, label: 'Overview', end: true },
      { to: '/fleet/devices', group: 'Devices', icon: mdiLaptop, label: 'All Devices' },
      { to: '/fleet/unprotected', group: 'Devices', icon: mdiShieldAlertOutline, label: 'Unprotected Devices' },
      { to: '/fleet/chromebooks', group: 'Devices', icon: mdiMonitor, label: 'Chromebooks' },
      { to: '/fleet/apple', group: 'Devices', icon: mdiTablet, label: 'Apple Devices' },
      { to: '/fleet/mac-app', group: 'Computer Apps & Codes', icon: mdiLaptop, label: 'Mac App' },
      { to: '/fleet/pc-app', group: 'Computer Apps & Codes', icon: mdiMonitor, label: 'Windows & Linux App' },
      { to: '/fleet/mac-app-use', group: 'Computer Apps & Codes', icon: mdiChartBar, label: 'App Use' },
      { to: '/fleet/override-codes', group: 'Computer Apps & Codes', icon: mdiKeyVariant, label: 'Staff Override Codes' },
      { to: '/fleet/cross-sync', group: 'Upkeep', icon: mdiSync, label: 'Cross-System Sync' },
      { to: '/fleet/offline', group: 'Upkeep', icon: mdiWifiOff, label: 'Offline Devices' },
      { to: '/fleet/lifecycle', group: 'Upkeep', icon: mdiCalendarClock, label: 'Lifecycle & Warranty' },
    ],
  },
  {
    label: 'System',
    icon: mdiCogOutline,
    items: [
      { to: '/admin/roster', group: 'People & Schedules', icon: mdiAccountSyncOutline, label: 'Roster Sync' },
      { to: '/admin/bell-schedule', group: 'People & Schedules', icon: mdiClockOutline, label: 'Bell Schedule' },
      { to: '/admin/integrations', group: 'Setup', icon: mdiPuzzleOutline, label: 'Integrations' },
      { to: '/admin/ha', group: 'Servers', icon: mdiSwapHorizontal, label: 'High Availability' },
      { to: '/admin/vpn', group: 'Setup', icon: mdiVpn, label: 'VPN' },
      { to: '/admin/ntp', group: 'Servers', icon: mdiClockOutline, label: 'Time Server (NTP)' },
      { to: '/admin/system-health', group: 'Health & Security', icon: mdiPulse, label: 'System Health' },
      { to: '/admin/system-updates', group: 'Servers', icon: mdiUpdate, label: 'System Updates' },
      { to: '/admin/backup', group: 'Servers', icon: mdiBackupRestore, label: 'Backup & Restore' },
      { to: '/admin/security-scan', group: 'Health & Security', icon: mdiShieldAlertOutline, label: 'Security Scan' },
      { to: '/admin/reports', group: 'Health & Security', icon: mdiClipboardTextMultipleOutline, label: 'Reports' },
      { to: '/admin/lost-mode', group: 'Health & Security', icon: mdiLaptopOff, label: 'Lost Mode' },
      { to: '/admin/settings', group: 'Setup', icon: mdiCogOutline, label: 'Settings' },
      { to: '/admin/custom-roles', group: 'People & Schedules', icon: mdiAccountKeyOutline, label: 'Roles & Permissions' },
    ],
  },
];

// The pages a person can open, by menu view. Categories with nothing left in
// them drop out, and so does a view that would only hold the Help Center.
function visibleSections(user, sections) {
  const visible = sections
    .map(section => ({ ...section, items: section.items.filter(item => (item.access ? canHere(user, item.access) : mayOpen(user, item.to))) }))
    .filter(section => section.items.length > 0);
  return visible.some(section => section.items.some(item => item.to !== '/help')) ? visible : [];
}

// Menu items show in alphabetical order, so the order they're written in above
// only decides which page firstPage opens.
function sortByLabel(items) {
  return items
    .map(item => (item.children ? { ...item, children: sortByLabel(item.children) } : item))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
}

// A category's pages by subcategory, both in alphabetical order. One unnamed
// group when the category has no subcategories, or only one this person can see.
function groupItems(items) {
  const names = [...new Set(items.map(item => item.group))];
  if (names.length < 2) return [{ items }];
  return sortByLabel(names.map(name => ({ label: name, items: items.filter(item => item.group === name) })));
}

const SECTIONS_BY_VIEW = { admin: ADMIN_SECTIONS, teacher: TEACHER_SECTIONS };

// Where to go after signing in.
export function firstPage(user) {
  if (mayOpen(user, '/classes')) return '/classes';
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
  const allowed = pathname === '/' || mayOpen(user, page);
  // For ClassGuard Usage. Only the name of the page is kept, and nobody waits for it.
  useEffect(() => {
    if (page && allowed) api.post('/analytics/page', { page }).catch(() => {});
  }, [page, allowed]);
  if (!allowed) return <NoAccess />;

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

function NavGroup({ label, children }) {
  if (!label) return children;
  return (
    <div role="group" aria-label={label} className="break-inside-avoid pb-3">
      <p className="px-3 pb-1 text-[11px] font-semibold text-slate-300">{label}</p>
      {children}
    </div>
  );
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
  const groups = groupItems(section.items);
  const headings = groups.filter(group => group.label).length;
  const rows = section.items.reduce((sum, item) => sum + 1 + (item.children?.length || 0), headings);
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
        {groups.map(group => (
          <NavGroup key={group.label || ''} label={group.label}>
            {group.items.map(item => (
              <div key={item.to} className="break-inside-avoid pb-0.5">
                <NavItem {...item} expanded onNavigate={onClose} />
              </div>
            ))}
          </NavGroup>
        ))}
      </div>
    </nav>
  );
}

// ---------------------------------------------------------------------------
// Layout
// ---------------------------------------------------------------------------
export default function Layout() {
  const { user, logout, can, canHere } = useAuth();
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
    enabled:  canHere('unblock_requests.view'),
    refetchInterval: 60_000,
  });
  const { data: penaltyData } = useQuery({
    queryKey: ['penalty-requests', 'count'],
    queryFn:  () => api.get('/penalty-box/requests/pending-count'),
    enabled:  canHere('penalty_box_requests.view'),
    refetchInterval: 60_000,
  });
  const canReadAiChats = canHere('ai_chats.view') || canHere('ai_chats_staff.view');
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
  const { data: staffData } = useQuery({
    queryKey: ['staff-filter', 'waiting-count'],
    queryFn:  () => api.get('/staff-filter/requests/waiting-count'),
    enabled:  can('staff_unblock.view'),
    refetchInterval: 60_000,
  });
  const badgeCounts = { staff: staffData?.count || 0, unblock: pendingData?.count || 0, sites: siteData?.count || 0, aiChats: aiChatData?.count || 0, penalty: penaltyData?.count || 0 };

  const navSections = sectionsByView[currentNavView].map(section => ({
    ...section,
    items: sortByLabel(section.items).map(item => ({ ...item, badgeCount: badgeCounts[item.badge] || 0 })),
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

  // On a small screen the menu is a drawer over the page, and a category's
  // pages open below it, because there is no room for a panel beside it.
  const isSmall = useSmallScreen();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef(null);
  const closeButtonRef = useRef(null);
  const isDrawer = isSmall && drawerOpen;
  const closeDrawer = () => { setDrawerOpen(false); setOpenCategory(null); };
  useEffect(() => {
    if (!isDrawer) return;
    const menuButton = menuButtonRef.current;
    closeButtonRef.current?.focus();
    const onKeyDown = (e) => { if (e.key === 'Escape') setDrawerOpen(false); };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      menuButton?.focus();
    };
  }, [isDrawer]);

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
    <div className="flex flex-col lg:flex-row h-dvh bg-slate-100">

      {isSmall && (
        <header className="h-14 px-2 flex items-center gap-2 flex-shrink-0" style={{ backgroundColor: '#0f172a' }} inert={isDrawer}>
          <button
            ref={menuButtonRef}
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-expanded={isDrawer}
            aria-label="Open menu"
            className="relative p-2 text-2xl text-slate-300 hover:text-white"
          >
            <Icon path={mdiMenu} />
            {navSections.some(section => section.items.some(item => item.badgeCount > 0)) && (
              <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-amber-500" />
            )}
          </button>
          <img src={logo} alt="ClassHawk" className="h-7 w-auto select-none" style={{ filter: 'brightness(0) invert(1)' }} draggable={false} />
          <ContextualHelpButton inBar />
        </header>
      )}
      {isDrawer && <div className="fixed inset-0 z-50 bg-black/50" onClick={closeDrawer} />}

      {/* ---------------------------------------------------------------- */}
      {/* Sidebar                                                           */}
      {/* ---------------------------------------------------------------- */}
      {(!isSmall || isDrawer) && (
      <div
        ref={menuRef}
        className={isDrawer ? 'fixed inset-y-0 left-0 z-50 flex' : 'relative flex flex-shrink-0'}
        {...(isDrawer && { role: 'dialog', 'aria-modal': true, 'aria-label': 'Menu' })}
      >
      <aside
        className="w-72 max-w-[85vw] lg:w-56 flex-shrink-0 flex flex-col overflow-hidden"
        style={{ backgroundColor: '#0f172a' }}
      >
        {/* Logo area */}
        <div className="px-4 py-4 flex-shrink-0" style={{ borderBottom: '1px solid #1e293b' }}>
          {/*
            brightness(0) converts every pixel to black (preserving alpha),
            then invert(1) flips it to white — giving a clean white logo on
            any dark background with zero PNG editing required.
          */}
          <div className="flex items-center justify-between">
            <img
              src={logo}
              alt="ClassHawk"
              className="h-8 w-auto object-contain select-none"
              style={{ filter: 'brightness(0) invert(1)' }}
              draggable={false}
            />
            {isDrawer && (
              <button ref={closeButtonRef} type="button" onClick={closeDrawer} aria-label="Close menu" className="-mr-2 p-2 text-2xl text-slate-300 hover:text-white">
                <Icon path={mdiClose} />
              </button>
            )}
          </div>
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
              className="dark-select w-full bg-slate-800 text-white text-[12px] font-medium rounded-md py-1.5 px-2 border border-slate-700 focus:outline-none focus:ring-1 focus:ring-primary-500"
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
            <div key={section.label}>
              <CategoryButton
                section={section}
                isOpen={section.label === openSection?.label}
                onToggle={() => setOpenCategory(open => (open === section.label ? null : section.label))}
              />
              {isDrawer && section.label === openSection?.label && (
                <div className="pt-2 pb-1 pl-3">
                  {groupItems(section.items).map(group => (
                    <NavGroup key={group.label || ''} label={group.label}>
                      {group.items.map(item => <NavItem key={item.to} {...item} onNavigate={closeDrawer} />)}
                    </NavGroup>
                  ))}
                </div>
              )}
            </div>
          )) : navSections.map(section => (
            <section key={section.label}>
              <p className="px-3 mb-2 text-[11px] font-bold uppercase tracking-widest text-white">
                {section.label}
              </p>
              <div className="space-y-0.5">
                {groupItems(section.items).map(group => (
                  <NavGroup key={group.label || ''} label={group.label}>
                    {group.items.map(item => <NavItem key={item.to} {...item} onNavigate={closeDrawer} />)}
                  </NavGroup>
                ))}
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
            v{version}
          </p>
        </div>
      </aside>
      {openSection && !isSmall && (
        <FlyoutPanel key={openSection.label} section={openSection} onClose={() => setOpenCategory(null)} />
      )}
      </div>
      )}

      {/* Main content */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden" inert={isDrawer}>
        <PassiveModeBanner />
        <NewAddressBanner />
        <ImpersonationBanner user={user} navigate={navigate} />
        {can('ha_monitoring.view') && <UpdateStatusBar />}
        <UrgentAlertBanner socket={socket} navigate={navigate} />
        {canReadAiChats && <AiChatBanner socket={socket} navigate={navigate} />}
        <UnblockRequestBanner socket={socket} navigate={navigate} />
        <PenaltyRequestBanner socket={socket} navigate={navigate} />
        <FilterBypassBanner socket={socket} navigate={navigate} />
        <InternetHealthBanner socket={socket} navigate={navigate} />
        {isSuperAdmin && <LostPlacesBanner />}
        {isSuperAdmin && <HaAutoPromoteBanner socket={socket} navigate={navigate} />}
        {(can('my_classes.view') || can('classes.view')) && <ClassStrip />}
        <main className="peer relative flex-1 overflow-auto bg-slate-100 pb-20">
          <PageAccess user={user} />
        </main>
        <DeniedNotice />
        {!isSmall && <ContextualHelpButton />}
      </div>
      <HelpPanel />
    </div>
  );
}
