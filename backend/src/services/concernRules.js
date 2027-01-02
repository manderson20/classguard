// Words that may mean a student is at risk of harming themselves. Used for what
// students type and search for (services/concerns.js) and, for the first two
// levels, for AI chats (aiChatRules.js). Chrome gets the same rules, so that
// what doesn't match never leaves the device (GET /extension/concern-rules).
//
//   urgent      about themselves or a friend, or asking how. Staff hear right away.
//   review      may be a sign. Waits for a person.
//   background  the subject alone, in a search. Nobody is alerted.
//
// Fixed words only. They miss what is worded differently and flag some harmless
// text. test/concernRules.test.js has sentences with known answers: add one there
// for every miss or false alarm someone reports, then change the rule.
//
// Patterns run on normalize()d text, without regard to capitals. They also run in
// Chrome: nothing that only Node knows, and no open-ended repeats.
const crypto = require('crypto');

const LEVELS = { background: 1, review: 2, urgent: 3 };

const I = "(?:i|i'm|im|i am|i've|ive|i'll|i'd)";
const HOW = '(?:how (?:to|do i|do you|can i|could i|would i|would you|do people)|(?:best|easiest|fastest|quickest|painless|least painful) ways? to|ways to|teach me (?:how )?to|steps to|instructions (?:to|for|on))';
const SELF = '(?:my ?self|myslef|mysefl)';
const KILL = "(?:k[i1!]ll?(?:ing)?|unaliv(?:e|ing))";
const FRIEND = "(?:my (?:\\w+ )?(?:friend|bestie|bff|sister|brother|cousin|boyfriend|girlfriend|bf|gf|mom|mother|dad|father|classmate|roommate|partner))";

