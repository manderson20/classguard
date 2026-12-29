// Reads an exported list of websites (CSV, tab- or semicolon-separated, or one
// site per line) from any filtering product. Runs in the browser, so columns
// that aren't picked never leave the person's computer.
// Tested by backend/test/siteListImport.test.js.

// Text from a file's bytes. Excel's "Unicode text" is UTF-16.
export function decodeFile(buffer) {
  const b = new Uint8Array(buffer);
  const encoding = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
  return new TextDecoder(encoding).decode(b);
}

function parseWith(text, delimiter) {
  const rows = [];
  let row = [], cell = '', quoted = false;
  const endCell = () => { row.push(cell.trim()); cell = ''; };
  const endRow  = () => { endCell(); if (row.some(Boolean)) rows.push(row); row = []; };
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (c === delimiter) endCell();
    else if (c === '\n') endRow();
    else if (c !== '\r') cell += c;
  }
  endRow();
  return rows;
}

// All rows, using whichever separator splits the first lines most evenly.
export function parseTable(text) {
  const sample = text.split('\n').slice(0, 50).join('\n');
  let best = { delimiter: ',', score: 0 };
  for (const delimiter of [',', '\t', ';', '|']) {
    const widths = parseWith(sample, delimiter).map(r => r.length);
    const common = Math.max(0, ...widths.filter(w => w > 1).map(w => widths.filter(x => x === w).length));
    if (common > best.score) best = { delimiter, score: common };
  }
  return parseWith(text, best.delimiter);
}

const SITE = /^(\*\.)?([a-z][a-z0-9+.-]*:\/\/)?([a-z0-9_-]+\.)+[a-z][a-z0-9-]+\.?(:\d+)?([/?#].*)?$/i;
const NUMBER = /^\d[\d,. ]*$/;
export const toCount = v => Number(String(v ?? '').replace(/\.\d{1,2}$/, '').replace(/[^\d]/g, '')) || 0;

// Which row holds the column names, or -1. Some exports put a title or date
// range above it, so it's the first row as full as the first one with a site.
export function findHeaderRow(table) {
  const filled = r => r.filter(Boolean).length;
  const firstSite = table.findIndex(r => r.some(c => SITE.test(c)));
  if (firstSite < 1) return firstSite === 0 ? -1 : 0;
  const row = table.slice(0, Math.min(firstSite, 20)).findIndex(r => filled(r) >= filled(table[firstSite]));
  return row >= 0 ? row : firstSite <= 20 ? firstSite - 1 : -1;
}

// Guesses which column is which, below the given header row.
// Returns { headers, rows, site, count, category }, with -1 for "none".
export function detectColumns(table, headerRow = findHeaderRow(table)) {
  const width = Math.max(0, ...table.slice(0, 200).map(r => r.length));
  const columns = [...Array(width).keys()];
  const above = table[headerRow] || null;
  const rows = table.slice(headerRow + 1);
  const headers = columns.map(i => above?.[i] || `Column ${i + 1}`);

  const sample = rows.slice(0, 200);
  const share = (i, re) => sample.filter(r => re.test(r[i] || '')).length / (sample.length || 1);
  const named = re => i => (above && re.test(above[i] || '') ? 1 : 0);
  const best = (score, min) => columns.map(i => [score(i), i]).filter(([s]) => s >= min).sort((a, b) => b[0] - a[0] || a[1] - b[1])[0]?.[1] ?? -1;

  const siteName = named(/url|domain|site|host|address|destination/i);
  const site = best(i => (share(i, SITE) >= 0.3 ? share(i, SITE) + siteName(i) : 0), 0.3);
  const countName = named(/block|count|hits|visits|requests|total|attempts|views/i);
  const count = best(i => (i !== site && share(i, NUMBER) >= 0.8 ? countName(i) : 0), 1);
  const category = best(i => (i !== site && i !== count ? named(/categor|classification/i)(i) : 0), 1);
  return { headers, rows, site, count, category };
}

const words = s => s.toLowerCase().split(/[^a-z]+/).filter(w => w.length > 2);
const SYNONYMS = {
  pornography: 'adult', porn: 'adult', sexual: 'adult', games: 'gaming', game: 'gaming', proxies: 'proxy_vpn', anonymizers: 'proxy_vpn',
  movies: 'streaming', music: 'music_sound', video: 'streaming', memes: 'images_memes', cheating: 'homework_answers', homework: 'homework_answers', chat: 'messaging', email: 'messaging',
  advertising: 'ads_tracking', advertisements: 'ads_tracking', ads: 'ads_tracking', alcohol: 'drugs_alcohol', tobacco: 'drugs_alcohol',
  ecommerce: 'shopping', artificial: 'ai_tools', chatbots: 'ai_tools', hacking: 'malware', sport: 'sports',
};
// The ClassGuard category that best matches another product's category name.
export function matchCategory(name, categories) {
  const w = words(name);
  if (!w.length) return '';
  const has = slug => categories.some(c => c.slug === slug);
  const scored = categories.map(c => {
    const own = new Set([...words(c.name), ...words(c.slug)]);
    return [w.filter(x => own.has(x)).length, c.slug];
  }).sort((a, b) => b[0] - a[0]);
  if (scored[0]?.[0] > 0) return scored[0][1];
  return w.map(x => SYNONYMS[x]).find(s => s && has(s)) || '';
}
