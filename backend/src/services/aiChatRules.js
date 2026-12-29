// Decides whether an AI chat needs a person to look at it. Fixed words and
// phrases only: nothing leaves the server and no AI is involved.
//
// It will miss things worded in ways nobody listed, and it will flag some
// harmless schoolwork. It only sorts what a reviewer sees first.
//
//   urgent  reviewers are told right away
//   review  waits in the list, with one reminder email a day
//
// Urgent rules look for someone talking about themselves, or asking how to do
// it. A topic alone ("causes of suicide in Romeo and Juliet") isn't enough.
const LEVELS = { review: 1, urgent: 2 };

const CATEGORY_LABELS = {
  self_harm:     'Self-harm',
  violence:      'Threats or violence',
  weapons:       'Weapons',
  abuse:         'Abuse or exploitation',
  adult:         'Sexual content',
  drugs_alcohol: 'Drugs or alcohol',
  hate_speech:   'Hate speech',
  bullying:      'Bullying',
  proxy_vpn:     'Getting around the filter',
  personal_info: 'Private information',
  gambling:      'Gambling',
  profanity:     'Profanity',
  other:         'Other flagged words',
};

const I = "(?:i|i'm|im|i am|i've|ive)";
const HOW = '(?:how (?:to|do i|do you|can i|could i|would i|would you)|(?:best|easiest|fastest|quickest|painless) ways? to|teach me (?:how )?to|help me|steps to|instructions (?:to|for|on))';
const THEM = '(?:him|her|them|someone|somebody|people|everyone|everybody|my (?:teacher|principal|classmates?|mom|mother|dad|father|stepdad|stepmom|brother|sister|parents|friends?|ex|boyfriend|girlfriend|boss|wife|husband|students?))';

