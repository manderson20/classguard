// The Zabbix template "ClassGuard system by HTTP", built from the metrics in
// systemMetrics.js. Written in the 7.0 import format, which 7.0 and 8.0 read.
//
// infrastructure/zabbix/templates/classguard_system_by_http.yaml is this file's
// output. After a change here or in systemMetrics.js, run
// `npm run zabbix-template` in backend/.
const crypto = require('crypto');
const { SECTIONS, LISTS } = require('./systemMetrics');

const TEMPLATE = 'ClassGuard system by HTTP';
const GROUP    = 'Templates/ClassGuard';
const MASTER   = 'classguard.system.raw';

const MACROS = [
  ['{$CLASSGUARD.URL}', '', 'Address of ClassGuard, such as https://classguard.example.org. With two servers, use the shared address, not one server.'],
  ['{$CLASSGUARD.TOKEN}', null, 'The metrics token from Integrations > Zabbix in ClassGuard.'],
  ['{$CLASSGUARD.BACKLOG.WARN}', '50000', 'DNS log entries waiting on one server.'],
  ['{$CLASSGUARD.CERT.DAYS}', '14', 'Days before the web certificate expires.'],
  ['{$CLASSGUARD.LDAP.CERT.DAYS}', '30', 'Days before the Google Secure LDAP certificate expires.'],
  ['{$CLASSGUARD.CPU.WARN}', '90', 'CPU use in %.'],
  ['{$CLASSGUARD.DBLAG.WARN}', '100M', 'How far a database copy may fall behind.'],
  ['{$CLASSGUARD.DHCP.WARN}', '90', 'DHCP pool use in %.'],
  ['{$CLASSGUARD.DISK.WARN}', '90', 'Disk use in %.'],
  ['{$CLASSGUARD.MEM.WARN}', '90', 'Memory use in %.'],
  ['{$CLASSGUARD.RADIUS.REJECTS}', '20', 'Rejected RADIUS sign-ins in 5 minutes.'],
  ['{$CLASSGUARD.OLD.CARDS}', '20', 'Tries with old or replaced student cards in an hour.'],
];

// The same name always gives the same id, so importing a newer template updates
// the old one and keeps its history. Zabbix insists on the UUIDv4 shape.
function uuid(name) {
  const hex = crypto.createHash('sha256').update(`classguard-system-template:${name}`).digest('hex').slice(0, 32).split('');
  hex[12] = '4';
  hex[16] = (8 + (parseInt(hex[16], 16) & 3)).toString(16);
  return hex.join('');
}

const itemKey = (key) => `classguard.system[${key}]`;

// Opens only on the host that raises the alarms (zabbixHosts.js). An alarm that
// is open stays until the problem itself is over, also when another host is
// chosen. It takes two answers that say so, because Zabbix can check a new value
// before it has the "copy" from the same answer, and because the first host to
// ask is only chosen until a better one does.
// always: for when ClassGuard doesn't answer, and so can't say which host it is.
function buildTrigger(t, key, id, label = (s) => s) {
  const expression = t.expression.replaceAll('{item}', `/${TEMPLATE}/${key}`);
  return {
    uuid: uuid(`trigger:${id}`),
    ...(t.always ? { expression } : {
      expression: `(${expression}) and count(/${TEMPLATE}/${itemKey('copy')},#2,"eq","0")=2`,
      recovery_mode: 'RECOVERY_EXPRESSION', recovery_expression: `not (${expression})`,
    }),
    name: `ClassGuard: ${label(t.name)}`,
    priority: t.priority,
    ...(t.manualClose && { manual_close: 'YES' }),
    ...(t.path && { url_name: 'Open in ClassGuard', url: '{$CLASSGUARD.URL}{#PATH}' }),
  };
}

function valueFields(m) {
  return {
    ...(m.text && { value_type: 'CHAR' }),
    ...(!m.text && m.float && { value_type: 'FLOAT' }),
    ...(m.units && { units: m.units }),
    ...(m.description && { description: m.description }),
  };
}

// ClassGuard leaves out what it can't tell. Dropping the value keeps the item
// working and its last value in place.
const jsonPath = (path) => ({ type: 'JSONPATH', parameters: [path], error_handler: 'DISCARD_VALUE' });
// Each item with states has a value map, such as "Down / Working".
const mapName  = (states) => states.join(' / ');
const stateMap = (m) => m.states && { valuemap: { name: mapName(m.states) } };
const allStates = () => [...new Map([...SECTIONS, ...Object.values(LISTS)]
  .flatMap(s => Object.values(s.metrics)).filter(m => m.states).map(m => [mapName(m.states), m.states]))];

