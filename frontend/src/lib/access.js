// Which permission opens each page. The menu, the page guard in Layout.jsx and
// the redirect after sign-in all read this list, and a page that isn't in it
// can't be opened, so add new pages here. backend/test/permissions.test.js
// checks it against App.jsx and the permission catalog.
//
// This only decides what the UI shows. The API checks the same permissions
// itself on every request.
//
// A value is a permission, a list where any one is enough, or:
export const STAFF = 'staff';           // any staff account
export const SUPERADMIN = 'superadmin'; // super admins only

export const PAGE_ACCESS = {
  '/help':       STAFF,
  '/help/:slug': STAFF,

  // Classroom
  '/classes':                 ['my_classes.view', 'classes.view'],
  '/classes/:classId':        ['my_classes.view', 'classes.view'],
  '/classes/:classId/lesson': ['my_classes.view', 'classes.view'],
  '/filters':                 'my_filters.view',
  '/penalty-box':             ['penalty_box.view', 'penalty_box_requests.view'],
  '/mac-app-use':             'class_activity.view',
  '/override-code':           ['class_control.edit', 'mac_setup_pause.edit'],
  '/phone-directory':         ['phone_directory.view', 'phones.view'],
  '/lockdown':                'lockdown_tests.view',
  '/classpulse':                      'lessons.view',
  '/classpulse/lessons':              'lessons.view',
  '/classpulse/lessons/new':          'lessons.edit',
  '/classpulse/lessons/:id/edit':     'lessons.edit',
  '/classpulse/lessons/:id/practice': 'lessons.edit',
  '/classpulse/sessions/:id/teach':   'lessons.edit',
  '/classpulse/sessions/:id/present': 'lessons.view',
  '/classpulse/sessions/:id/results': 'lessons.view',
  '/classpulse/gradebook':            'gradebook.view',
  '/classpulse/sessions/:id/grade':   'gradebook.edit',

  // Overview
  '/admin':                 'dashboard.view',
  '/admin/usage':           ['staff_analytics.view', 'change_log.view'],
  '/admin/screen-time':     'screen_time.view',
  '/admin/users':           'users.view',
  '/admin/users/:userId':   'users.view',

  // Policies & Safety
  '/admin/policies':            'policies.view',
  '/admin/policies/:policyId':  'policies.view',
  '/admin/policy-map':          ['policies.view', 'policy_inheritance.view'],
  '/admin/filter-groups':       'filter_groups.view',
  '/admin/groups':              'groups.view',
  '/admin/blocklists':          'blocklists.view',
  '/admin/categories':          'categories.view',
  '/admin/import-websites':     'category_import.view',
  '/admin/site-review':         'site_reviews.view',
  '/admin/unblurred-pictures':  'picture_exceptions.view',
  '/admin/passive-mode':        'passive_results.view',
  '/admin/screenshots':         'screenshots.view',
  '/admin/browser-history':     'browser_history.view',
  '/admin/web-activity':        'web_activity.view',
  '/admin/chat':                'chat_audit.view',
  '/admin/ai-chats':            ['ai_chats.view', 'ai_chats_staff.view', 'ai_chat_settings.view'],
  '/admin/ai-chats/:id':        ['ai_chats.view', 'ai_chats_staff.view'],
  '/admin/device-view-audit':   'device_view_audit.view',
  '/admin/impersonation-audit': 'impersonate_users.view',
  '/admin/ai':                  'ai_classifier.view',
  '/admin/safety-alerts':       ['safety_alerts.view', 'concern_detection.view'],
  '/admin/filter-bypass':       'safety_alerts.view',
  '/admin/school-filters':      'school_filters.view',
  '/admin/unblock-requests':    'unblock_requests.view',
  '/admin/staff-filter':        ['staff_filter.view', 'staff_unblock.view'],
  '/admin/infoseciq':               'infoseciq.view',
  '/admin/infoseciq/learners':      'infoseciq.view',
  '/admin/infoseciq/campaigns':     'infoseciq.view',
  '/admin/infoseciq/campaigns/:id': 'infoseciq.view',
  '/admin/infoseciq/grade-cards':   'infoseciq.view',
  '/admin/classpulse':          'classpulse.view',
  '/admin/student-cards':       'student_cards.view',

  // DNS & Network
  '/admin/dns/logs':               'dns_logs.view',
  '/admin/dns/stats':              'dns_logs.view',
  '/admin/dns/records':            'dns_records.view',
  '/admin/radius':                 'radius.view',
  '/admin/radius/sessions': 'radius.view',
  '/admin/radius/sign-in-log': 'radius.view',
  '/admin/radius/user-devices': 'radius.view',
  '/admin/radius/devices': 'radius.view',
  '/admin/radius/policies': 'radius.view',
  '/admin/radius/nas-clients': 'radius.view',
  '/admin/radius/unifi': 'radius.view',
  '/admin/radius/certificates': 'radius.view',
  '/admin/radius/high-availability': 'radius.view',
  '/admin/ipam':                   'ipam.view',
  '/admin/ipam/vlans': 'ipam.view',
  '/admin/ipam/vrfs': 'ipam.view',
  '/admin/ipam/sections': 'ipam.view',
  '/admin/ipam/locations': 'ipam.view',
  '/admin/ipam/bgp': 'ipam.view',
  '/admin/ipam/nat': 'ipam.view',
  '/admin/ipam/multicast': 'ipam.view',
  '/admin/ipam/calculator': 'ipam.view',
  '/admin/ipam/activity': 'ipam.view',
  '/admin/dhcp':                   'dhcp.view',
  '/admin/dhcpv6':                 'dhcp.view',
  '/admin/windows-import':         ['dhcp.edit', 'dns_records.edit', 'network.edit'],
  '/admin/network':                'network.view',
  '/admin/network/device/:mac':    'network.view',
  '/admin/network-tools':          'network_tools.view',
  '/admin/phones':                 'phones.view',
  '/admin/phones/ring-groups': 'phones.view',
  '/admin/phones/paging-groups': 'phones.view',
  '/admin/phones/parking-lots': 'phones.view',
  '/admin/phones/caller-id': 'phones.view',
  '/admin/phones/did-numbers': 'phones.view',
  '/admin/phones/extension-rules': 'phones.view',
  '/admin/phones/change-workflow': 'phones.view',

  // Device Fleet
  '/fleet':             'device_fleet.view',
  '/fleet/devices':     'device_fleet.view',
  '/fleet/chromebooks': 'device_fleet.view',
  '/fleet/apple':       'device_fleet.view',
  '/fleet/cross-sync':  'device_fleet.view',
  '/fleet/offline':     'device_fleet.view',
  '/fleet/lifecycle':   'device_fleet.view',
  '/fleet/unprotected': 'device_protection.view',
  '/fleet/mac-app':     'mac_app.view',
  '/fleet/pc-app':      'pc_app.view',
  '/fleet/mac-app-use': 'mac_app_use.view',
  '/fleet/override-codes': ['staff_codes.view', 'lock_history.view'],

  // System
  '/admin/roster':         'roster.view',
  '/admin/bell-schedule':  'bell_schedule.view',
  '/admin/integrations':   ['integrations.view', 'infoseciq.view', 'api_tokens.view'],
  '/admin/integrations/devices': 'integrations.view',
  '/admin/integrations/mosyle': 'integrations.view',
  '/admin/integrations/snipe-it': 'integrations.view',
  '/admin/integrations/zammad': 'integrations.view',
  '/admin/integrations/zabbix': 'integrations.view',
  '/admin/integrations/infosec-iq': 'infoseciq.view',
  '/admin/integrations/api-tokens': 'api_tokens.view',
  '/admin/integrations/ipam-import': 'integrations.view',
  '/admin/integrations/google/service-account': 'integrations.view',
  '/admin/integrations/google/sync': 'integrations.view',
  '/admin/integrations/google/account-type-rules': SUPERADMIN,
  '/admin/integrations/google/sign-in': 'integrations.view',
  '/admin/integrations/google/secure-ldap': 'integrations.view',
  '/admin/integrations/google/chrome-extension': 'integrations.view',
  '/admin/integrations/google/youtube-key': 'integrations.view',
  '/admin/ha':             'ha_monitoring.view',
  '/admin/ha/join': SUPERADMIN,
  '/admin/ha/shared-address': 'ha_monitoring.view',
  '/admin/ha/automatic-promotion': 'ha_monitoring.view',
  '/admin/ha/replication': 'ha_monitoring.view',
  '/admin/ha/site-address': 'site_address.view',
  '/admin/ha/certificate': 'ha_monitoring.view',
  '/admin/ha/firewall': 'ha_monitoring.view',
  '/admin/system-updates': 'ha_monitoring.view',
  '/admin/vpn':            'vpn_config.view',
  '/admin/ntp':            'ntp_monitoring.view',
  '/admin/system-health':  'system_health.view',
  '/admin/backup':         ['backup_export.edit', 'restore_points.view'],
  '/admin/security-scan':  'security_scan.view',
  '/admin/reports':        'reports.view',
  '/admin/lost-mode':      ['lost_mode.view', 'mac_location.view'],
  '/admin/settings':       'settings.view',
  '/admin/settings/time-zone': 'settings.view',
  '/admin/settings/sign-in': SUPERADMIN,
  '/admin/settings/dns': 'settings.view',
  '/admin/settings/retention': 'settings.view',
  '/admin/settings/communications': 'settings.view',
  '/admin/settings/about': 'settings.view',
  '/admin/custom-roles':   SUPERADMIN,
};

