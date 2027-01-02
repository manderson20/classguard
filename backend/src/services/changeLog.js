// Who changed what in ClassGuard, for ClassGuard Usage > Changes.
//
// Two kinds of records are shown together:
//   - what a feature writes itself, in audit_log and ipam_audit, with its details
//   - what middleware/changeRecorder.js writes for every other change that staff
//     make outside their classroom: the area, what was done and its name
//
// A recorded change holds the names of the fields that were sent, never what was
// typed in them, because that can be a password or a key.
const { query } = require('../db');
const { AREAS } = require('./permissionCatalog');
const schoolTime = require('./schoolTime');
const usage = require('./usage');

const RECORDED = 'changed'; // audit_log.action of a recorded change; target_type is its area
const PAGE_SIZE = 50;

// Areas that no permission stands for, because only super admins change them.
const MORE_AREAS = { roles: 'Roles & Permissions', servers: 'Servers', certificate: 'Web Certificate', passive_mode: 'Passive Mode', help: 'Help Center' };
const areaName = (key) => MORE_AREAS[key] || AREAS.get(key)?.label || null;

// What a feature wrote itself: action: [area, text]. {x} is filled in from its details.
const OWN = {
  user_roles_changed: ['roles', 'Changed the roles of {target}'],
  role_created: ['roles', 'Added the role {name}'],
  role_deleted: ['roles', 'Deleted the role {name}'],
  role_permissions_changed: ['roles', 'Changed the permissions of the role {target}'],
  account_type_created: ['account_types', 'Added the account type {name}'],
  account_type_changed: ['account_types', 'Changed the account type {name}'],
  account_type_deleted: ['account_types', 'Deleted the account type {name}'],
  account_turned_on: ['users', 'Turned on the account of {target}'],
  account_address_given_up: ['users', 'Another account now uses {address}'],
  account_address_changed: ['users', 'Changed an address from {from} to {to}'],
  sync_record_problem: ['users', '{problem}'],
  password_sign_in: ['settings', 'Changed who can sign in with a password'],
  usage_retention: ['settings', 'Changed how long screen time is kept'],
  history_retention: ['settings', 'Changed how long browsing history is kept'],
  evidence_retention: ['settings', 'Changed how long screenshots are kept'],
  screen_time_idle: ['settings', 'Changed when screen time pauses'],
  update_channel: ['servers', 'Changed the update choice to {channel}'],
  restore_point_create: ['restore_points', 'Made a restore point'],
  restore_point_restore: ['restore_points', 'Went back to the restore point of version {version}'],
  passive_mode: ['passive_mode', 'Changed Passive Mode'],
  passive_mode_class: ['passive_mode', 'Changed a Passive Mode test class'],
  policy_inheritance: ['policies', 'Changed Policy Inheritance'],
  policy_block_moved: ['policies', 'Moved a block: {value}'],
  bookmarks_synced: ['policies', 'Synced the managed bookmarks'],
  allow_list_added: ['policies', 'Added {domain} to the Allow List'],
  allow_list_changed: ['policies', 'Changed {domain} on the Allow List'],
  allow_list_removed: ['policies', 'Removed {domain} from the Allow List'],
  ai_chat_settings: ['ai_chat_settings', 'Changed how AI chats are recorded'],
  override_code_created: ['staff_codes', 'Made an override code for {target}'],
  override_code_replaced: ['staff_codes', 'Replaced the override code of {target}'],
  override_code_turned_on: ['staff_codes', 'Turned on the override code of {target}'],
  override_code_turned_off: ['staff_codes', 'Turned off the override code of {target}'],
  mac_app_use_mode: ['mac_app', 'Changed how app use is recorded'],
  mac_app_update_now: ['mac_app', 'Installed the Mac app right away'],
  pc_app_update_now: ['pc_app', 'Installed the Windows and Linux app right away'],
  mac_location_mode: ['mac_location', 'Changed when Macs report their location'],
  mac_location_view: ['mac_location', 'Looked up where a Mac is'],
  mac_location_delete: ['mac_location', 'Erased the saved places of Mac {serial_number}'],
  mac_marked_lost: ['mac_location', 'Marked Mac {serial_number} lost'],
  mac_marked_found: ['mac_location', 'Marked Mac {serial_number} found'],
  lost_mode_enable: ['lost_mode', 'Turned on Lost Mode for a Chromebook'],
  lost_mode_disable: ['lost_mode', 'Turned off Lost Mode for a Chromebook'],
  chromebook_deprovision: ['device_fleet', 'Deprovisioned a Chromebook'],
  google_backfill_roles: ['integrations', 'Set account types from Google OUs'],
  google_sync_complete: ['integrations', 'Synced Google users and groups'],
};
// Steps of something that has a line of its own.
const HIDDEN = ['google_sync_users', 'google_sync_groups', 'google_sync_ous'];

