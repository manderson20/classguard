// Records every change that staff make outside their classroom, for ClassGuard
// Usage > Changes (services/changeLog.js). Mounted once in index.js, so a new route
// is recorded without doing anything. A change that the route already wrote to
// audit_log or ipam_audit itself isn't written twice.
//
// It keeps the area, a short text, the thing's name and the NAMES of the fields that
// were sent. Never add what was typed: it can be a password or a key.
const { query } = require('../db');
const { AREAS, isClassroom } = require('../services/permissionCatalog');
const { RECORDED } = require('../services/changeLog');

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
// These only look, test or report.
const NOT_A_CHANGE = /^\/api\/v1\/impersonation\/|\/(test|reports\/generate|category-imports\/policies|preview|analyze|lookup|test-user|verify-request|poll|simulate|compare|check|vrrp-notify|self-report|update-(complete|progress)-for\/:nodeId)$|\/internal\//;
// In the Classroom section, but decided about a student rather than used in a lesson.
const ALSO = new Set(['penalty_box_place', 'penalty_box_release']);
// For routes that only super admins may use, by their address.
const SUPER = {
  users: 'users', 'custom-roles': 'roles', ha: 'servers', tls: 'certificate', radius: 'radius', vpn: 'vpn_config', ntp: 'ntp_monitoring',
  backup: 'backup_export', settings: 'settings', 'passive-mode': 'passive_mode', integrations: 'integrations', 'mac-app': 'mac_app', kb: 'help',
};
const AREA_ALIAS = { knowledge_base: 'help', penalty_box_place: 'penalty_box_requests', penalty_box_release: 'penalty_box_requests' };

