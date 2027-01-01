// Shared by My Filters, School Filters and the Start Class window.
const FILE_MARK = 'classguard_filters';
const SAVED = ['name', 'description', 'kind', 'allowed_domains', 'blocked_domains', 'blocked_categories', 'open_urls', 'max_tabs', 'mac_apps'];

export const EMPTY = { name: '', description: '', kind: 'allow', allowed_domains: [], blocked_domains: [], blocked_categories: [], open_urls: [], max_tabs: null, mac_apps: [] };

export const many = (n, one, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

// "https://www.Site.org/page" typed as a website to allow: "site.org"
export const toSite = text => text.trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^\*\./, '').replace(/^www\.(?=.*\.)/, '').replace(/[/?#].*$/, '');
export const toPage = (text) => {
  const address = text.trim();
  try { return new URL(/^[a-z]+:\/\//i.test(address) ? address : `https://${address}`).href; } catch { return address; }
};
// "https://www.site.org/page" as people say it: "site.org/page"
export const shortPage = url => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

// What a class in session is limited to, in a few words.
export function lessonSummary(lesson) {
  if (!lesson || lesson.restriction_mode === 'monitor') return 'School filtering only';
  if (lesson.filter_name) return lesson.filter_name;
  const block = lesson.restriction_mode === 'block';
  const sites = (block ? lesson.blocked_domains : lesson.allowed_domains) || [];
  const more = sites.length > 3 ? ` and ${sites.length - 3} more` : '';
  if (sites.length) return `${block ? 'Blocks' : 'Allows only'} ${sites.slice(0, 3).join(', ')}${more}`;
  return block ? 'School filtering, with extra limits' : 'Every website is blocked';
}

// "Only 6 websites are allowed. Opens usgs.gov for everyone."
export function filterInWords(f) {
  const blocks = [many(f.blocked_domains.length, 'website'), many(f.blocked_categories.length, 'category', 'categories')].filter(t => !t.startsWith('0 '));
  return [
    f.kind === 'allow' ? `Only ${many(f.allowed_domains.length, 'website')} ${f.allowed_domains.length === 1 ? 'is' : 'are'} allowed.`
      : blocks.length ? `Blocks ${blocks.join(' and ')}.` : null,
    f.open_urls.length ? `Opens ${f.open_urls.length === 1 ? shortPage(f.open_urls[0]) : many(f.open_urls.length, 'website')} for everyone.` : null,
    f.max_tabs ? `${many(f.max_tabs, 'tab')} at most.` : null,
    f.mac_apps.length ? `Blocks ${many(f.mac_apps.length, 'Mac app')}.` : null,
  ].filter(Boolean).join(' ');
}

export function exportFilters(filters, filename) {
  const data = { [FILE_MARK]: 1, filters: filters.map(f => Object.fromEntries(SAVED.map(k => [k, f[k]]))) };
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = `${filename.replace(/[^\w -]+/g, '').trim() || 'filter'}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readFilterFile(file) {
  let data = null;
  if (file.size < 5_000_000) { try { data = JSON.parse(await file.text()); } catch { /* below */ } }
  if (!data?.[FILE_MARK] || !Array.isArray(data.filters)) throw new Error('That file isn’t a ClassGuard filter export. Choose one made with Export on this page.');
  return data.filters;
}