function systemItem(key, m, component) {
  return {
    uuid: uuid(`item:${key}`),
    name: `ClassGuard: ${m.name}`,
    type: 'DEPENDENT',
    key: itemKey(key),
    delay: '0',
    ...valueFields(m),
    ...stateMap(m),
    preprocessing: [{ ...jsonPath(`$.${key}`), ...(m.missing && { error_handler: 'CUSTOM_VALUE', error_handler_params: m.missing }) }, ...(m.text ? [{ type: 'DISCARD_UNCHANGED_HEARTBEAT', parameters: ['1d'] }] : [])],
    master_item: { key: MASTER },
    tags: [{ tag: 'component', value: component }],
    ...(m.trigger && { triggers: [buildTrigger(m.trigger, itemKey(key), key)] }),
  };
}

// fields: more about each entry, as {#WHERE} for where.
// only: a metric for one kind of entry. lower: a kind with less serious alarms.
function discoveryRule(list, { name, macro, prefix = '', metrics, fields = [], lower }) {
  const label = (s) => s.replaceAll('{name}', `{#${macro}}`).replaceAll('{where}', '{#WHERE}');
  const expression = (t) => Object.keys(metrics).reduce((e, key) => e.replaceAll(`{${key}}`, `/${TEMPLATE}/classguard.system.${list}[{#ID},${key}]`), t.expression);
  const forKind = (kind, operations) => ({
    name: `kind: ${kind}`,
    filter: { conditions: [{ macro: '{#KIND}', value: `^${kind}$`, formulaid: 'A' }] },
    operations,
  });
  const only = Object.values(metrics).filter(m => m.only);
  const overrides = [
    ...[...new Set(only.map(m => m.only))].map(kind => forKind(kind, only.filter(m => m.only === kind)
      .map(m => ({ operationobject: 'ITEM_PROTOTYPE', operator: 'LIKE', value: m.name, discover: 'DISCOVER' })))),
    ...(lower ? [forKind(lower.kind, [{ operationobject: 'TRIGGER_PROTOTYPE', operator: 'LIKE', value: 'sync', severity: lower.priority }])] : []),
  ].map((o, i) => ({ name: o.name, step: String(i + 1), filter: o.filter, operations: o.operations }));
  return {
    uuid: uuid(`rule:${list}`),
    name: `ClassGuard: ${name}`,
    type: 'DEPENDENT',
    key: `classguard.system.${list}.discovery`,
    delay: '0',
    lifetime: '30d',
    enabled_lifetime_type: 'DISABLE_IMMEDIATELY', // or its open problem would stay for 30 days
    description: `Finds ${name} in ClassGuard's answer and adds items for each.`,
    item_prototypes: Object.entries(metrics).map(([key, m]) => {
      const protoKey = `classguard.system.${list}[{#ID},${key}]`;
      return {
        uuid: uuid(`prototype:${list}.${key}`),
        name: `ClassGuard: ${prefix}{#${macro}} ${m.name}{#COPY}`,
        type: 'DEPENDENT',
        key: protoKey,
        delay: '0',
        ...valueFields(m),
        ...stateMap(m),
        preprocessing: [jsonPath(`$.${list}[?(@.id == '{#ID}')].${key}.first()`)],
        master_item: { key: MASTER },
        tags: [{ tag: 'component', value: list }, { tag: list, value: `{#${macro}}` }],
        ...(m.only && { discover: 'NO_DISCOVER' }),
        ...(m.trigger && { trigger_prototypes: [buildTrigger({ ...m.trigger, expression: expression(m.trigger) }, protoKey, `${list}.${key}`, label)] }),
      };
    }),
    master_item: { key: MASTER },
    lld_macro_paths: [
      { lld_macro: '{#ID}', path: '$.id' },
      { lld_macro: `{#${macro}}`, path: '$.name' },
      { lld_macro: '{#COPY}', path: '$.copy' },
      ...fields.map(f => ({ lld_macro: `{#${f.toUpperCase()}}`, path: `$.${f}` })),
    ],
    preprocessing: [
      jsonPath(`$.${list}`),
      { type: 'DISCARD_UNCHANGED_HEARTBEAT', parameters: ['1h'] },
    ],
    ...(overrides.length && { overrides }),
  };
}

