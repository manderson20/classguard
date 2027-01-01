// Names in ClassGuard are written in Title Case: headings, buttons, field
// labels, column headings and short choices. Text that reads as a sentence
// stays a sentence. This rule catches new names in the wrong style.
const TAGS  = new Set(['h1', 'h2', 'h3', 'h4', 'th', 'label', 'button', 'option', 'legend', 'summary', 'Title']);
const SMALL = new Set('a an the and or but nor for yet of in on to by at as from with per via vs off up into onto over'.split(' '));
// Written in lowercase by their makers, or units.
const KEEP  = new Set(['macOS', 'iOS', 'iPadOS', 'tvOS', 'nginx', 'keepalived', 'chrony', 'phpIPAM', 'https', 'bps', 'hr', 'min', 'd', 'h', 's']);
// Read as an answer or a message, not as a name.
const SENTENCE = new Set(['When I end it', 'at the same time', 'You have no other class', "You don't have access to this page", 'Focus students on this session']);

const nameOf = el => el.openingElement.name.name || el.openingElement.name.property?.name;

export function wrongWords(text) {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!/[A-Za-z]{2}/.test(t) || SENTENCE.has(t)) return [];
  // A sentence: ends like one, holds a comma, is long, or says "can't".
  if (/[.?!]$|[.?!] |, |\b(No|isn't|doesn't|didn't|couldn't|can't|has|is|are)\b/.test(t) || t.split(' ').length > 8) return [];
  const words = t.split(' ');
  return words.filter((w, i) => /^[("“]?[a-z]+(-[a-z]+)*[)"”:…]*$/.test(w)
    && !KEEP.has(w.replace(/\W/g, ''))
    && (i === 0 || i === words.length - 1 || !SMALL.has(w.replace(/[^a-z]/g, ''))));
}

// The fixed texts a child can show. Null when part of it is filled in, since
// a word beside a value ("3 joined") isn't a name.
function texts(node) {
  switch (node?.type) {
    case 'JSXText': return [node];
    case 'Literal': return typeof node.value === 'string' ? [node] : [];
    case 'JSXExpressionContainer': return texts(node.expression);
    case 'ConditionalExpression': return [...texts(node.consequent), ...texts(node.alternate)];
    default: return [];
  }
}

export default {
  meta: { type: 'suggestion', schema: [], messages: { style: 'Write names in Title Case: "{{words}}" in "{{text}}".' } },
  create: context => ({
    JSXElement(node) {
      if (!TAGS.has(nameOf(node))) return;
      const shown = node.children.filter(c => c.type !== 'JSXText' || c.value.trim());
      // Only when one fixed text is all there is.
      const only = shown.filter(c => c.type !== 'JSXElement');
      if (only.length !== 1) return;
      for (const t of texts(only[0])) {
        const words = wrongWords(t.value);
        if (words.length) context.report({ node: t, messageId: 'style', data: { words: words.join(', '), text: t.value.replace(/\s+/g, ' ').trim() } });
      }
    },
  }),
};
