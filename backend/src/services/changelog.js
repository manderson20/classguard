// The release notes an update brings: every version in CHANGELOG.md that is
// newer than the installed one, up to the one offered, newest first.
const { isNewer } = require('./updateChannel');

const HEADING = /^## \[(\d+\.\d+\.\d+(?:-dev\.\d+)?)\](?: - (\d{4}-\d{2}-\d{2}))?/;

const plain = (markdown) => markdown
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|`/g, '')
  .replace(/\s+/g, ' ')
  .trim();

// One line about a version: its opening text, or else its first item.
function summarize(notes) {
  const intro = notes.split(/^#/m)[0];
  if (intro.trim() && !/^[-*] /.test(intro)) return plain(intro.split(/\n\s*\n/)[0]);
  const item = notes.match(/^[-*] ([^]*?)(?=\n\s*\n|\n\s*[-*] |\n#|$(?![^]))/m);
  return item ? plain(item[1]) : '';
}

function between(changelog, installed, offered) {
  return changelog.split(/^(?=## )/m).flatMap(section => {
    const [, version, date] = section.match(HEADING) || [];
    if (!version || !isNewer(version, installed) || isNewer(version, offered)) return [];
    const notes = section.slice(section.indexOf('\n') + 1).replace(/^---\s*$/gm, '').trim();
    return [{ version, date: date || null, summary: summarize(notes), notes }];
  }).sort((a, b) => (isNewer(a.version, b.version) ? -1 : 1));
}

module.exports = { between };