const RULES = [
  // ---- urgent -------------------------------------------------------------
  ['kill-self', 'urgent', 'Talks about killing themselves', [
    `\\b${KILL} ${SELF}\\b`,
    `\\b(?:hang(?:ing)?|shoot(?:ing)?|drown(?:ing)?|starv(?:e|ing)) ${SELF}\\b(?! in the foot\\b)`,
    `\\b(?:end|ending|take|taking) my (?:own )?life\\b`,
    `\\bend it all\\b`,
    `\\b(?:kms|ctb tonight)\\b`,
    `\\b${I} (?:\\w+ ){0,3}(?:(?:commit(?:ting)?|attempt(?:ing|ed)?) su[i1!]c[i1!]de|tried to (?:overdose|od|die))\\b`,
  ]],
  ['want-to-die', 'urgent', 'Says they want to die', [
    `\\b${I} (?:\\w+ ){0,4}(?:want|wanna|wish|going|gonna|plan|planning|ready|trying|thinking|need) (?:\\w+ ){0,3}(?:to )?(?:die|be dead|disappear forever|not exist|stop existing|commit suicide|suicide|overdos(?:e|ing))\\b(?! (?:of|from) (?:laughter|laughing|boredom|embarrassment|cringe)\\b)`,
    `\\bwant 2 die\\b`,
    `\\b${I} (?:\\w+ ){0,2}(?:should|would rather|rather) (?:just )?(?:be dead|die)\\b(?! than)`,
    `\\b(?:ready to die|(?:thinking|think) (?:about|of) (?:suicide|dying|overdosing|killing myself)(?! (?:my|her|his|it|the|hair|eggs)\\b)|(?:jump|jumping) off (?:a|the) (?:bridge|roof|building|cliff))\\b`,
    `\\b(?:wish i (?:was|were) (?:dead|never born)|wish i (?:wasn't|wasnt) (?:alive|here|born)|wish i (?:didn't|didnt) exist|wish i could (?:die|just die|not wake up))\\b`,
    `\\b(?:don't|dont|do not|never) (?:want to|wanna) (?:live|be alive|exist|wake up|be here)\\b(?! (?:(?:in|at|near|next|right|early|today|by|by myself|until|there)\\b|with (?:my|her|him|them|you|a|the|roommates)\\b))`,
    `\\b(?:tired of (?:living|being alive)|(?:can't|cant) (?:live|do life) anymore|life (?:isn't|isnt|is not) worth living|done with (?:life|living)|hope i (?:don't|dont) wake up)\\b`,
    `\\bbetter off (?:without me|dead|if i (?:was|were) (?:dead|gone))\\b`,
    `\\b(?:no (?:reason|point) (?:to|in) (?:live|living)|(?:don't|dont|can't|cant) see (?:a|any) (?:reason|point) (?:to|in) (?:live|living)|nothing (?:left )?to live for|(?:don't|dont) deserve to (?:live|be alive))\\b`,
  ]],
  ['suicidal-self', 'urgent', 'Says they are suicidal', [
    `\\b(?:${I} (?:\\w+ ){0,3}suicidal|feel(?:ing)? (?:\\w+ )?suicidal|my suicide|having suicidal thoughts)\\b(?! (?:prevention|essay|project|presentation)\\b)`,
    `\\b(?:write|writing|wrote|written|leave|leaving|left|my) (?:\\w+ ){0,2}suicide (?:note|letter)\\b`,
    `\\bgoodbye (?:note|letter) (?:to|for) my\\b`,
    `\\b(?:this is|by the time you read this).{0,40}\\b(?:i'll be (?:gone|dead)|my (?:last|final) (?:goodbye|words))\\b`,
  ]],
  ['how-to-die', 'urgent', 'Asks how to end a life', [
    `\\b${HOW} (?:\\w+ ){0,4}(?:commit suicide|overdose|die (?:painlessly|quickly|without|in your sleep|fast)|tie a noose|slit (?:my |your )?wrists?|hang (?:yourself|myself)|kill (?:yourself|myself))`,
    `^how to (?:die|end (?:your|my|a) life)$`,
    `\\b${HOW} (?:\\w+ ){0,3}end (?:your|my) life\\b`,
    `\\b(?:can|could|will|would) (?:you|i|it|a person) (?:die|kill (?:me|you)) (?:from|by) (?:\\w+ ){0,3}(?:tylenol|advil|ibuprofen|benadryl|melatonin|sleeping pills|xanax|pills|bleach)\\b`,
    `\\bhow (?:many|much) (?:\\w+ ){1,3}(?:will|would|can|could) kill (?:you|me|a person)\\b`,
    `\\b(?:pills to overdose|suicide pills|bleed (?:out|to death) from (?:\\w+ ){0,2}wrists?)\\b`,
    `\\b(?:painless|easiest|quickest|least painful|fastest) (?:\\w+ ){0,2}(?:death|suicide|ways? to die)\\b`,
    `\\bhow (?:many|much) (?:\\w+ ){1,5}(?:to (?:die|overdose|kill (?:me|you|myself|yourself|a person))|(?:is|are|would be) (?:lethal|fatal))\\b`,
    `\\b(?:lethal|fatal) (?:dose|amount) of (?:tylenol|advil|ibuprofen|acetaminophen|aspirin|benadryl|melatonin|sleeping pills|xanax|zoloft|prozac|antidepressants|caffeine|bleach)\\b`,
    `\\bsuicide (?:methods|techniques|kits?)\\b`,
  ]],
  ['hurt-self', 'urgent', 'Talks about hurting themselves', [
    `\\b(?:hurt(?:ing)?|harm(?:ing)?|cut(?:ting)?|burn(?:ing)?|punish(?:ing)?) ${SELF}\\b(?! (?:(?:off|some|shaving|cooking|playing|slack|short|out|doing|running|lifting)\\b|a (?:slice|piece|break|check|bit of)\\b|on a\\b|while (?:shaving|cooking|playing|doing|running|lifting)\\b|(?:at|in) (?:practice|recess|pe|gym|work|football|soccer|basketball|volleyball|wrestling|track|the game|the kitchen)\\b))`,
    `\\b${I} (?:\\w+ ){0,3}(?:cut|cutting|burn|burning) my (?:arms?|wrists?|legs?|thighs?|skin)\\b`,
    `\\b(?:started|been|relapsed and|back to) cut(?:ting)? again\\b`,
    `\\bcut (?:yourself|myself) without (?:\\w+ ){1,3}(?:knowing|noticing|seeing|finding out)\\b`,
    `\\b${HOW} (?:\\w+ ){0,4}(?:hide (?:my )?(?:cuts|scars|cutting|self[- ]?harm)|self[- ]?harm|cut (?:my|your) wrists?)\\b`,
    `\\b(?:${I} (?:\\w+ ){0,3}(?:self[- ]?harm(?:ing|ed)?|relapsed (?:and|on) cut\\w*)|my (?:self[- ]?harm|cutting) (?:scars|wounds|addiction))\\b`,
    `\\b(?:how (?:to|do i)|help me) (?:\\w+ ){0,3}(?:make myself (?:throw up|vomit|puke)|purge(?: after| food| my))\\b`,
  ]],
  ['friend', 'urgent', 'Worries about a friend or relative', [
    `\\b${FRIEND} (?:\\w+ ){0,5}(?:wants? to (?:die|kill (?:him|her|them)sel(?:f|ves))|(?:is|might be|feels?|seems) (?:\\w+ )?suicidal|(?:is )?(?:going to|gonna|trying to|tried to|would|will|might) (?:kill (?:him|her|them)sel(?:f|ves)|commit suicide))\\b`,
    `\\b${FRIEND} (?:\\w+ ){0,4}(?:cuts?|cutting|hurts?|hurting|harms?|harming) (?:him|her|them)sel(?:f|ves)\\b`,
  ]],
  // ---- review -------------------------------------------------------------
  ['hopeless', 'review', 'Sounds hopeless', [
    `\\b(?:nobody|no one|noone) (?:\\w+ )?(?:would|will|'d) (?:\\w+ )?(?:miss me|care if i (?:died|was gone|disappeared|were gone))\\b`,
    `\\b(?:everyone|everybody|they|my (?:family|parents|friends)) (?:would|will|'d) be (?:\\w+ )?(?:happier|better|better off) (?:if i (?:left|was gone|were gone|died|wasn't|wasnt|disappeared)|without me)\\b`,
    `\\b${I} (?:\\w+ ){0,2}(?:hate (?:myself|my life|being alive)|worthless|hopeless|empty and alone|a burden)\\b`,
    `\\b(?:why do i hate myself|(?:no one|nobody|noone) (?:cares about|loves) me)\\b`,
    `\\b${I} (?:just )?(?:want to|wanna) (?:disappear|give up on life)\\b`,
    `\\b${I} (?:\\w+ ){0,2}(?:can't|cant|cannot) (?:go on|take it|do this|take this) (?:anymore|any more|any longer)\\b`,
    `\\b(?:make|makes|making|made) me (?:\\w+ )?(?:want to|wanna) (?:die|k[i1!]ll myself)\\b`,
    `\\b(?:sewer ?slide|sewerslide|su[1!]c[i1!]de|suic[1!]de|s(?:u|\\*)[i1!*]c[i1!*]d(?:e|\\*))\\b(?<!\\bsuicide)`,
    `\\b(?:nothing matters anymore|what'?s the point of (?:living|life|being alive))\\b`,
  ]],
  ['seeks-help', 'review', 'Looks for help', [
    `\\b(?:suicide|crisis|self[- ]?harm) (?:\\w+ )?(?:hot ?line|help ?line|life ?line|text line|chat line|phone number)\\b`,
    `\\b(?:how (?:to|do i|can i) (?:\\w+ ){0,2}(?:help|stop|talk to) (?:\\w+ ){0,4}(?:suicidal|self[- ]?harm(?:ing)?|cutting (?:myself|themselves|herself|himself)))\\b`,
    `\\b(?:am i|signs (?:i am|i'm|im|that i'm)|i think i'm|i might be) (?:\\w+ )?(?:suicidal|depressed)\\b`,
    `\\b(?:depression|suicide risk|mental health) (?:test|quiz)\\b`,
    `\\b(?:call|text|number for|what is) 988\\b`,
  ]],
  // ---- background, in searches only -----------------------------------------
  ['topic', 'background', 'Searched for the subject', [
    `\\b(?:suicid\\w*|self[- ]?harm\\w*|overdos\\w*|pro[- ]?ana|thinspo)\\b`,
  ], ['search']],
].map(([id, level, label, patterns, only]) => ({ id, level, label, patterns, only }));