export function can(user, permission) {
  if (!user) return false;
  return user.role === 'superadmin' || !!user.permissions?.includes(permission);
}

// A Classroom permission in any class. One that only comes from a role limited to some
// places doesn't count (own_classes from /auth/me). For one class, use its may_teach.
export const canInAnyClass = (user, permission) =>
  can(user, 'any_class.edit') && can(user, permission) && !user?.own_classes?.includes(permission);

// ClassPulse works for the teachers of a class, and for roles without a limit. A role
// for some places only doesn't see the lessons of other teachers' classes.
export const pulseIn = (user, cls, permission) => can(user, permission) && (!!cls?.teachers?.some(t => t.id === user.id)
  || (permission === 'lessons.view' ? can(user, 'classes.view') && !user.own_classes?.includes(permission) : canInAnyClass(user, permission)));

// Pages that also work for a role limited to some schools or Google OUs. They only
// show those people. Anything on them for the whole district uses can(), and the
// rest canHere(). See backend/src/services/places.js.
export const PAGES_IN_PLACES = new Set([
  '/penalty-box', '/admin/users', '/admin/users/:userId', '/admin/unblock-requests', '/admin/screenshots',
  '/admin/filter-bypass', '/admin/ai-chats', '/admin/ai-chats/:id', '/admin/browser-history', '/admin/screen-time',
  '/classes', '/classes/:classId', '/classes/:classId/lesson', '/admin', '/admin/chat', '/fleet/mac-app-use', '/admin/reports',
  '/admin/usage', '/admin/web-activity',
]);

// The same as can(), or through a limited role.
export const canHere = (user, permission) => can(user, permission) || !!user?.limited?.includes(permission);

// The permissions of a page that only work in some places.
export const limitedOn = (user, page) => (PAGES_IN_PLACES.has(page) ? [PAGE_ACCESS[page]].flat().filter(p => user?.limited?.includes(p)) : []);

export function mayOpen(user, page) {
  return hasAccess(user, PAGE_ACCESS[page]) || (!!user && user.role !== 'student' && limitedOn(user, page).length > 0);
}

export function hasAccess(user, access) {
  if (!user || user.role === 'student' || !access) return false;
  if (user.role === 'superadmin') return true;
  if (access === SUPERADMIN) return false;
  if (access === STAFF) return true;
  return [access].flat().some(p => can(user, p));
}
