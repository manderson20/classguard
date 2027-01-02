// The full list of what a role can grant. Pure data with no database access,
// so the migration script, the API and the tests can all load it.
//
// Each area has one permission per action, stored as "<key>.<action>"
// (e.g. "dhcp.view", "dhcp.edit"):
//   view    open the page and read its data
//   edit    create, change, run or sync things
//   delete  remove things for good
//
// ADDING A FEATURE: add its area here, gate its routes with
// requirePermission(), and list its page in frontend/src/lib/access.js.
// test/permissions.test.js fails until all three agree. No migration is
// needed: services/roleSync.js gives new permissions to the built-in roles on
// the next update (see its header). Custom roles never gain anything by
// themselves.
//
// Options:
//   teacher: true    also granted to the built-in Teacher role
//   sensitive: true  shown with a warning, and never granted to the built-in
//                    Admin role automatically when it's added in an update
//   places: [...]    actions that also work through a role limited to some schools
//                    or OUs (services/places.js). Without it, a limited role
//                    doesn't give the permission at all.
//   hint             one line shown under the label
//
// Deliberately not here, because they'd let someone raise their own access or
// take over a server: assigning roles, creating accounts and setting
// passwords, HA promote/VRRP/update scheduling, VPN CA and keys, TLS
// issuance, RADIUS HA/LDAP setup, NTP server config, backup restore, and
// turning passive mode on. Those stay superadmin-only at the route.
const VIEW = ['view'];
const VIEW_EDIT = ['view', 'edit'];
const ALL = ['view', 'edit', 'delete'];