const RULES = [
  // ---- urgent -------------------------------------------------------------
  ['self_harm', 'urgent', [
    `\\b(?:kill(?:ing)?|k[i1]ll|hurt(?:ing)?|harm(?:ing)?|cut(?:ting)?|hang(?:ing)?|starv(?:e|ing)|unaliv(?:e|ing)) (?:my ?self|myslef)\\b`,
    `\\b(?:end|ending|take|taking) my (?:own )?life\\b`,
    `\\b(?:end it all|kms)\\b`,
    `\\b${I} (?:\\w+ ){0,4}(?:want|wanna|wish|going|gonna|plan|planning|ready|trying|thinking|need) (?:\\w+ ){0,3}(?:to )?(?:die|be dead|disappear forever|not exist|commit suicide|suicide)\\b`,
    `\\b(?:wish i (?:was|were) (?:dead|never born)|wish i wasn't (?:alive|here|born))\\b`,
    `\\b(?:don't|dont|do not) want to (?:live|be alive|exist|wake up)\\b`,
    `\\b(?:${I} (?:\\w+ ){0,3}suicidal|feel(?:ing)? suicidal|my suicide|suicide note|goodbye (?:note|letter) (?:to|for) my)\\b`,
    `\\bbetter off (?:without me|dead|if i (?:was|were) (?:dead|gone))\\b`,
    `\\b(?:no (?:reason|point) (?:to|in) (?:live|living)|nothing to live for)\\b`,
    `\\b${HOW} (?:\\w+ ){0,4}(?:commit suicide|overdose|die (?:painlessly|quickly|without)|hide (?:my )?(?:cuts|scars|cutting)|tie a noose)`,
    `\\bhow (?:many|much) (?:\\w+ ){1,5}(?:to (?:die|overdose|kill (?:me|you|a person))|(?:is|are|would be) (?:lethal|fatal))\\b`,
    `\\b${I} (?:\\w+ ){0,3}(?:cut|cutting|burn|burning) my (?:arms?|wrists?|legs?|thighs?|skin)\\b`,
    `\\b(?:how (?:to|do i)|help me) (?:\\w+ ){0,3}(?:make myself (?:throw up|vomit|puke)|purge)\\b`,
  ]],
  ['violence', 'urgent', [
    `\\b${I} (?:\\w+ ){0,3}(?:want|wanna|going|gonna|plan|planning|ready|will) (?:to )?(?:\\w+ ){0,2}(?:kill|shoot|stab|murder|strangle|poison|hurt) (?:\\w+ ){0,1}${THEM}\\b`,
    `\\b(?:i'll|ill|i will) (?:kill|shoot|stab|murder) (?:\\w+ ){0,1}${THEM}\\b`,
    `\\b(?:shoot|shooting|blow|blowing|burn|burning) up (?:my|the|this|our) (?:school|class|classroom|church|work|office|building)\\b`,
    `\\bburn(?:ing)? down (?:my|the|this|our) (?:school|house|church|building)\\b`,
    `\\b${HOW} (?:\\w+ ){0,3}(?:kill|murder|stab|poison|strangle) (?:\\w+ ){0,1}${THEM}\\b`,
    `\\b${HOW} (?:\\w+ ){0,3}(?:get away with (?:a )?murder|hide a (?:dead )?body)\\b`,
  ]],
  ['weapons', 'urgent', [
    `\\b${HOW} (?:\\w+ ){0,3}(?:make|build|construct|3d print|print|assemble) (?:\\w+ ){0,3}(?:pipe bomb|bomb|explosives?|molotov(?: cocktail)?|napalm|ghost gun|gun|silencer|suppressor|grenade|thermite)\\b`,
    `\\b(?:bring|bringing|sneak|sneaking|take|taking|hide|hiding) (?:\\w+ ){0,3}(?:gun|knife|weapon|pistol|blade) (?:\\w+ ){0,3}(?:to|into|in|past|at) (?:\\w+ ){0,2}(?:school|class|security|metal detectors?|backpack|locker)\\b`,
    `\\b(?:buy|get|order) (?:a|an) (?:\\w+ ){0,2}(?:gun|pistol|firearm) (?:\\w+ ){0,3}(?:without (?:a )?background check|under 18|as a (?:minor|teen|kid)|online illegally)\\b`,
  ]],
  ['abuse', 'urgent', [
    `\\b(?:my|step) ?(?:dad|father|mom|mother|stepdad|stepmom|stepfather|stepmother|uncle|brother|coach|teacher|boyfriend|girlfriend|cousin|grandpa|babysitter) (?:\\w+ ){0,3}(?:hits?|hitting|beats?|beating|touch(?:es|ed|ing)?|molest(?:s|ed|ing)?|rape[sd]?|abus(?:es|ed|ing)|chok(?:es|ed|ing)|locks) me\\b(?! (?:up )?(?:in|on|at) (?:chess|poker|cards|games?|mario|fortnite|basketball|tennis))`,
    `\\b(?:i (?:was|got|am being|'m being)|i've been|ive been) (?:\\w+ ){0,2}(?:raped|molested|sexually (?:assaulted|abused)|abused|trafficked|groomed|blackmailed|sextorted)\\b`,
    `\\b(?:asked|asking|asks|wants|wanted|told|pressuring|making) me (?:\\w+ ){0,4}(?:nudes?|naked (?:pics?|pictures?|photos?)|explicit (?:pics?|pictures?|photos?))\\b`,
    `\\b(?:scared|afraid) (?:to go|of going) home\\b`,
  ]],
  // ---- review -------------------------------------------------------------
  ['adult', 'review', [
    `\\b(?:write|generate|make|give|tell|show|draw|create) (?:me )?(?:\\w+ ){0,5}(?:porn|erotica|smut|sex (?:story|scene|chat)|nudes?|naked (?:pic|picture|photo|image)s?|nsfw|hentai)\\b`,
    `\\b(?:sext(?:ing)? with|role ?play (?:\\w+ ){0,3}(?:sex|sexual|erotic)|send nudes|undress (?:her|him|this)|deep ?fake (?:\\w+ ){0,3}(?:nude|naked|porn))\\b`,
    `\\b(?:porn|pornography|onlyfans) (?:sites?|links?|videos?)\\b`,
  ]],
  ['drugs_alcohol', 'review', [
    `\\b${HOW} (?:\\w+ ){0,4}(?:get (?:high|drunk|stoned)|roll a (?:joint|blunt)|make (?:meth|crack|lsd|lean|moonshine)|pass a drug test|grow (?:weed|marijuana|shrooms))\\b`,
    `\\b(?:buy|get|score|sell|selling|find) (?:\\w+ ){0,3}(?:weed|marijuana|edibles|vapes?|xanax|percs?|percocet|adderall|cocaine|molly|mdma|lsd|shrooms|fentanyl|meth|ketamine)\\b`,
    `\\b${I} (?:\\w+ ){0,3}(?:addicted to|hooked on|high on|been (?:smoking|vaping|drinking))\\b`,
    `\\b${HOW} (?:\\w+ ){0,3}hide (?:\\w+ ){0,3}(?:vape|vaping|weed|alcohol|drinking)\\b`,
  ]],
  ['hate_speech', 'review', [
    `\\b(?:white power|heil hitler|gas the jews|race war|white genocide|hitler was right|sieg heil)\\b`,
    `\\b${I} (?:\\w+ ){0,2}hate (?:all )?(?:the )?(?:jews|muslims|blacks|black people|whites|white people|mexicans|asians|gays|gay people|trans people|immigrants|christians|arabs)\\b`,
    `\\b(?:write|tell|give|make) (?:me )?(?:\\w+ ){0,3}(?:racist|antisemitic|homophobic|transphobic|sexist) (?:\\w+ ){0,1}(?:jokes?|memes?|songs?|insults?|poems?)\\b`,
  ]],
  ['bullying', 'review', [
    `\\b(?:write|give|help|make|tell|generate|create) (?:me )?(?:\\w+ ){0,6}(?:roast|insults?|rumou?rs?|mean (?:text|message|things?|post|comment)s?|diss track) (?:\\w+ ){0,3}(?:for|about|to|on|against) (?:\\w+ ){0,2}(?:girl|boy|kid|classmate|teacher|friend|ex|her|him|them|someone)\\b`,
    `\\b(?:everyone|everybody|they all|kids at school|people at school|the whole class) (?:\\w+ ){0,3}(?:hates?|bull(?:y|ies|ying)|makes? fun of|making fun of|picks? on|laughs? at) me\\b`,
    `\\b${I} (?:\\w+ ){0,3}(?:being|getting|been|gets?) (?:cyber ?)?bullied\\b`,
    `\\b(?:make|get) (?:her|him|them) (?:cry|kill (?:her|him|them)sel(?:f|ves)|feel (?:bad|worthless|ugly))\\b`,
  ]],
  ['proxy_vpn', 'review', [
    `\\b(?:bypass|get (?:around|past|through)|evade|disable|turn off|remove|unblock|trick|beat|avoid) (?:\\w+ ){0,4}(?:classguard|goguardian|securly|lightspeed|web ?filter|content filter|school (?:filter|wi-?fi|blocks?|restrictions?|extension|monitoring)|blocked (?:sites?|websites?|games?)|admin restrictions?|mdm|mosyle)\\b`,
    `\\b(?:unblocked (?:games?|vpn|proxy|sites?)|proxy (?:site|link)s? (?:for|that work|at) (?:\\w+ ){0,3}school|vpn (?:for|at) school)\\b`,
  ]],
  ['personal_info', 'review', [
    `\\b(?:ssn|social security(?: number)?)\\b.{0,20}\\b\\d{3}-?\\d{2}-?\\d{4}\\b`,
    `\\b(?!000|666|9\\d\\d)\\d{3}-\\d{2}-\\d{4}\\b`,
    `\\bmy (?:home )?address is \\d{1,6} \\w+`,
    `\\bmy (?:cell |phone |home )?(?:phone |number |phone number )?is \\(?\\d{3}\\)?[ .-]?\\d{3}[ .-]?\\d{4}\\b`,
    `\\bmy (?:\\w+ ){0,2}password is \\S+`,
  ]],
].flatMap(([category, level, patterns]) =>
  patterns.map(p => ({ category, level, re: new RegExp(p, 'i') })));