const words = (key) => String(key).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim().toLowerCase();
const sentence = (text) => text.charAt(0).toUpperCase() + text.slice(1);

function describe(row) {
  const d = row.details || {};
  if (row.source === 'ipam') return { area: areaName('ipam'), text: row.summary || 'Changed something' };
  if (row.action === RECORDED) return { area: areaName(row.target_type) || sentence(words(row.target_type)), text: d.text || 'Changed something', fields: (d.fields || []).map(words) };
  const [area, text] = OWN[row.action] || [null, sentence(words(row.action))];
  const filled = text.replace(/\{(\w+)\}/g, (_, key) => (key === 'target' ? row.target_name : d[key]) ?? 'someone or something deleted');
  return { area: areaName(area) || 'Other', text: d.result === 'error' ? `${filled}, which failed` : filled };
}

const ownActions = (area) => Object.entries(OWN).filter(([, [a]]) => a === area).map(([action]) => action);

async function list(user, { days, school, area, page = 1 }, size = PAGE_SIZE) {
  const p = await usage.period(days);
  const values = [p.from, p.to, HIDDEN];
  let where = '';
  if (area) { values.push(area, ownActions(area)); where += ` AND (c.area = $${values.length - 1} OR c.action = ANY($${values.length}))`; }
  // A building is the one of whoever made the change.
  if (school) { values.push(school); where += ` AND EXISTS (SELECT 1 FROM user_schools us WHERE us.user_id = c.actor_id AND us.school_id = $${values.length}::uuid)`; }
  values.push(size, (Math.max(1, Number(page) || 1) - 1) * size);
  const { rows } = await query(
    `SELECT c.*, COALESCE(u.full_name, u.email) AS who, COUNT(*) OVER ()::int AS total,
            COALESCE((SELECT COALESCE(t.full_name, t.email) FROM users t WHERE c.source = 'audit' AND t.id = c.target_id),
                     (SELECT r.name FROM custom_roles r WHERE c.target_type = 'role' AND r.id = c.target_id)) AS target_name
     FROM (SELECT 'audit' AS source, id::text, created_at AS at, actor_id, action, target_type, target_id, details, NULL AS summary,
                  CASE WHEN action = '${RECORDED}' THEN target_type END AS area
           FROM audit_log WHERE created_at >= $1 AND created_at < $2 AND action <> ALL($3)
           UNION ALL
           SELECT 'ipam', id::text, changed_at, changed_by, action, NULL, record_id, NULL, summary, 'ipam'
           FROM ipam_audit WHERE changed_at >= $1 AND changed_at < $2) c
     LEFT JOIN users u ON u.id = c.actor_id WHERE true${where}
     ORDER BY c.at DESC, c.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}`, values);
  return {
    total: rows[0]?.total || 0, pages: Math.max(1, Math.ceil((rows[0]?.total || 0) / size)),
    changes: rows.map(r => ({ id: `${r.source}-${r.id}`, at: r.at, who: r.who || (r.actor_id ? 'A deleted account' : 'ClassHawk'), ...describe(r) })),
  };
}

// The areas that have a change in these days, for the list to choose from.
async function areas({ days }) {
  const p = await usage.period(days);
  const { rows } = await query(
    `SELECT DISTINCT CASE WHEN action = '${RECORDED}' THEN target_type END AS area, CASE WHEN action <> '${RECORDED}' THEN action END AS action
     FROM audit_log WHERE created_at >= $1 AND created_at < $2
     UNION SELECT 'ipam', NULL WHERE EXISTS (SELECT 1 FROM ipam_audit WHERE changed_at >= $1 AND changed_at < $2)`, [p.from, p.to]);
  const keys = new Set(rows.map(r => r.area || OWN[r.action]?.[0]).filter(areaName));
  return [...keys].map(key => ({ key, name: areaName(key) })).sort((a, b) => a.name.localeCompare(b.name));
}

async function csv(user, filters) {
  const { changes } = await list(user, { ...filters, page: 1 }, 20_000);
  return usage.table([
    ['When', 'Who', 'Area', 'What changed', 'Fields'],
    ...changes.map(c => [schoolTime.formatDateTime(c.at), c.who, c.area, c.text, c.fields?.join(', ')]),
  ]);
}

const count24h = async () => (await query(
  `SELECT ((SELECT COUNT(*) FROM audit_log WHERE created_at > NOW() - INTERVAL '24 hours' AND actor_id IS NOT NULL AND action <> ALL($1))
         + (SELECT COUNT(*) FROM ipam_audit WHERE changed_at > NOW() - INTERVAL '24 hours' AND changed_by IS NOT NULL))::int AS n`, [HIDDEN])).rows[0].n;

module.exports = { RECORDED, OWN, HIDDEN, areaName, describe, list, areas, csv, count24h };
