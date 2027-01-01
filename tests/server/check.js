// check.js before|after <version> [extension version]. See run.sh.
import { setTimeout as sleep } from 'node:timers/promises';
import { api, sql, docker, signIn, lookUp, check, finish, ADMIN, TEACHER, BASE, DNS_IP, INTERNET } from './lib.js';

const [, , when, version, extensionVersion] = process.argv;
const old = when === 'after' ? JSON.parse(process.env.BEFORE) : null;

// --- Servers ---
check(`the API runs ${version}`, docker('exec', 'classguard-api', 'node', '-p', 'require("./package.json").version') === version);
const broken = () => docker('ps', '-a', '--filter', 'name=^classguard-', '--format', '{{.Names}}: {{.Status}}').split('\n')
  .filter(line => /Restarting|unhealthy|health: starting|Exited \([^0]/.test(line));
for (let i = 0; i < 30 && broken().length; i++) await sleep(1000);
check('every container runs', !broken().length, broken().join(', '));

// --- Sign-in and data ---
const tokens = {};
for (const email of [ADMIN, TEACHER]) {
  tokens[email] = await signIn(email).catch(err => check(`${email} signs in`, false, err.message));
  if (tokens[email]) check(`${email} signs in`, true);
  if (old) check(`${email} is still signed in from before`, await api('GET', '/auth/me', old.tokens[email]).then(() => true, () => false));
}

const tables = sql(`SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind IN ('r', 'p')`).split('\n');
const rows = Object.fromEntries(sql(tables.map(t => `SELECT '${t} ' || count(*) FROM "${t}"`).join(' UNION ALL '))
  .split('\n').map(line => line.split(' ')).map(([table, count]) => [table, Number(count)]));
if (old) {
  // 0.58.1 takes two permissions that no longer exist away from the Admin role (migration 245).
  const meant = version === '0.58.1' ? { custom_role_permissions: 2 } : {};
  const lost = Object.entries(old.rows).filter(([table, count]) => !(rows[table] >= count - (meant[table] || 0))).map(([table, count]) => `${table}: ${count}, now ${rows[table] ?? 'gone'}`);
  check('no table lost rows', !lost.length, lost.join(', '));
}

// --- DNS ---
for (const [name, want] of [
  ['blocked-site.example', DNS_IP],
  ['allowed-site.example', INTERNET],
  [`new-${Date.now()}.example`, INTERNET], // not in the DNS cache
  ['printer.school.test', '10.1.2.3'],
]) {
  const got = await lookUp(name);
  check(`DNS answers ${name.replace(/\d{6,}/, 'site')}`, got === want, got === want ? '' : `got ${got} instead of ${want}`);
}
const blockPage = docker('exec', 'classguard-frontend', 'wget', '-qO-', '--header', 'Host: blocked-site.example', 'http://127.0.0.1/');
check('a blocked site shows the block page', /blocked/i.test(blockPage));

// --- DHCP. It forgets its networks when it restarts, and ClassGuard sends them again. ---
if (old) {
  docker('restart', 'classguard-kea');
  const loaded = () => {
    try {
      const reply = docker('exec', 'classguard-kea', 'curl', '-s', '-H', 'Content-Type: application/json',
        '-d', '{"command":"config-get","service":["dhcp4"]}', 'http://localhost:8000');
      return JSON.parse(reply)[0].arguments.Dhcp4.subnet4;
    } catch { return []; }
  };
  for (let i = 0; i < 60 && !loaded().length; i++) await sleep(1000);
  const [subnet] = loaded();
  check('DHCP has its networks again after a restart', !!subnet);
  const option = name => subnet?.['option-data'].find(o => o.name === name)?.data;
  check('DHCP hands out this server for DNS and for renewals', option('domain-name-servers') === DNS_IP && option('dhcp-server-identifier') === DNS_IP,
    `${option('domain-name-servers')}, ${option('dhcp-server-identifier')}`);
}

// --- Chrome extension. The builder looks for changes once a minute. ---
const download = async file => { const res = await fetch(`${BASE}/downloads/${file}`); return res.ok ? Buffer.from(await res.arrayBuffer()) : null; };
const offered = async () => (await download('update.xml'))?.toString().match(/<updatecheck[^>]* version='([^']+)'/)?.[1];
let found;
for (let i = 0; i < 120; i++) {
  found = await offered();
  if (extensionVersion ? found === extensionVersion : found) break;
  await sleep(1000);
}
check('the Chrome extension is offered', extensionVersion ? found === extensionVersion : !!found, found ?? 'nothing');
check('the Chrome extension downloads', (await download('classguard-extension.crx'))?.toString('latin1', 0, 4) === 'Cr24');
const extensionId = (await download('extension-id.txt'))?.toString().trim();
if (old) check('the Chrome extension kept its ID', extensionId === old.extensionId);

if (when === 'before') console.log(JSON.stringify({ tokens, rows, extensionId }));
finish();
