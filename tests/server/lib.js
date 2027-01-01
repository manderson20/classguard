import { execFileSync } from 'node:child_process';
import { Resolver } from 'node:dns/promises';

export const { BASE, DNS_IP } = process.env;
export const PASSWORD = 'server-test-password';
export const ADMIN = 'admin@school.test';
export const TEACHER = 'teacher@school.test';
export const INTERNET = '198.51.100.7'; // what internet-dns.js answers

export const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
export const sql = query => execFileSync('docker',
  ['exec', '-i', 'classguard-postgres', 'psql', '-XqtA', '-v', 'ON_ERROR_STOP=1', '-U', 'classguard', 'classguard'],
  { input: query, encoding: 'utf8' }).trim();

export async function api(method, path, token, body) {
  const res = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: { ...(token && { authorization: `Bearer ${token}` }), ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${(await res.text()).slice(0, 300)}`);
  return res.json();
}
export const signIn = async email => (await api('POST', '/auth/login', null, { email, password: PASSWORD })).token;

const resolver = new Resolver({ timeout: 4000, tries: 2 });
resolver.setServers([DNS_IP]);
export const lookUp = name => resolver.resolve4(name).then(list => list.join(), err => err.code);

// Prints each check (to stderr, as run.sh keeps what goes to stdout), and ends with a failure if any of them failed.
let failures = 0;
export function check(name, passed, detail = '') {
  if (!passed) failures++;
  console.error(`${passed ? 'ok     ' : 'NOT OK '} ${name}${detail === '' ? '' : ` (${detail})`}`);
}
export function finish() {
  console.error(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
}
