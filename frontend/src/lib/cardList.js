// A pasted list of terms and meanings, one card in each line. A spreadsheet puts a
// tab between two cells. In other lists it is the first colon, semicolon, equals
// sign or dash with a space after it, or else the first comma.
const BETWEEN = [/\t+/, /\s*[;=]\s*/, /:\s+/, /\s+[-–—]+\s+/, /,\s*/];

export default function readList(text) {
  const lines = String(text).split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  // What most lines have is what separates them, so that a comma in a meaning stays there
  const by = BETWEEN.find(b => lines.filter(l => b.test(l)).length * 2 > lines.length);
  return lines.map(line => {
    const at = by && line.match(by);
    return at ? { term: line.slice(0, at.index).trim(), meaning: line.slice(at.index + at[0].length).replace(/\t+/g, ' ').trim() } : { term: line, meaning: '' };
  }).filter(c => c.term || c.meaning);
}