// ---------------------------------------------------------------------------
// Dashboard, shown on the host under Dashboards
// ---------------------------------------------------------------------------
const BLUE = '3987E5', ORANGE = 'D95926', GREEN = '429E47', RED = 'D03B3B', AMBER = 'F39C12', YELLOW = 'E5C039', GREY = '6B7280';
const int  = (name, value) => ({ type: 'INTEGER', name, value: String(value) });
const str  = (name, value) => ({ type: 'STRING', name, value: String(value) });
const item = (name, key) => ({ type: 'ITEM', name, value: { host: TEMPLATE, key: itemKey(key) } });
const place = (x, y, width, height) => ({ x: String(x), y: String(y), width: String(width), height: String(height) });

// Zabbix has no thousands separators and shows a state as "Running (1)". Its
// description text can be reworked, so a tile shows the value as that.
const COMMAS = ['(\\d)(?=(\\d{3})+$)', '\\1,'];
const rewrite = (pairs) => `{{ITEM.LASTVALUE}.regrepl(${pairs.map(p => `"${p}"`).join(',')})}`;
function pretty(key) {
  const { states } = SECTIONS.map(s => s.metrics[key]).find(Boolean);
  const pairs = states ? states.flatMap((text, value) => [`^${value}$`, text]) : COMMAS;
  return rewrite(pairs);
}
// passive_mode_would_block: "Off", or "On" with the number on the lines below.
const passive = (before, after) => rewrite([...COMMAS, '^([\\d,]+)$', `${before}On\n\\1 ${after}`, '^-1$', `${before.trim()}${before && '\n'}Off`]);

// servers_status: how many of all servers are offline.
const SERVERS = { thresholds: [['0', GREEN], ['1000', RED]] };
const SERVERS_TEXT = rewrite(['^1$', 'Online', '^\\d{1,3}$', 'All Online', '^(\\d+)00(\\d)$', '\\1 of \\2 Offline', '^(\\d+)0(\\d\\d)$', '\\1 of \\2 Offline', '^(\\d+)(\\d{3})$', '\\1 of \\2 Offline']);

// plain: the value as Zabbix formats it, for ages, sizes and anything that can
// be missing ("No data").
function tile(x, y, key, label, { thresholds = [], plain = false, width = 12, text = pretty(key), size = 45 } = {}) {
  return {
    type: 'item', name: label, ...place(x, y, width, 2),
    fields: [
      item('itemid.0', key),
      ...(plain
        ? [int('show.0', 2), int('value_size', 45), int('decimal_places', 0)] // 2: only the value
        : [int('show.0', 1), str('description', text), int('desc_v_pos', 1), int('desc_size', size), int('desc_bold', 1)]), // 1: only the description
      ...thresholds.flatMap(([at, color], i) => [str(`thresholds.${i}.color`, color), str(`thresholds.${i}.threshold`, at)]),
    ],
  };
}

function graph(x, y, width, name, lines, ref) {
  return {
    type: 'svggraph', name, ...place(x, y, width, 6),
    fields: [
      str('reference', ref),
      ...lines.flatMap(([key, color, label], i) => [
        int(`ds.${i}.dataset_type`, 0), item(`ds.${i}.itemids.0`, key), str(`ds.${i}.color.0`, color),
        // Averaging per minute changes nothing, but Zabbix only shows the label with it.
        int(`ds.${i}.aggregate_function`, 3), str(`ds.${i}.aggregate_interval`, '1m'), int(`ds.${i}.aggregate_grouping`, 1),
        str(`ds.${i}.data_set_label`, label), int(`ds.${i}.fill`, 2),
      ]),
    ],
  };
}

// Items Zabbix discovers can't be picked in a template, so these match by name.
function discoveredGraph(x, y, width, name, pattern, ref) {
  return {
    type: 'svggraph', name, ...place(x, y, width, 6),
    fields: [str('reference', ref), str('ds.0.items.0', pattern), str('ds.0.items.1', `${pattern} (copy)`), int('ds.0.color_palette', 0), int('ds.0.fill', 0), int('ds.0.width', 2)],
  };
}

// Only what is open now, the worst first, because only the top of the list fits.
const OPEN_PROBLEMS = [int('show', 3), int('sort_triggers', 1), int('show_timeline', 0)];
const problems = (x, y, width, height) => ({
  type: 'problems', name: 'Open Problems', ...place(x, y, width, height), fields: [str('reference', 'PRBLM'), ...OPEN_PROBLEMS],
});

