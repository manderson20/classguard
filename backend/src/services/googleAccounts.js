// The per-policy limit on which Google accounts can be used on Google's sites.
const { query } = require('../db');
const { isValidDomain } = require('./goguardianImport');

const MAX_DOMAINS = 50;
// Anyone can make one of these, so listing them would undo the limit.
const CONSUMER_DOMAINS = ['gmail.com', 'googlemail.com'];

const emailDomain = email => String(email || '').toLowerCase().split('@')[1] || null;

// Accepts what people paste: "@School.org", "school.org", repeats.
function parseAccountDomains(raw) {
  if (!Array.isArray(raw)) return { error: 'google_account_domains must be a list' };
  const domains = [...new Set(raw.map(d => String(d ?? '').trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
  if (domains.length > MAX_DOMAINS) return { error: `Add up to ${MAX_DOMAINS} domains` };
  for (const d of domains) {
    if (CONSUMER_DOMAINS.includes(d)) return { error: `${d} is for personal accounts, so it can't be a school domain` };
    if (!isValidDomain(d)) return { error: `"${d.slice(0, 100)}" isn't a domain. Use the part after the @, such as school.org` };
  }
  return { domains };
}

// The policy's domains plus the student's own, so a domain missing from the
// list can never lock a student out of their own school account.
function accountDomainsFor(domains, email) {
  const own = emailDomain(email);
  const add = own && isValidDomain(own) && !CONSUMER_DOMAINS.includes(own) ? [own] : [];
  return [...new Set([...(domains || []), ...add])];
}

// [{ domain, students }], most students first.
async function schoolDomains() {
  const [people, settings] = await Promise.all([
    query(`SELECT lower(split_part(email, '@', 2)) AS domain,
                  COUNT(*) FILTER (WHERE role = 'student')::int AS students
           FROM users WHERE email LIKE '%@%' GROUP BY 1`),
    query(`SELECT value FROM settings WHERE key IN ('google_workspace_domain', 'ldap_google_domain')`),
  ]);
  const found = new Map(people.rows.map(r => [r.domain, r.students]));
  for (const { value } of settings.rows) {
    for (const d of String(value || '').toLowerCase().split(/[\s,;]+/).map(s => s.replace(/^@/, ''))) {
      if (!found.has(d)) found.set(d, 0);
    }
  }
  return [...found]
    .filter(([d]) => isValidDomain(d) && !CONSUMER_DOMAINS.includes(d))
    .map(([domain, students]) => ({ domain, students }))
    .sort((a, b) => b.students - a.students || a.domain.localeCompare(b.domain));
}

module.exports = { parseAccountDomains, accountDomainsFor, schoolDomains };