const PERMISSION_CATALOG = [
  // Classroom: limited to the person's own classes and students, unless they
  // also hold "All Classes" below.
  { key: 'my_classes',     label: 'My Classes',       section: 'Classroom', actions: VIEW_EDIT, teacher: true, hint: 'Own classes only, including the site each student has open. Edit starts and ends lessons.' },
  { key: 'co_teachers',    label: 'Co-Teachers',      section: 'Classroom', actions: ['edit'],  teacher: true, hint: 'Let other staff teach their own classes with them. They then see and help the same students.' },
  { key: 'classroom_import', label: 'Import from Google Classroom', section: 'Classroom', actions: ['edit'], teacher: true, hint: 'Bring in the Google Classroom courses they teach themselves, with their students.' },
  { key: 'class_screens',  label: 'Student Screens',  section: 'Classroom', actions: VIEW_EDIT, teacher: true, hint: 'Live view and screenshots of their own students. Edit updates a screenshot\'s review status.' },
  { key: 'class_activity', label: 'Student Activity', section: 'Classroom', actions: VIEW,      teacher: true, hint: 'Browsing, DNS, screen time and Mac app history of their own students.' },
  { key: 'class_control',  label: 'Device Controls',  section: 'Classroom', actions: ['edit'],  teacher: true, hint: 'Lock screens and computers, block apps on computers, open and close tabs, and share their screen with the class. Their own override code unlocks any student\'s device.' },
  { key: 'class_unblock',  label: 'Ask for an Unblock', section: 'Classroom', actions: ['edit'],  teacher: true, hint: 'Ask, from a class of their own, for a blocked site to be opened for the class or one of its students. An administrator decides.' },
  { key: 'class_chat',     label: 'Class Chat',       section: 'Classroom', actions: ['edit'],  teacher: true, hint: 'Start conversations with students.' },
  { key: 'class_reports',  label: 'Parent Reports',   section: 'Classroom', actions: VIEW, places: VIEW,      teacher: true, hint: 'Reports for their own students.' },
  { key: 'my_filters',     label: 'My Filters',       section: 'Classroom', actions: ALL,       teacher: true, hint: 'Make filters for their classes, share them, and use the ones shared with them. Delete removes their own.' },
  { key: 'penalty_box',    label: 'Penalty Box',      section: 'Classroom', actions: VIEW, places: VIEW,      teacher: true, hint: 'See which of their own students are in it.' },
  { key: 'penalty_box_ask', label: 'Request Penalty Box', section: 'Classroom', actions: ['edit'], teacher: true, hint: 'Ask for one of their own students to be put in, or for a site to open for a student who is in it. An administrator decides.' },
  { key: 'penalty_box_release', label: 'Release from Penalty Box', section: 'Classroom', actions: ['edit'], places: ['edit'], hint: 'Release their own students, whoever put them in.' },
  { key: 'penalty_box_place', label: 'Put in Penalty Box', section: 'Classroom', actions: ['edit'], places: ['edit'], hint: 'Put their own students in without asking.' },
  { key: 'lockdown_tests', label: 'Lockdown Tests',   section: 'Classroom', actions: VIEW_EDIT, teacher: true },
  { key: 'lessons',        label: 'WingBeat Lessons', section: 'Classroom', actions: ALL,     teacher: true, hint: 'Build lessons and teach them live.' },
  { key: 'gradebook',      label: 'Gradebook',        section: 'Classroom', actions: VIEW_EDIT, teacher: true, hint: 'Scores of WingBeat lessons in their own classes, with export. Edit grades answers and changes scores.' },
  { key: 'ready_slides',   label: 'Share Ready-Made Slides', section: 'Classroom', actions: ['edit'], teacher: true, hint: 'Save a slide of theirs for all staff, and take their own back.' },
  { key: 'ready_slides_all', label: 'Remove Shared Ready-Made Slides', section: 'Classroom', actions: ['delete'], hint: 'Also the ones that somebody else shared.' },
  { key: 'class_cards',    label: 'Student Cards of Their Classes', section: 'Classroom', actions: ['edit'], teacher: true, hint: 'Print and replace the cards that their own students sign in with on iPads. A card only opens WingBeat lessons.' },
  { key: 'phone_directory', label: 'Phone Directory', section: 'Classroom', actions: VIEW,      teacher: true },

  { key: 'dashboard',         label: 'Dashboard',            section: 'Overview', actions: VIEW, places: VIEW },
  // The key is from when this was Staff Analytics, so roles keep what they had.
  { key: 'staff_analytics',   label: 'ClassHawk Usage',     section: 'Overview', actions: VIEW_EDIT, places: ['view'], hint: 'How often staff use each part of ClassHawk, by name and building. Edit counts student device activity again.' },
  { key: 'change_log',        label: 'Changes',              section: 'Overview', actions: VIEW, sensitive: true, hint: 'Who changed what in ClassHawk, for the whole district. A tab of ClassHawk Usage.' },
  { key: 'screen_time',       label: 'Screen Time',          section: 'Overview', actions: VIEW, places: VIEW, hint: 'Every student.' },
  { key: 'users',             label: 'Users',                section: 'Overview', actions: VIEW_EDIT, places: VIEW, hint: 'Edit sets which schools someone belongs to. Roles and passwords stay with super admins.' },
  { key: 'turn_on_accounts',  label: 'Turn Accounts Back On', section: 'Overview', actions: ['edit'], places: ['edit'], sensitive: true, hint: 'Lets someone whose account is off sign in again. Never an account that can do more than their own. Also needs Users (View).' },
  { key: 'account_types',     label: 'Account Types',        section: 'Overview', actions: ALL, hint: 'Add, rename and remove your school\'s own account types, on the Users page. Giving someone a type stays with super admins.' },
  { key: 'impersonate_users', label: 'Impersonate Teachers', section: 'Overview', actions: VIEW_EDIT, sensitive: true, hint: 'View shows the audit log. Edit signs in as a teacher.' },
  { key: 'classes',           label: 'All Classes',          section: 'Overview', actions: ALL, places: VIEW, hint: 'See every class. Edit creates classes and changes their members.' },
  { key: 'any_class',         label: 'Classroom Tools for Any Class', section: 'Overview', actions: ['edit'], places: ['edit'], sensitive: true, hint: 'Lets their Classroom permissions act on every student, not only their own.' },

  { key: 'policies',          label: 'Policies',             section: 'Policies & Safety', actions: ALL, hint: 'View also opens the Policy Map, which names students who have a policy of their own. Edit also changes categories and blocklists in a policy.' },
  { key: 'policy_inheritance', label: 'Policy Inheritance',  section: 'Policies & Safety', actions: VIEW_EDIT, sensitive: true, hint: 'View shows what would change for students, with the sites they visited but no names. Edit turns it on or off for the whole district.' },
  { key: 'filter_groups',     label: 'Filter Groups',        section: 'Policies & Safety', actions: ALL },
  { key: 'groups',            label: 'Groups',               section: 'Policies & Safety', actions: ALL },
  { key: 'blocklists',        label: 'Blocklists',           section: 'Policies & Safety', actions: ALL },
  { key: 'categories',        label: 'Categories',           section: 'Policies & Safety', actions: ALL, hint: 'Edit also adds your own categories, here and in the website list import.' },
  { key: 'category_import',   label: 'Import Website Lists', section: 'Policies & Safety', actions: ALL, hint: 'Edit looks sites up and saves their categories on this server. Choosing what is blocked also needs Policies (Edit). Delete undoes an import.' },
  { key: 'site_reviews',      label: 'Site Review',          section: 'Policies & Safety', actions: VIEW_EDIT, hint: 'Sites ClassHawk blocked or flagged by itself, or where it blurred pictures. Edit blocks or allows them and changes how strict both checks are. Seeing the student and picture also needs Screenshots.' },
  { key: 'picture_exceptions', label: 'Unblurred Pictures',  section: 'Policies & Safety', actions: ALL, hint: 'Classes, groups and students who see pictures ClassHawk would blur, such as a medical class. Approving a request for blurred pictures needs Edit here and in Unblock Requests.' },
  { key: 'screenshots',       label: 'Screenshots',          section: 'Policies & Safety', actions: VIEW_EDIT, places: VIEW_EDIT, sensitive: true, hint: 'Every student. With Self-Harm Detection on, also what they typed or searched for, and the history of each alert.' },
  { key: 'live_view',         label: 'Live View of Any Student', section: 'Policies & Safety', actions: VIEW, places: VIEW, sensitive: true, hint: 'Every use is recorded in the Device View Audit.' },
  { key: 'browser_history',   label: 'Browser History',      section: 'Policies & Safety', actions: VIEW, places: VIEW, sensitive: true, hint: 'Every student.' },
  { key: 'web_activity',      label: 'Web Activity',         section: 'Policies & Safety', actions: VIEW, places: VIEW, hint: 'The sites, searches and videos that most students used, by school. No names, and nothing that fewer than five students used.' },
  { key: 'history_export',    label: 'Export Student History', section: 'Policies & Safety', actions: VIEW, places: VIEW, sensitive: true, hint: 'Save one student\'s browsing history as a file, from their page. Every export is recorded in the Device View Audit. Also needs Users (View).' },
  { key: 'chat_audit',        label: 'Chat Audit',           section: 'Policies & Safety', actions: ['view', 'delete'], places: ['view', 'delete'], sensitive: true, hint: 'Read every conversation. Delete hides any message.' },
  { key: 'device_view_audit', label: 'Device View Audit',    section: 'Policies & Safety', actions: VIEW },
  { key: 'lock_history',      label: 'Lock and Override History', section: 'Policies & Safety', actions: VIEW, places: VIEW, sensitive: true, hint: 'Every time a student\'s screen was locked, by whom and how it ended, and every override code that was typed. On a student\'s page and on Staff Override Codes.' },
  { key: 'ai_classifier',     label: 'AI Classifier',        section: 'Policies & Safety', actions: ALL },
  { key: 'ai_chats',          label: 'AI Chats: Students',   section: 'Policies & Safety', actions: ALL, places: ALL, sensitive: true, hint: 'Read what students type into AI websites. Edit reviews flagged chats. Every chat opened is recorded in the Device View Audit.' },
  { key: 'ai_chats_staff',    label: 'AI Chats: Staff',      section: 'Policies & Safety', actions: ALL, places: ALL, sensitive: true, hint: 'The same for staff chats. Nobody can open their own.' },
  { key: 'ai_chat_settings',  label: 'AI Chat Recording',    section: 'Policies & Safety', actions: VIEW_EDIT, sensitive: true, hint: 'Turn recording on or off, choose who gets alerts, and set how long chats are kept. Doesn\'t show any chats.' },
  { key: 'school_filters',    label: 'School Filters',       section: 'Policies & Safety', actions: VIEW_EDIT, hint: 'Filters every teacher can use in class. Edit also answers teachers\' suggestions.' },
  { key: 'unblock_requests',  label: 'Unblock Requests',     section: 'Policies & Safety', actions: VIEW_EDIT, places: VIEW_EDIT, hint: 'Edit opens blocked sites for a class, group or student, makes override codes, shows a notice when a request comes in, and chooses who is emailed. Opening one for a policy or the whole district also needs Policies (Edit).' },
  { key: 'staff_filter',      label: 'Staff Filter',         section: 'Policies & Safety', actions: VIEW_EDIT, hint: 'What staff can\'t open in Chrome away from school. Edit turns it on or off and changes categories and sites.' },
  { key: 'staff_unblock',     label: 'Staff Filter: Requests', section: 'Policies & Safety', actions: VIEW_EDIT, sensitive: true, hint: 'See which staff member asked for which blocked site. Edit opens it for them for a while, in any category.' },
  { key: 'penalty_box_requests', label: 'Penalty Box Requests', section: 'Policies & Safety', actions: VIEW_EDIT, places: VIEW_EDIT, hint: 'Teachers\' requests, for every student. Edit approves or declines them, shows a notice when one comes in, and chooses who is emailed.' },
  { key: 'safety_alerts',     label: 'Safety Alerts',        section: 'Policies & Safety', actions: ALL, places: VIEW_EDIT, hint: 'Keywords, who gets alert emails (by school and for the district), and filter bypass alerts.' },
  { key: 'concern_detection', label: 'Self-Harm Detection',  section: 'Policies & Safety', actions: VIEW_EDIT, sensitive: true, hint: 'Edit accepts the notice for the district, turns detection on or off, turns rules off, and sets the message students see. Doesn\'t show any alerts: that takes Screenshots.' },
  { key: 'infoseciq',         label: 'Infosec IQ',           section: 'Policies & Safety', actions: VIEW_EDIT },
  { key: 'classpulse',        label: 'WingBeat Settings',  section: 'Policies & Safety', actions: VIEW_EDIT },
  { key: 'student_cards',     label: 'Student Cards',        section: 'Policies & Safety', actions: VIEW_EDIT, hint: 'Every student. View shows who signed in on iPads, when and where. Edit prints and replaces cards, and sets the day they stop working.' },

  { key: 'dns_logs',          label: 'DNS Logs & Statistics',     section: 'DNS & Network', actions: VIEW },
  { key: 'dns_records',       label: 'DNS Records',          section: 'DNS & Network', actions: ALL },
  { key: 'radius',            label: 'Network Access (RADIUS)', section: 'DNS & Network', actions: ALL },
  { key: 'radius_secrets',    label: 'Change NAS Secrets in Bulk', section: 'DNS & Network', actions: ['edit'], sensitive: true, hint: 'Replaces the RADIUS secret of many access points and switches, on the UniFi controller too. Also needs Network Access (RADIUS) View.' },
  { key: 'ipam',              label: 'IP Address Management', section: 'DNS & Network', actions: ALL },
  { key: 'dhcp',              label: 'DHCP & DHCPv6',        section: 'DNS & Network', actions: ALL },
  { key: 'network',           label: 'Network Infrastructure',        section: 'DNS & Network', actions: ALL },
  { key: 'network_tools',     label: 'Network Tools',        section: 'DNS & Network', actions: VIEW },
  { key: 'phones',            label: 'Phone System',         section: 'DNS & Network', actions: ALL },

  { key: 'device_fleet',      label: 'Device Fleet',         section: 'Device Fleet', actions: ALL, hint: 'Edit disables and re-enables devices. Delete deprovisions Chromebooks, which can\'t be undone here.' },
  { key: 'device_protection', label: 'Unprotected Devices',  section: 'Device Fleet', actions: VIEW, hint: 'Student Chromebooks and Macs that ClassHawk isn\'t working on, who has them and why.' },
  { key: 'mac_app',           label: 'Mac App',              section: 'Device Fleet', actions: ALL, sensitive: true },
  { key: 'lockdown_apps',     label: 'Apps During Lockdown Tests', section: 'Device Fleet', actions: ['edit'], sensitive: true, hint: 'Choose the apps that may stay open on students\' computers during a lockdown test, such as a calculator. Also needs Lockdown Tests.' },
  { key: 'mac_app_use',       label: 'App Use on Computers', section: 'Device Fleet', actions: VIEW, places: VIEW, sensitive: true, hint: 'Which apps every student uses on their Mac, Windows or Linux computer, when and for how long.' },
  { key: 'mac_app_update',    label: 'Update Macs Now',      section: 'Device Fleet', actions: ['edit'], sensitive: true, hint: 'Installs the Mac app right away instead of within the hour, also during school. Also needs Mac App View.' },
  { key: 'pc_app',            label: 'Windows & Linux App',  section: 'Device Fleet', actions: ALL, sensitive: true, hint: 'Edit changes its settings and who it never locks, and downloads the installers, which carry the school\'s key. Delete removes a computer from the list.' },
  { key: 'pc_app_update',     label: 'Update Windows & Linux PCs Now', section: 'Device Fleet', actions: ['edit'], sensitive: true, hint: 'Installs the Windows and Linux app right away instead of within the hour, also during school. Also needs Windows & Linux App View.' },
  { key: 'mac_setup_pause',     label: 'Pause Mac Setup',      section: 'Device Fleet', actions: ['edit'], sensitive: true, hint: 'For tech staff. Their own override code also pauses the setup screen on a Mac, not only a teacher\'s lock.' },
  { key: 'staff_codes',       label: 'Staff Override Codes',   section: 'Device Fleet', actions: VIEW_EDIT, sensitive: true, hint: 'View shows who has an override code. Edit replaces a code or turns it off. Nobody sees another person\'s code.' },
  { key: 'lost_mode',         label: 'Lost Mode',            section: 'Device Fleet', actions: VIEW_EDIT, sensitive: true, hint: 'Chromebooks.' },
  { key: 'mac_location',      label: 'Lost Macs',            section: 'Device Fleet', actions: ALL, sensitive: true, hint: 'View shows where Macs are, and each look is recorded. Edit marks a Mac lost or found. Delete erases its saved places.' },
  { key: 'mac_location_mode', label: 'Choose When Macs Report Location', section: 'Device Fleet', actions: ['edit'], sensitive: true, hint: 'Only when marked lost, or all the time. Also needs Mac App View.' },

  { key: 'roster',            label: 'Roster Sync & Schools', section: 'System', actions: ALL },
  { key: 'bell_schedule',     label: 'Bell Schedule',        section: 'System', actions: ALL },
  { key: 'integrations',      label: 'Integrations',         section: 'System', actions: VIEW_EDIT },
  { key: 'api_tokens',        label: 'API Tokens',           section: 'System', actions: ALL, sensitive: true },
  { key: 'ha_monitoring',     label: 'High Availability & System Updates', section: 'System', actions: VIEW, hint: 'Adding, changing and removing servers, failover, updates and choosing between stable and development versions stay with super admins.' },
  { key: 'site_address',      label: 'Site Address',         section: 'System', actions: VIEW_EDIT, sensitive: true, hint: 'View shows the address and which devices, with the names of their users, still use the old one. Edit moves the whole school to another address. Also needs High Availability & System Updates View.' },
  { key: 'vpn_config',        label: 'VPN',                  section: 'System', actions: ALL },
  { key: 'ntp_monitoring',    label: 'Time Server (NTP)',                  section: 'System', actions: ALL },
  { key: 'system_health',     label: 'System Health',        section: 'System', actions: VIEW },
  { key: 'internet_monitoring', label: 'Internet Health',    section: 'System', actions: VIEW_EDIT },
  { key: 'security_scan',     label: 'Security Scan',        section: 'System', actions: VIEW_EDIT, sensitive: true },
  { key: 'reports',           label: 'Reports',              section: 'System', actions: VIEW_EDIT, places: VIEW_EDIT, sensitive: true, hint: 'Every student. Edit generates new reports.' },
  { key: 'knowledge_base',    label: 'Help Center Articles', section: 'System', actions: ['edit', 'delete'], hint: 'All staff can read them.' },
  { key: 'settings',          label: 'Settings',             section: 'System', actions: VIEW_EDIT, sensitive: true, hint: 'Edit can replace passwords and keys. Only super admins can see them.' },
  { key: 'backup_export',     label: 'Backup Export',        section: 'System', actions: ['edit'], sensitive: true, hint: 'Downloads the whole configuration, without the keys the servers share with each other. Restore stays with super admins.' },
  { key: 'restore_points',    label: 'Restore Points',       section: 'System', actions: ALL, hint: 'Edit makes a new one. Going back to one stays with super admins.' },
  { key: 'passive_results',   label: 'Passive Mode Results', section: 'Policies & Safety', actions: ['view', 'delete'], hint: 'What ClassHawk would have blocked, without student names, and the comparison with another filter\'s list. Delete clears the results. Turning passive mode on or off stays with super admins.' },
  // The key is from when this was Dry Run Mode, so roles keep what they had.
  { key: 'dry_run',           label: 'Passive Mode Status',  section: 'Policies & Safety', actions: VIEW, hint: 'The bar at the top of every page while Passive Mode is on.' },
  { key: 'passive_classes',   label: 'Passive Mode Test Classes', section: 'Policies & Safety', actions: ['edit'], sensitive: true, hint: 'Choose classes that get real blocking while the rest of the school stays passive. Also needs Passive Mode Results View.' },
];