// Where the name of a thing is, for an address that holds its id.
const NAMES = [
  [/^\/policies\//, 'policies', 'name'], [/^\/groups\//, 'groups', 'name'], [/^\/filter-groups\//, 'groups', 'name'],
  [/^\/blocklists\//, 'blocklist_sources', 'name'], [/^\/classes\//, 'classes', 'name'], [/^\/schools\//, 'schools', 'name'],
  [/^\/custom-roles\//, 'custom_roles', 'name'], [/^\/users\//, 'users', 'full_name'], [/^\/dhcp\/subnets\//, 'dhcp_subnets', 'label'],
  [/^\/dhcp\/reservations\//, 'dhcp_reservations', 'hostname'], [/^\/network\/controllers\//, 'network_controllers', 'name'],
  [/^\/radius\/nas\//, 'radius_nas', 'name'], [/^\/unblock-requests\//, 'unblock_requests', 'domain'], [/^\/school-filters\//, 'teacher_scenes', 'name'],
  [/^\/dns\/zones\//, 'dns_zones', 'name'], [/^\/dns\/records\//, 'dns_zone_records', 'name'], [/^\/site-reviews\//, 'site_reviews', 'host'],
  [/^\/staff-filter\/sites\//, 'staff_filter_sites', 'host'], // not a request: which site somebody asked for stays on its page
  [/^\/bell-schedule\/schedules\//, 'bell_schedules', 'name'], [/^\/roster\/oneroster\/sources\//, 'oneroster_sources', 'name'],
];
const ID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;

async function nameOf(path) {
  const id = path.match(ID)?.[0];
  const at = id && NAMES.find(([start]) => start.test(path));
  if (!at) return null;
  return (await query(`SELECT ${at[2]} AS name FROM ${at[1]} WHERE id = $1`, [id])).rows[0]?.name || null;
}

const short = (v) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 120) : null);
// Words for a part of an address that reads badly as it is.
const WORDS = {
  users: 'person', kb: 'help article', 'penalty-box': 'student in the Penalty Box', 'custom-roles': 'role', 'staff-codes': 'override code', 'override-codes': 'opened site',
  'picture-exceptions': 'unblurred picture', 'category-imports': 'website list', 'ai-chats': 'AI chat', 'api-tokens': 'API token', 'windows-import': 'Windows import',
  vrfs: 'VRF', vlans: 'VLAN', nas: 'access point or switch', bgp: 'BGP prefix', nat: 'NAT rule', vrrp: 'shared address', wlans: 'Wi-Fi network', multicast: 'multicast group',
  'ipam-subnets': 'subnet', addresses: 'IP address', 'url-rules': 'page rule', 'youtube-videos': 'YouTube video', own: 'category', 'did-numbers': 'DID number',
  'caller-id-profiles': 'caller ID profile', 'dns-forward-zones': 'DNS forward zone', override: 'category choice', open: 'opened site', 'aup-reference': 'AUP reference',
  // What is synced.
  kea: 'DHCP settings', mosyle: 'Mosyle', snipeit: 'Snipe-IT', google: 'Google users and groups', 'google-devices': 'Chromebooks', classroom: 'Google Classroom',
  oneroster: 'OneRoster', 'oneroster-all': 'OneRoster', infoseciq: 'Infosec IQ', 'os-reference': 'operating system versions', 'sync-all': 'all controllers',
  'from-controllers': 'addresses from controllers', 'from-integrations': 'addresses from integrations',
};
const spoken = (part) => part.replace(/-/g, ' ').replace(/\b(dhcp|dns|ip|csv|sftp|ca|ha|os|aup)\b/g, w => w.toUpperCase());
const thing = (part) => WORDS[part] || spoken(part).replace(/ies$/, 'y').replace(/sses$/, 'ss').replace(/(?<!s)s$/, '');
const a = (word) => `${/^[aeiou]/i.test(word) && !/^(user|uni)/i.test(word) || /^(MAC|NAS|SFTP|OS)/.test(word) ? 'an' : 'a'} ${word}`;
const DECIDED = { approved: 'Approved', denied: 'Denied', declined: 'Declined', allowed: 'Allowed', blocked: 'Blocked', resolved: 'Resolved' };

// Addresses that say what was done, not what it was done to. The name follows by itself.
const SAID = {
  'POST sync/google': 'Synced Google users and groups', 'POST policies/map/move': 'Moved a block', 'POST assignments/': 'Assigned a policy', 'DELETE assignments/:id': 'Removed the assignment of a policy',
  'PUT passive-mode/classes/:id': 'Changed a test class', 'DELETE passive-mode/classes/:id': 'Removed a test class', 'PUT backup/sftp': 'Changed where backups are sent',
  'POST users/:id/turn-on': 'Turned on an account', 'PUT users/:id/password': 'Changed the password of a person',
  'POST policies/:id/clone': 'Copied a policy', 'POST policies/:id/rules/import': 'Imported rules into a policy', 'POST policies/:id/import-goguardian': 'Imported a GoGuardian policy',
  'POST categories/rebuild-cache': 'Rebuilt the category list', 'POST categories/classify-recent': 'Sorted recent websites into categories',
  'DELETE youtube/cache/:id': 'Forgot the details of a YouTube video',
  'POST dns/rebuild-local-cache': 'Sent the DNS records to the servers again', 'POST dns/records/bulk-delete': 'Deleted several DNS records',
  'POST classes/:id/sync-roster': 'Synced the students of a class', 'POST dhcp/sync-leases-ipam': 'Copied the leases to IP Address Management',
  'POST ipam/ipam-subnets/:id/scan': 'Scanned a subnet', 'POST ipam/ipam-subnets/:id/split': 'Split a subnet',
  'POST ipam/ipam-subnets/:id/addresses/:ipId/reserve-dhcp': 'Reserved an address for a device', 'DELETE ipam/ipam-subnets/:id/addresses/:ipId/reserve-dhcp': 'Removed the reservation of an address',
  'POST ipam/import/subnets': 'Imported subnets', 'POST ipam/import/addresses': 'Imported IP addresses', 'POST ipam/import/phpipam-dump': 'Imported from phpIPAM',
  'POST staff-codes/:userId/replace': 'Replaced an override code', 'PUT bell-schedule/schedules/:id/default': 'Made a schedule the default',
  'POST school-filters/suggestions/:id': 'Answered a suggested filter', 'POST integrations/google/backfill-roles': 'Set account types from Google OUs',
  'POST integrations/tickets/:id/note': 'Added a note to a ticket', 'POST schools/recompute': 'Worked out again who belongs to which school',
  'POST ha/follow': 'Made a server follow the primary', 'POST ha/promote': 'Made a server the primary', 'POST ha/join-cluster': 'Joined the other servers',
  'POST ha/schedule-update': 'Planned an update', 'POST ha/schedule-update-for': 'Planned an update', 'DELETE ha/schedule-update/:nodeId': 'Canceled an update',
  'DELETE ha/schedule-update-for/:nodeId': 'Canceled an update', 'PUT ha/update-channel-for': 'Changed the update channel',
  'POST radius/nas/secret-change': 'Changed the secrets of access points and switches', 'POST radius/old-secret/stop': 'Stopped accepting the old secret',
  'POST radius/unifi/profile': 'Made a UniFi profile', 'POST radius/devices/bulk': 'Changed several devices', 'POST radius/devices/bulk-by-filter': 'Changed several devices',
  'POST radius/certificates/generate-ca': 'Made a new certificate authority', 'POST vpn/generate-ca': 'Made a new certificate authority', 'POST radius/ldap/upload': 'Uploaded the LDAP certificate',
  'PUT radius/ha': 'Changed high availability', 'POST site-address/start': 'Started a change of address', 'POST site-address/switch': 'Switched to the new address', 'POST site-address/back': 'Went back to the old address',
  'POST site-address/cancel': 'Canceled the change of address', 'POST site-address/finish': 'Removed the old address', 'POST site-address/certificate': 'Requested a web certificate',
  'POST site-address/certificate/confirm': 'Finished a web certificate request', 'POST site-address/dns-record': 'Added a DNS record for the new address', 'PUT site-address/steps/:key': 'Ticked a step of the change of address',
  'POST tls/issue': 'Requested a web certificate', 'POST tls/manual/start': 'Started a web certificate request', 'POST tls/manual/confirm': 'Finished a web certificate request',
  'POST fleet/chromebooks/disable': 'Turned off Chromebooks', 'POST fleet/chromebooks/reenable': 'Turned on Chromebooks', 'POST fleet/chromebooks/deprovision': 'Deprovisioned Chromebooks',
  'POST fleet/apple/cert-status/import-csv': 'Imported certificates', 'POST fleet/apple/cert-status/detect-stale': 'Looked for old certificates',
  'POST fleet/apple/cert-status/block-wifi': 'Blocked devices from Wi-Fi', 'POST fleet/apple/cert-status/unblock-wifi': 'Allowed devices on Wi-Fi again',
  'POST fleet/cross-sync/settings': 'Changed the settings of Cross-System Sync', 'POST fleet/cross-sync/run': 'Ran Cross-System Sync',
  'POST phones/import': 'Imported phones', 'POST phones/import-template': 'Imported phones',
  'POST vpn/profiles/:id/make-default': 'Made a profile the default', 'POST backup/export': 'Downloaded a backup', 'POST backup/restore': 'Restored a backup',
  'POST backup/screenshots/restore': 'Restored screenshots', 'POST backup/scheduled/run': 'Ran the planned backup', 'DELETE backup/scheduled/:name': 'Deleted a backup',
  'POST backup/restore-points/:id/restore': 'Went back to a restore point', 'POST security/scan/run': 'Ran a security scan', 'POST reports/filtering/send': 'Sent the filtering report',
  'PUT reports/filtering': 'Changed who gets the filtering report', 'POST lost-mode/:key/action': 'Changed Lost Mode', 'POST filter-bypass/:id/resolve': 'Resolved a filter bypass alert', 'POST filter-bypass/run': 'Checked for filter bypass',
  'POST staff-filter/turn-on': 'Turned on the Staff Filter', 'POST staff-filter/turn-off': 'Turned off the Staff Filter', 'PUT staff-filter/categories': 'Changed the categories of the Staff Filter', 'POST staff-filter/sites': 'Added a site to the Staff Filter', 'DELETE staff-filter/sites/:id': 'Removed a site from the Staff Filter',
  'DELETE staff-filter/requests/:id/open': 'Closed a site that was open for a staff member', 'PUT staff-filter/notices': 'Changed who is emailed about staff requests',
  'PUT lockdown/apps': 'Changed which apps stay open during a lockdown test',
  'POST api-tokens/:id/regenerate': 'Replaced an API token', 'POST mac-app/devices/update': 'Updated Macs', 'POST pc-app/devices/update': 'Updated PCs',
  'POST mac-app/devices/:serial/reset-key': 'Reset the key of a Mac', 'POST pc-app/devices/:serial/reset-key': 'Reset the key of a PC',
  'POST mac-location/:serial/lost': 'Marked a Mac lost', 'POST mac-location/:serial/found': 'Marked a Mac found', 'DELETE mac-location/:serial/places': 'Erased the saved places of a Mac',
  'POST ai/classify': 'Checked websites with AI', 'DELETE passive-mode/results': 'Deleted the Passive Mode results', 'POST analytics/staff/utilization/recompute': 'Counted device activity again',
  'POST windows-import/': 'Imported from Windows Server', 'POST category-imports/': 'Imported a website list', 'POST penalty-box/': 'Put a student in the Penalty Box', 'DELETE penalty-box/:studentId': 'Released a student from the Penalty Box',
};

// base: 'dhcp'. route: '/subnets/:id/options/:optId'. name: of the thing in the address.
function describe(method, base, route, name, body) {
  const parts = route.split('/').filter(Boolean);
  const fixed = parts.filter(p => !p.startsWith(':'));
  const last  = fixed.at(-1);
  const typed = short(body?.name) || short(body?.domain) || short(body?.fullName) || short(body?.full_name) || short(body?.hostname) || short(body?.label) || short(body?.title) || short(body?.email);
  const called = (text, its) => (its ? `${text}: ${its}` : text);
  const said = SAID[`${method} ${base}${route}`];
  if (said) return called(said, name || typed);
  if (DECIDED[body?.status]) return called(`${DECIDED[body.status]} ${a(thing(last || base))}`, name);
  // Synced Google devices. sync/oneroster/:id, sync-kea, controllers/:id/sync.
  if (method === 'POST' && (parts.includes('sync') || last?.startsWith('sync-'))) {
    const what = last === 'sync' ? fixed.at(-2) || base : last === 'sync-all' ? last : last.replace(/^sync-/, '');
    return called(`Synced ${WORDS[what] || spoken(what)}`, name);
  }
  const verb = method === 'DELETE' ? 'Deleted' : method === 'POST' ? 'Added' : 'Changed';
  // Part of something: a rule of the policy High School.
  if (last && !parts[parts.indexOf(last) - 1]?.startsWith(':')) {
    if (method === 'PUT' && !route.includes(':')) return `Changed the ${WORDS[last] || spoken(last)}`;
    return called(`${verb} ${a(thing(last))}`, method === 'DELETE' ? name : typed || name);
  }
  if (last) {
    const whole = method === 'PUT' && parts.at(-1) === last; // all the schools of someone
    const text  = whole ? `Changed the ${spoken(last)}` : `${verb === 'Deleted' ? 'Removed' : verb} ${a(thing(last))}${typed ? ` (${typed})` : ''}`;
    return name ? `${text} ${{ Added: 'to', Deleted: 'from', Changed: whole ? 'of' : 'in' }[verb]} ${name}` : text;
  }
  if (!parts.length && method !== 'POST') return 'Changed the settings';
  return called(`${verb} ${a(thing(base))}`, method === 'DELETE' ? name : typed || name);
}

const baseOf = (req) => req.baseUrl.split('/').pop();

function areaFor(req) {
  const allowed = [req.allowedBy].flat()[0]; // set by the guards in permissions.js and roles.js
  if (!allowed) return null;
  if (allowed === 'superadmin') return SUPER[baseOf(req)] || 'servers';
  const [key, action] = allowed.split('.');
  if (action === 'view' || (isClassroom(allowed) && !ALSO.has(key))) return null;
  return AREA_ALIAS[key] || (AREAS.has(key) ? key : null);
}

// An address, a serial number or a website in the address says more than nothing. An id doesn't.
const keyOf = (params) => Object.values(params || {}).find(v => typeof v === 'string' && !ID.test(v) && !/^\d+$/.test(v))?.slice(0, 120) || null;

// since and until: when the route ran, on the database's clock.
async function save(req, since, until, name) {
  const area = areaFor(req);
  const route = req.route?.path;
  if (!area || typeof route !== 'string' || NOT_A_CHANGE.test(`${req.baseUrl}${route}`)) return;
  const fields = Object.keys(req.body && !Array.isArray(req.body) ? req.body : {}).filter(k => /^[a-z][a-zA-Z_]{1,40}$/.test(k)).slice(0, 12);
  await query(
    `INSERT INTO audit_log (actor_id, action, target_type, details, created_at)
     SELECT $1::uuid, '${RECORDED}', $2, $3::jsonb, $4::timestamptz
     WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE actor_id = $1::uuid AND action <> '${RECORDED}' AND created_at BETWEEN $5::timestamptz AND $6::timestamptz)
       AND NOT EXISTS (SELECT 1 FROM ipam_audit WHERE changed_by = $1::uuid AND changed_at BETWEEN $5::timestamptz AND $6::timestamptz)`,
    [req.user.userId, area, JSON.stringify({ text: describe(req.method, baseOf(req), route, name || keyOf(req.params), req.body), fields }), until, since, new Date(until.getTime() + LATE_MS)]);
}

// Some routes write their own record just after they answer. Another change that the
// same person makes later than this is a change of its own.
const LATE_MS = 250;
const WAIT_MS = 1000; // when to look for it

function changeRecorder(req, res, next) {
  // req.claims is the verified token (index.js). What someone does while viewing as a
  // teacher is in the Impersonation Audit.
  if (!CHANGES.has(req.method) || !req.claims || req.claims.role === 'student' || req.claims.impersonatedBy) return next();
  // The database's clock, as its records use it.
  Promise.all([
    query('SELECT NOW() AS at').then(r => r.rows[0].at),
    nameOf(req.path.replace(/^\/api\/v1/, '')).catch(() => null), // before the change, because a deleted thing has no name
  ]).then(([since, name]) => {
    const began = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 400 || !req.user?.userId) return;
      const until = new Date(since.getTime() + Date.now() - began);
      setTimeout(() => save(req, since, until, name).catch(err => console.error('[changes]', err.message)), WAIT_MS).unref();
    });
  }).catch(() => {}).finally(next);
}

module.exports = { changeRecorder, describe, areaFor, WAIT_MS };