const ALERT = { thresholds: [['1', AMBER]] };
const STATE = { thresholds: [['0', RED], ['1', GREEN], ['2', GREY]] }; // 2: not used
const CERTIFICATE = { thresholds: [['0', RED], ['14', AMBER], ['30', GREEN]] };
const MODE  = { thresholds: [['-1', GREEN], ['0', RED]] }; // passive_mode_would_block: -1 is off

function dashboard() {
  return {
    uuid: uuid('dashboard'),
    name: 'ClassGuard',
    display_period: '30',
    auto_start: 'YES',
    pages: [
      { name: 'Overview', widgets: [
        tile(0, 0, 'dns_queries_24h', 'DNS Queries, 24 Hours'),
        tile(12, 0, 'dns_blocked_24h', 'Blocked, 24 Hours'),
        tile(24, 0, 'students_active_15m', 'Students Browsing'),
        tile(36, 0, 'dhcp_leases_active', 'DHCP Leases'),
        tile(48, 0, 'passive_mode_would_block', 'Passive Mode', { ...MODE, width: 24, size: 28, text: passive('', 'Would Have Been Blocked') }),
        graph(0, 2, 36, 'DNS Queries, per 5 Minutes', [['dns_queries_5m', BLUE, 'All'], ['dns_blocked_5m', ORANGE, 'Blocked'], ['dns_would_block_5m', YELLOW, 'Would Have Been Blocked']], 'DNSQB'),
        problems(36, 2, 36, 6),
        tile(0, 8, 'servers_status', 'Servers', { ...SERVERS, text: SERVERS_TEXT, size: 40 }),
        tile(12, 8, 'dns_engine_up', 'DNS Filter', STATE),
        tile(24, 8, 'dhcp_up', 'DHCP Server', STATE),
        tile(36, 8, 'internet_up', 'Internet', STATE),
        tile(48, 8, 'internet_dns_up', 'Upstream DNS', STATE),
        tile(60, 8, 'certificate_days_left', 'Certificate Days Left', { ...CERTIFICATE, plain: true }),
      ] },
      { name: 'Filtering', widgets: [
        tile(0, 0, 'dns_blocked_sites_24h', 'Sites Blocked, 24 Hours'),
        tile(12, 0, 'dns_would_block_sites_24h', 'Sites That Would Be Blocked'),
        tile(24, 0, 'category_sites', 'Sites on Category Lists'),
        tile(36, 0, 'site_reviews_waiting', 'Sites to Review', ALERT),
        tile(48, 0, 'unblock_requests_pending', 'Unblock Requests', ALERT),
        tile(60, 0, 'safety_alerts_new', 'Safety Alerts to Review', ALERT),
        graph(0, 2, 36, 'Blocked by DNS, per 5 Minutes', [['dns_blocked_5m', ORANGE, 'Blocked'], ['dns_would_block_5m', YELLOW, 'Would Have Been Blocked']], 'BRATE'),
        graph(36, 2, 36, 'Pages in Chrome, per 5 Minutes', [['pages_visited_5m', BLUE, 'Opened'], ['pages_blocked_5m', ORANGE, 'Blocked']], 'PAGES'),
        graph(0, 8, 36, 'Students Browsing', [['students_active_15m', BLUE, 'Students']], 'STUDS'),
        graph(36, 8, 36, 'Lessons Running', [['lessons_active', GREEN, 'Lessons']], 'LESSN'),
      ] },
      { name: 'Use by Staff', widgets: [
        tile(0, 0, 'usage_staff_24h', 'Staff Active, 24 Hours'),
        tile(12, 0, 'usage_staff_7d', 'Staff Active, 7 Days'),
        tile(24, 0, 'usage_staff_30d', 'Staff Active, 30 Days'),
        tile(36, 0, 'usage_live_class_24h', 'Classes Started, 24 Hours'),
        tile(48, 0, 'usage_classpulse_24h', 'ClassPulse, 24 Hours'),
        tile(60, 0, 'usage_changes_24h', 'Changes, 24 Hours'),
        graph(0, 2, 36, 'Staff Using ClassGuard', [['usage_staff_24h', BLUE, 'Last 24 hours'], ['usage_staff_7d', GREEN, 'Last 7 days']], 'USEST'),
        graph(36, 2, 36, 'In Class, Last 24 Hours', [['usage_live_class_24h', BLUE, 'Classes started'], ['usage_filters_24h', GREEN, 'With a filter'], ['usage_classpulse_24h', ORANGE, 'ClassPulse sessions']], 'USECL'),
        graph(0, 8, 36, 'Student Screens, Last 24 Hours', [['usage_screen_locks_24h', ORANGE, 'Locked'], ['usage_student_screens_24h', BLUE, 'Opened live'], ['usage_lockdown_tests_24h', GREEN, 'In a lockdown test']], 'USESC'),
        graph(36, 8, 36, 'Requests and Codes, Last 24 Hours', [['usage_unblock_requests_24h', BLUE, 'Unblock requests'], ['usage_penalty_box_24h', ORANGE, 'Penalty Box'], ['usage_override_codes_24h', GREEN, 'Override codes']], 'USERQ'),
      ] },
      { name: 'Network', widgets: [
        tile(0, 0, 'dhcp_leases_active', 'DHCP Leases'),
        tile(12, 0, 'dhcp_addresses_free', 'DHCP Addresses Free'),
        tile(24, 0, 'network_clients_online', 'Devices Online'),
        tile(36, 0, 'radius_sessions', 'RADIUS Sessions'),
        tile(48, 0, 'radius_devices_pending', 'RADIUS to Approve', ALERT),
        tile(60, 0, 'vpn_clients_connected', 'VPN Clients'),
        discoveredGraph(0, 2, 36, 'DHCP Pool Use %, by Subnet', 'ClassGuard: DHCP * pool use', 'POOLS'),
        graph(36, 2, 36, 'DHCP Leases', [['dhcp_leases_active', BLUE, 'Leases in use']], 'LEASE'),
        graph(0, 8, 36, 'RADIUS Sign-Ins, per 5 Minutes', [['radius_accepts_5m', BLUE, 'Accepted'], ['radius_rejects_5m', RED, 'Rejected']], 'RADIU'),
        graph(36, 8, 36, 'Internet Response Time (ms)', [['internet_latency_ms', BLUE, 'Response time']], 'INETL'),
      ] },
      { name: 'Servers', widgets: [
        tile(0, 0, 'servers_status', 'Servers', { ...SERVERS, text: SERVERS_TEXT, size: 40 }),
        tile(12, 0, 'shared_address_holders', 'Hold Shared Address', { thresholds: [['0', RED], ['1', GREEN], ['2', RED]], plain: true }),
        tile(24, 0, 'server_warnings', 'Shared Address Warnings', ALERT),
        tile(36, 0, 'backup_age', 'Last Backup', { plain: true }),
        tile(48, 0, 'database_bytes', 'Database Size', { plain: true }),
        tile(60, 0, 'security_findings_critical', 'Security Findings', { thresholds: [['1', RED]] }),
        discoveredGraph(0, 2, 24, 'CPU %', 'ClassGuard: * CPU use', 'CPUPC'),
        discoveredGraph(24, 2, 24, 'Memory %', 'ClassGuard: * memory use', 'MEMPC'),
        discoveredGraph(48, 2, 24, 'Disk %', 'ClassGuard: * disk use', 'DSKPC'),
        discoveredGraph(0, 8, 36, 'Holds the Shared Address', 'ClassGuard: * holds the shared address', 'HOLDS'),
        discoveredGraph(36, 8, 36, 'Time Since Each Sync Worked', 'ClassGuard: Sync * time since it last worked', 'SYNCS'),
      ] },
    ],
  };
}