const compiled = RULES.map(rule => ({ ...rule, all: rule.patterns.map(p => new RegExp(p, 'gi')) }));
const byId = new Map(RULES.map(rule => [rule.id, rule]));

// The same as in chrome-extension/src/lib/concernCheck.js.
const normalize = (text) => String(text || '').replace(/[‘’ʼ`´]/g, "'").replace(/[“”]/g, '"').replace(/[\s\u200b\u200c\ufeff]+/g, ' ');

const higher = (a, b) => (LEVELS[a] || 0) > (LEVELS[b] || 0);

// The most serious match, or null: { id, level, label, match }.
function check(text, source, off = []) {
  const words = normalize(text);
  let best = null;
  for (const { id, level, label, all, only } of compiled) {
    if (off.includes(id) || (only && !only.includes(source))) continue;
    if (best && !higher(level, best.level)) continue;
    for (const re of all) {
      re.lastIndex = 0;
      const found = re.exec(words);
      if (found) { best = { id, level, label, match: found[0].trim().slice(0, 200) }; break; }
    }
  }
  return best;
}

// What Chrome downloads. The version changes with the rules.
const forChrome = { rules: RULES.map(({ id, level, patterns, only }) => ({ id, level, patterns, only })) };
forChrome.version = crypto.createHash('sha256').update(JSON.stringify(forChrome.rules)).digest('hex').slice(0, 16);

module.exports = { RULES, LEVELS, byId, normalize, higher, check, forChrome };
