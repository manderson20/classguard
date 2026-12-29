// What the site check looks for on a page a student opened. Used together with
// the wording lists in siteHints.js. General knowledge only: never add a
// school's own sites or a student's browsing here.

// Categories where strong evidence is enough to block a site by itself.
// self_harm is left out on purpose: help and crisis pages use the same words,
// so a person always decides. Everything not listed needs the address and the
// home page to agree (see decide() in services/siteCheck.js).
const SERIOUS = ['adult', 'violence', 'weapons', 'gambling', 'drugs_alcohol', 'hate_speech', 'proxy_vpn', 'torrent', 'malware'];
const REVIEW_ONLY = ['self_harm', 'phishing'];

// Wording in the text of a page, in addition to PAGE_TERMS.
const BODY_TERMS = {
  adult: ['free porn', 'porn videos', 'sex cams', 'live cams', 'milf', 'blowjob', 'hardcore', 'anal', 'erotic', 'onlyfans leaks',
    'you must be 18', '18 years or older', 'sexually explicit', 'adult content'],
  violence: ['graphic content', 'execution video', 'fatal accident', 'beheading', 'gore videos', 'death videos'],
  weapons: ['magazines', 'handgun', 'rifle', 'shotguns', 'concealed carry', 'ghost gun', 'silencers', '9mm', 'ffl', 'gun parts'],
  gambling: ['bet now', 'free spins', 'welcome bonus', 'deposit bonus', 'live casino', 'place your bets', 'odds', 'wager', 'slot games', 'play for real money', 'crash game', 'case opening'],
  drugs_alcohol: ['thc', 'edibles', 'weed', 'delta 8', 'pre-rolls', 'nicotine', 'e-liquid', 'disposable vape', 'kratom', 'strains', '21 or older', '21 years', 'magic mushrooms'],
  hate_speech: ['white power', 'race war', 'white genocide', 'heil hitler', 'ethnostate', 'subhuman'],
  proxy_vpn: ['enter url', 'enter a url', 'unblock any site', 'unblocked browsing', 'bypass filters', 'bypass school', 'school filter', 'hide your ip', 'web unblocker', 'ultraviolet', 'rammerhead', 'scramjet', 'tab cloak', 'about:blank cloak'],
  torrent: ['magnet link', 'seeders', 'leechers', 'cracked', 'keygen', 'free download full version', 'repack'],
  malware: ['keylogger', 'ransomware builder', 'ddos tool', 'booter', 'stresser', 'remote access trojan', 'stealer logs'],
  self_harm: ['suicide methods', 'pro ana', 'thinspo', 'how to cut', 'painless death'],
};

// Pages about a subject rather than selling or showing it. These go to a
// person instead of being blocked.
const CAUTION = /\b(addiction|recovery|rehab|prevention|awareness|support group|help ?line|hotline|crisis|treatment|counsel(l)?ing|therapy|clinic|hospital|museum|history|historical|encyclopedia|dictionary|legislation|attorney|law firm|police|sheriff|research|university|college|high school|elementary|school district|church|ministry|charity|non-?profit|foundation|news|newspaper|journalism)\b/i;
// The same, inside an address, where words run together.
const CAUTION_HOST = /addict|recover|rehab|prevent|awareness|hotline|crisis|against|anti|stop|quit|help|museum|history|news|church|school|clinic|therap/;
// For games and other milder categories, learning sites use the same words.
const LEARNING = /math|learn|teach|student|classroom|kids|educat|science|spelling|typing|phonics|curriculum|lesson/i;

// The label adult sites put on themselves so filters can find them:
// https://www.rtalabel.org and the plain "adult" rating.
const ADULT_RATING = /^(rta-5042-1996-1400-1577-rta|adult)$/i;

// Sign-in pages often copied to steal passwords: the page asks for a password
// and names the company, but the address doesn't.
const COPIED_SIGN_INS = ['google', 'microsoft', 'office 365', 'outlook', 'paypal', 'apple id', 'icloud', 'instagram', 'facebook', 'snapchat', 'roblox', 'steam', 'discord', 'netflix', 'amazon'];

module.exports = { SERIOUS, REVIEW_ONLY, BODY_TERMS, CAUTION, CAUTION_HOST, LEARNING, ADULT_RATING, COPIED_SIGN_INS };