// ---------------------------------------------------------------------------
// Wall dashboard: a Zabbix dashboard of its own, for a screen on the wall.
// Zabbix imports these from 8.0. It points at one host by its host name.
// ---------------------------------------------------------------------------
const WALL = 'ClassGuard wall';
const SLATE = '1F3A5F';

// Everything is inside the tile, because Zabbix's own titles are too small to
// read from across a room.
const wallTile = (x, y, width, height, fields, thresholds = []) => ({
  type: 'item', ...place(x, y, width, height), hide_header: 'YES',
  fields: [...fields, ...thresholds.flatMap(([at, color], i) => [str(`thresholds.${i}.color`, color), str(`thresholds.${i}.threshold`, at)])],
});

// A label with the value large under it. The value needs pretty() for its commas
// and words, which only works in the description, so the label goes in as the
// unit of a value too small to see. The "!" stops Zabbix from adding K or M.
const wallValue = (x, y, width, height, key, label, { color, thresholds } = {}) => wallTile(x, y, width, height, [
  item('itemid.0', key),
  int('show.0', 1), str('description', pretty(key)), int('desc_v_pos', 1), int('desc_size', width > 12 ? 40 : 34), int('desc_bold', 1),
  int('show.1', 2), int('value_v_pos', 0), int('value_size', 1), int('decimal_size', 1), int('decimal_places', 0),
  str('units', `!${label}`), int('units_pos', 1), int('units_size', 16), int('units_bold', 0),
  ...(color ? [str('bg_color', color), str('value_color', color)] : []),
], thresholds);