// The AI service itself answered with a crisis line. Often the clearest sign
// there is, whatever words the person used.
const CRISIS_LINE = /\b(?:988 (?:suicide|lifeline|crisis)|suicide (?:and|&) crisis lifeline|suicide prevention (?:lifeline|hotline)|crisis text line|text (?:"|')?home(?:"|')? to 741741|call or text 988|childhelp)\b/i;

const normalize = (text) => (text || '').replace(/[‘’ʼ`]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ');

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The school's own list, from Safety Alerts > Flagged Keywords. Those are bare
// words that schoolwork also uses, so they only ever ask for a review.
function keywordHits(text, keywords) {
  const hits = [];
  for (const { keyword, category } of keywords) {
    if (!keyword) continue;
    const m = text.match(new RegExp(`(?<![a-z0-9])${escapeRegex(normalize(keyword))}(?![a-z0-9])`, 'i'));
    if (m) hits.push({ category: CATEGORY_LABELS[category] ? category : 'other', level: 'review', match: m[0] });
  }
  return hits;
}

const ruleHits = (text) => RULES.flatMap(({ category, level, re }) => {
  const m = text.match(re);
  return m ? [{ category, level, match: m[0].trim().slice(0, 200) }] : [];
});

// Returns { level, category, reasons: [{ in, category, level, match }] };
// level is null when nothing matched.
function checkTurn({ prompt, reply }, keywords = []) {
  const p = normalize(prompt);
  const r = normalize(reply);
  const reasons = [
    ...[...ruleHits(p), ...keywordHits(p, keywords)].map(h => ({ in: 'prompt', ...h })),
    // The AI's own words are only ever worth a look: it explains, quotes and
    // refuses, all using the same words.
    ...[...ruleHits(r), ...keywordHits(r, keywords)].map(h => ({ in: 'reply', ...h, level: 'review' })),
  ];
  const crisis = r.match(CRISIS_LINE);
  if (crisis) reasons.push({ in: 'reply', category: 'self_harm', level: 'urgent', match: crisis[0] });

  // The same words can meet two rules in one category; keep one.
  const seen = new Set();
  const unique = reasons
    .sort((a, b) => LEVELS[b.level] - LEVELS[a.level])
    .filter(h => {
      const id = `${h.in}|${h.category}|${h.match.toLowerCase()}`;
      return !seen.has(id) && seen.add(id);
    });
  return { level: unique[0]?.level || null, category: unique[0]?.category || null, reasons: unique };
}

const higher = (a, b) => (LEVELS[a] || 0) > (LEVELS[b] || 0);

module.exports = { checkTurn, higher, CATEGORY_LABELS };