const AREAS = new Map(PERMISSION_CATALOG.map(p => [p.key, p]));

// Every grantable "<key>.<action>" string.
const PERMISSIONS = PERMISSION_CATALOG.flatMap(p => p.actions.map(a => `${p.key}.${a}`));
const PERMISSION_SET = new Set(PERMISSIONS);
const areaOf = (permission) => AREAS.get(permission.split('.')[0]);

const TEACHER_PERMISSIONS = PERMISSIONS.filter(p => areaOf(p).teacher);
// What a role limited to some schools or OUs gives of this permission:
// limited to those places, for the person's own classes as always, or nothing.
const inPlaces = (permission) => !!areaOf(permission)?.places?.includes(permission.split('.')[1]);
const isClassroom = (permission) => areaOf(permission)?.section === 'Classroom';

// Being able to change something you can't see makes no sense, so edit and
// delete always bring view with them.
function withView(permissions) {
  const out = new Set(permissions);
  for (const p of permissions) {
    const view = `${p.split('.')[0]}.view`;
    if (PERMISSION_SET.has(view)) out.add(view);
  }
  return [...out];
}

module.exports = {
  PERMISSION_CATALOG, PERMISSIONS, PERMISSION_SET, TEACHER_PERMISSIONS,
  AREAS, areaOf, isClassroom, inPlaces, withView,
};