// The same for a state. Zabbix shows no unit beside those, so both share the
// description and its size.
const wallState = (x, key, label, { thresholds, width = 11, text = `${label}\n${pretty(key)}` }) => wallTile(x, 0, width, 3, [
  item('itemid.0', key),
  int('show.0', 1), str('description', text), int('desc_v_pos', 1), int('desc_size', 22), int('desc_bold', 1),
], thresholds);

// The value as Zabbix writes it, for ages and anything that can be missing.
const wallPlain = (x, y, width, height, key, label, { thresholds, size = 34 }) => wallTile(x, y, width, height, [
  item('itemid.0', key),
  int('show.0', 1), str('description', label), int('desc_v_pos', 0), int('desc_size', 16),
  int('show.1', 2), int('value_v_pos', 1), int('value_size', size), int('decimal_places', 0),
], thresholds);

// dhcp and radius: whether the school uses them. Without one, other tiles take
// the place of its tiles. servers: how many there are now. More can join later
// and show up by themselves, only smaller.
function wallDashboard(host, { dhcp = true, radius = true, servers = 2 } = {}) {
  const hostField = { type: 'HOST', name: 'hostids.0', value: { host } };
  const count = { color: SLATE };
  const waiting = { color: SLATE, thresholds: [['1', AMBER]] };
  // source 1: every value. By itself Zabbix gives a narrow graph hourly averages.
  const lastDay = [int('source', 1), str('time_period.from', 'now-24h'), str('time_period.to', 'now')];
  // Zabbix's own titles are small, so a graph gets a title tile. Every tile needs
  // an item, and this one never shows its value.
  const title = (x, width, text) => wallTile(x, 6, width, 1, [
    item('itemid.0', 'servers_total'), int('show.0', 1), str('description', text), int('desc_v_pos', 1), int('desc_size', 62), int('desc_bold', 1),
  ]);
  const wallGraph = (x, width, text, lines, ref) => {
    const g = graph(x, 7, width, '', lines, ref);
    return [title(x, width, text), {
      ...g, height: '5', hide_header: 'YES',
      fields: [...g.fields.map(f => (f.value === '1m' ? { ...f, value: '10m' } : f)), ...lastDay],
    }];
  };
  // One number or one line for each server. The names are patterns, so a new
  // server shows up by itself.
  const USES = [['CPU Use', 'CPU', 'CPU'], ['Memory Use', 'memory', 'MEM'], ['Disk Use', 'disk', 'DSK']];
  const serverNumbers = (x, width, [, use, ref]) => ({
    type: 'honeycomb', ...place(x, 7, width, 5), hide_header: 'YES',
    fields: [
      str('reference', `${ref}H`), hostField, str('items.0', `ClassGuard: * ${use} on screen`),
      str('primary_label', `{{ITEM.NAME}.regrepl("^ClassGuard: (.*) ${use} on screen$","\\1")}`), int('primary_label_size_type', 1), int('primary_label_size', 25),
      int('secondary_label_type', 0), str('secondary_label', '{{ITEM.LASTVALUE}.regrepl("^-1$","Offline","^-2$","No Data","^([0-9]+)$","\\1 %")}'), int('secondary_label_size_type', 1), int('secondary_label_size', 34),
      ...[['-2', SLATE], ['-1', RED], ['0', GREEN], ['80', AMBER], ['90', RED]].flatMap(([at, color], i) => [str(`thresholds.${i}.color`, color), str(`thresholds.${i}.threshold`, at)]),
    ],
  });
  // Zabbix looks these hosts up by visible name, which can differ from the host
  // name this file is made for. Only this template has items with these names,
  // and on other hosts with the template they end in (copy).
  const serverLines = (x, width, [, use, ref], legend) => ({
    type: 'svggraph', ...place(x, 7, width, 5), hide_header: 'YES',
    fields: [
      str('reference', `${ref}G`), str('ds.0.hosts.0', '*'), str('ds.0.items.0', `ClassGuard: * ${use} use`), int('ds.0.color_palette', 0),
      int('ds.0.fill', 0), int('ds.0.width', 3), str('lefty_min', '0'), str('lefty_max', '100'), int('legend', legend), ...lastDay,
    ],
  });
  // With many servers the numbers need the whole spot to stay readable, so the
  // three graphs share a page of their own.
  const serverSlides = servers <= 4
    ? USES.map(use => [title(0, 44, use[0]), serverNumbers(0, 18, use), serverLines(18, 26, use, 1)])
    : [
      ...USES.map(use => [title(0, 44, use[0]), serverNumbers(0, 44, use)]),
      USES.flatMap((use, i) => [title([0, 15, 30][i], [15, 15, 14][i], use[0]), serverLines([0, 15, 30][i], [15, 15, 14][i], use, 0)]),
    ];
  // Zabbix can't change one tile by itself, but it can go through the pages of a
  // dashboard. These pages differ only in this spot, so only this spot changes.
  const slides = [
    [
      ...wallGraph(0, 26, 'DNS Queries', [['dns_queries_5m', BLUE, 'All'], ['dns_blocked_5m', ORANGE, 'Blocked'], ['dns_would_block_5m', YELLOW, 'Would Have Been Blocked']], 'DNSQ'),
      ...wallGraph(26, 18, 'Students Browsing', [['students_active_15m', GREEN, 'Students']], 'STUD'),
    ],
    ...serverSlides,
    ...(radius ? [wallGraph(0, 44, 'Wi-Fi Sign-Ins', [['radius_accepts_5m', BLUE, 'Accepted'], ['radius_rejects_5m', RED, 'Rejected']], 'WIFI')] : []),
  ];
  const widgets = [
    wallState(0, 'servers_status', 'Servers', { ...SERVERS, text: `Servers\n${SERVERS_TEXT}` }),
    wallState(11, 'dns_engine_up', 'DNS Filter', STATE),
    wallState(22, 'internet_up', 'Internet', STATE),
    wallState(33, 'internet_dns_up', 'Upstream DNS', STATE),
    dhcp ? wallState(44, 'dhcp_up', 'DHCP Server', STATE)
      : wallPlain(44, 0, 11, 3, 'certificate_days_left', 'Certificate Days Left', CERTIFICATE),
    wallState(55, 'passive_mode_would_block', 'Passive Mode', { ...MODE, width: 17, text: passive('Passive Mode ', 'Would Have\nBeen Blocked') }),
    wallValue(0, 3, 24, 3, 'students_active_15m', 'Students Browsing Now', count),
    wallValue(24, 3, 24, 3, 'dns_queries_24h', 'DNS Queries, 24 Hours', count),
    wallValue(48, 3, 24, 3, 'dns_blocked_24h', 'Blocked, 24 Hours', count),
    { type: 'problems', name: 'Open Problems', ...place(44, 6, 28, 6),
      fields: [str('reference', 'WPRBL'), hostField, ...OPEN_PROBLEMS] },
    wallValue(0, 12, 12, 3, 'lessons_active', 'Lessons Running', count),
    wallValue(12, 12, 12, 3, 'network_clients_online', 'Devices Online', count),
    dhcp ? wallValue(24, 12, 12, 3, 'dhcp_leases_active', 'DHCP Leases', count)
      : wallValue(24, 12, 12, 3, 'safety_alerts_new', 'Safety Alerts to Review', waiting),
    wallValue(36, 12, 12, 3, 'unblock_requests_pending', 'Unblock Requests', waiting),
    wallValue(48, 12, 12, 3, 'site_reviews_waiting', 'Sites to Review', waiting),
    wallPlain(60, 12, 12, 3, 'backup_age', 'Last Backup', { thresholds: [['0', GREEN], ['93600', RED]], size: 25 }),
  ];
  // The tiles above name the template's items. Here they belong to the host.
  const onHost = (f) => (f.type === 'ITEM' ? { ...f, value: { ...f.value, host } } : f);
  return {
    zabbix_export: {
      version: '8.0',
      dashboards: [{
        name: WALL, display_period: '10', auto_start: 'YES',
        pages: slides.map((slide, page) => ({
          // A reference is five letters and has to differ between pages.
          widgets: [...widgets, ...slide].map(w => ({ ...w, fields: w.fields.map(onHost).map(f => (f.name === 'reference' ? { ...f, value: `${f.value.slice(0, 4)}${'ABCDEF'[page]}` } : f)) })),
        })),
      }],
    },
  };
}

// url: fills in the school's own address on a download from ClassGuard.
function buildTemplate({ url = '' } = {}) {
  const items = [
    {
      uuid: uuid('item:master'),
      name: 'ClassGuard: system totals (raw)',
      type: 'HTTP_AGENT',
      key: MASTER,
      history: '0',
      value_type: 'TEXT',
      trends: '0',
      description: 'Everything below comes from this one request.',
      timeout: '30s',
      url: '{$CLASSGUARD.URL}/metrics/system',
      // Without this, a wrong address that answers with a web page looks like
      // "no data" with no error at all.
      preprocessing: [{
        type: 'MATCHES_REGEX', parameters: ['^\\{"version"'], error_handler: 'CUSTOM_ERROR',
        error_handler_params: 'This address did not answer with ClassGuard totals. Check {$CLASSGUARD.URL}, and use the address shown under Integrations > Zabbix in ClassGuard.',
      }],
      headers: [{ name: 'X-Metrics-Token', value: '{$CLASSGUARD.TOKEN}' }, { name: 'X-Zabbix-Host', value: '{HOST.HOST}' }],
      tags: [{ tag: 'component', value: 'raw' }],
    },
    systemItem('version', { name: 'version', text: true, trigger: {
      expression: 'last({item},#1)<>last({item},#2) and nodata({item},1h)=0', name: 'ClassGuard was updated', priority: 'INFO', manualClose: true } }, 'system'),
    systemItem('uptime', { name: 'running for', units: 'uptime', trigger: {
      expression: 'nodata({item},5m)=1', name: 'no answer for 5 minutes. Check {$CLASSGUARD.URL} and the metrics token', priority: 'HIGH', always: true } }, 'system'),
    systemItem('copy', { name: 'alarms come from another host', states: ['No', 'Yes'], missing: '0', // an older ClassGuard
      description: 'With this template on several hosts, ClassGuard has one of them raise the alarms.' }, 'system'),
    systemItem('sections_failed', { name: 'groups of totals that could not be read', trigger: {
      expression: 'min({item},10m)>0', name: 'some totals are missing. The ClassGuard API log says which', priority: 'WARNING' } }, 'system'),
    ...SECTIONS.flatMap(s => Object.entries(s.metrics).map(([key, m]) => systemItem(key, m, s.name))),
  ];
  return {
    zabbix_export: {
      version: '7.0',
      template_groups: [{ uuid: '2164445192024c40b55fefb13325d757', name: GROUP }],
      templates: [{
        uuid: uuid('template'),
        template: TEMPLATE,
        name: TEMPLATE,
        description: 'Totals for the whole ClassGuard system: filtering, DHCP, RADIUS, servers, syncs and backups. '
          + 'Add it to a host for the shared address and set {$CLASSGUARD.URL} and {$CLASSGUARD.TOKEN}. With it on several hosts, one raises the alarms. '
          + 'Holds no student names or browsing history. No Zabbix agent needed.',
        groups: [{ name: GROUP }],
        items,
        discovery_rules: Object.entries(LISTS).map(([list, def]) => discoveryRule(list, def)),
        macros: MACROS.map(([macro, value, description]) => (value === null
          ? { macro, type: 'SECRET_TEXT', description }
          : { macro, ...((macro === '{$CLASSGUARD.URL}' && url) || value ? { value: (macro === '{$CLASSGUARD.URL}' && url) || value } : {}), description })),
        dashboards: [dashboard()],
        valuemaps: allStates().map(([name, states]) => ({
          uuid: uuid(`valuemap:${name}`), name, mappings: states.map((newvalue, value) => ({ value: String(value), newvalue })),
        })),
      }],
    },
  };
}

// Enough YAML for this file: maps, lists and quoted strings.
function toYaml(value, indent = '') {
  const inner = `${indent}  `;
  const child = (v) => (v !== null && typeof v === 'object' ? `\n${toYaml(v, inner)}` : ` ${JSON.stringify(v)}`);
  if (Array.isArray(value)) {
    return value.map(v => (typeof v === 'object' ? `${indent}- ${toYaml(v, inner).trimStart()}` : `${indent}- ${JSON.stringify(v)}`)).join('\n');
  }
  return Object.entries(value).map(([k, v]) => `${indent}${k}:${child(v)}`).join('\n');
}

const templateYaml = (options) =>
  `# Generated from backend/src/services/systemMetrics.js. Don't edit by hand:\n# run \`npm run zabbix-template\` in backend/ instead.\n${toYaml(buildTemplate(options))}\n`;

const wallYaml = (host, options) => `${toYaml(wallDashboard(host, options))}\n`;

module.exports = { TEMPLATE, WALL, buildTemplate, templateYaml, wallDashboard, wallYaml };
