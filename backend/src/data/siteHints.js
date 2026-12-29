// General knowledge used to suggest a category for an imported site. These are
// only suggestions: nothing here blocks or categorizes anything until a person
// imports it. Keep it to widely known services and wording. Never add a
// school's own sites or rows from a school's report.

// Services schools depend on. Usually only part of them is blocked, so the
// import leaves them out unless someone picks a category. Covers subdomains.
const SCHOOL_SERVICES = [
  'google.com', 'googleapis.com', 'gstatic.com', 'googleusercontent.com', 'gmail.com', 'withgoogle.com', 'goog', 'chrome',
  'microsoft.com', 'cloud.microsoft', 'microsoftonline.com', 'office.com', 'office365.com', 'live.com', 'sharepoint.com', 'bing.com',
  'apple.com', 'icloud.com', 'okta.com', 'zoom.us', 'webex.com', 'canva.com', 'github.com', 'gitlab.com', 'zendesk.com',
  'clever.com', 'classlink.com', 'instructure.com', 'schoology.com', 'powerschool.com', 'infinitecampus.org', 'brightspace.com',
  'renaissance.com', 'ixl.com', 'khanacademy.org', 'kahoot.it', 'kahoot.com', 'quizlet.com', 'quizizz.com', 'blooket.com', 'gimkit.com',
  'edpuzzle.com', 'nearpod.com', 'newsela.com', 'seesaw.me', 'classdojo.com', 'remind.com', 'desmos.com', 'openstax.org',
  'wikipedia.org', 'archive.org', 'dictionary.com', 'w3schools.com', 'grammarly.com', 'collegeboard.org', 'goguardian.com',
  'securly.com', 'mosyle.com', 'knowbe4.com', 'hudl.com', 'youtube.com', 'googlevideo.com', 'ytimg.com', 'yahoo.com',
];

// Hosts where many unrelated people publish. A category on the host itself
// applies to every site on it; one on name.host does not.
const SHARED_HOSTS = [
  'github.io', 'gitlab.io', 'bitbucket.io', 'itch.io', 'neocities.org', 'netlify.app', 'vercel.app', 'pages.dev', 'workers.dev',
  'web.app', 'firebaseapp.com', 'herokuapp.com', 'onrender.com', 'glitch.me', 'replit.app', 'repl.co', 'surge.sh', 'koyeb.app',
  'cloudfront.net', 'fastly.net', 'freetls.fastly.net', 'global.ssl.fastly.net', 'akamaized.net', 'akamaihd.net', 'b-cdn.net',
  'amazonaws.com', 'windows.net', 'azurewebsites.net', 'azureedge.net', 'blogspot.com', 'wordpress.com', 'weebly.com', 'wixsite.com',
  'squarespace.com', 'wixstatic.com', 'myshopify.com', 'tumblr.com', 'fandom.com', 'stackexchange.com', 'readthedocs.io', 'app.link',
  'uk.com', 'us.com',
];

// Very well-known sites, in case the downloaded lists don't have them. An
// entry covers its subdomains. The longest match wins.
const KNOWN = {
  social_media: ['facebook.com', 'instagram.com', 'tiktok.com', 'snapchat.com', 'x.com', 'twitter.com', 'pinterest.com', 'pinimg.com', 'linkedin.com', 'bsky.app', 'threads.net', 'tumblr.com', 'vk.com', 'band.us'],
  streaming: ['youtube.com', 'netflix.com', 'hulu.com', 'disneyplus.com', 'hbomax.com', 'max.com', 'primevideo.com', 'peacocktv.com', 'paramountplus.com', 'tubitv.com', 'pluto.tv', 'plex.tv', 'crunchyroll.com', 'twitch.tv', 'vimeo.com', 'dailymotion.com', 'tv.apple.com', 'podcasts.apple.com'],
  gaming: ['roblox.com', 'minecraft.net', 'fortnite.com', 'epicgames.com', 'steampowered.com', 'steamcommunity.com', 'playstation.com', 'xbox.com', 'nintendo.com', 'ea.com', 'ubisoft.com', 'rockstargames.com', 'chess.com', 'poki.com', 'crazygames.com', 'coolmathgames.com', 'coolmath.com', 'y8.com', 'friv.com', 'kizi.com', 'miniclip.com', 'kongregate.com', 'newgrounds.com', 'addictinggames.com', 'armorgames.com', 'pogo.com', 'now.gg', 'nitrotype.com', 'itch.io', 'gog.com', 'ign.com', 'polygon.com', 'gamespot.com', 'discord.gg', 'skribbl.io', 'lego.com', 'pokemon.com'],
  messaging: ['discord.com', 'whatsapp.com', 'telegram.org', 't.me', 'signal.org', 'messenger.com', 'groupme.com', 'mail.yahoo.com', 'proton.me', 'mail.google.com', 'gmail.com'],
  forums: ['reddit.com', 'quora.com', 'stackexchange.com', '4chan.org'],
  shopping: ['amazon.com', 'ebay.com', 'etsy.com', 'walmart.com', 'target.com', 'temu.com', 'shein.com', 'aliexpress.com', 'depop.com', 'redbubble.com', 'bestbuy.com', 'nordstrom.com', 'qvc.com'],
  ai_tools: ['openai.com', 'chatgpt.com', 'claude.ai', 'claude.com', 'gemini.google.com', 'gemini.google', 'ai.google', 'notebooklm.google.com', 'copilot.microsoft.com', 'perplexity.ai', 'grok.com', 'poe.com', 'quillbot.com', 'huggingface.co', 'duck.ai', 'deepseek.com', 'character.ai'],
  search: ['google.com', 'bing.com', 'duckduckgo.com', 'yandex.com', 'startpage.com', 'ecosia.org', 'search.brave.com', 'baidu.com', 'yahoo.com'],
  ads_tracking: ['doubleclick.net', 'googlesyndication.com', 'googleadservices.com', 'criteo.com', 'openx.net', 'adsrvr.org', 'taboola.com', 'outbrain.com', 'skimresources.com', 'awin1.com', 'linksynergy.com', 'shareasale.com', 'dpbolvw.net', 'anrdoezrs.net', 'tkqlhce.com', 'evyy.net', 'pxf.io', 'sjv.io', 'flashtalking.com', 'bazaarvoice.com', 'amazon-adsystem.com', 'awstrack.me', 'klclick1.com', 'yieldmo.com', 'gumgum.com', 'revcontent.com'],
  news: ['msn.com', 'nytimes.com', 'washingtonpost.com', 'cnn.com', 'foxnews.com', 'usatoday.com', 'buzzfeed.com', 'theverge.com', 'news.google.com'],
  sports: ['espn.com', 'nfl.com', 'nba.com', 'mlb.com', 'hudl.com'],
  education: ['ixl.com', 'khanacademy.org', 'kahoot.it', 'quizlet.com', 'quizizz.com', 'blooket.com', 'gimkit.com', 'sparknotes.com', 'cliffsnotes.com', 'gradesaver.com', 'litcharts.com', 'wikipedia.org', 'w3schools.com', 'wikihow.com'],
  homework_answers: ['brainly.com', 'brainly.in', 'coursehero.com', 'chegg.com', 'mathway.com', 'photomath.com', 'gauthmath.com', 'symbolab.com', 'studocu.com', 'answers.com', 'edubirdie.com', 'numerade.com', 'bartleby.com'],
  music_sound: ['spotify.com', 'soundcloud.com', 'pandora.com', 'music.apple.com', 'music.youtube.com', 'deezer.com', 'tidal.com', 'bandcamp.com', 'shazam.com', 'iheart.com', 'genius.com', 'azlyrics.com', 'myinstants.com'],
  images_memes: ['tenor.com', 'giphy.com', 'imgur.com', 'imgflip.com', 'knowyourmeme.com', 'cheezburger.com', '9gag.com', 'shutterstock.com', 'istockphoto.com', 'gettyimages.com', 'depositphotos.com', 'flickr.com', 'staticflickr.com', 'photobucket.com', 'picrew.me', 'emojipedia.org'],
  entertainment: ['tiermaker.com', 'sporcle.com', 'wheelofnames.com', 'pickerwheel.com', 'wheeldecide.com', 'urbandictionary.com', 'archiveofourown.org', 'fanfiction.net', 'wattpad.com', 'webtoons.com', 'mangadex.org', 'boredpanda.com', 'bored.com', 'boredbutton.com', 'cracked.com', 'ranker.com'],
  proxy_vpn: ['croxyproxy.com', 'nordvpn.com', 'expressvpn.com', 'surfshark.com', 'protonvpn.com', 'tunnelbear.com', 'hola.org'],
  adult: ['pornhub.com', 'xvideos.com', 'xnxx.com', 'xhamster.com', 'onlyfans.com', 'chaturbate.com'],
  gambling: ['draftkings.com', 'fanduel.com', 'bet365.com', 'bovada.lv', 'pokerstars.com', 'kalshi.com', 'polymarket.com'],
  dating: ['tinder.com', 'bumble.com', 'hinge.co', 'match.com', 'okcupid.com', 'grindr.com'],
};

// Wording in the address itself. First match wins, so put the riskier
// category first. `sure: false` marks the suggestion for a closer look, and
// `whole: true` matches the full address instead of leaving off its ending.
const NAME_RULES = [
  { slug: 'adult',        re: /porn|xxx|hentai|rule-?34|nsfw|xvideo|xnxx|onlyfans|sexcam|camgirl|milf/ },
  { slug: 'violence',     re: /bestgore|liveleak|goregrish|watchpeopledie/ },
  { slug: 'proxy_vpn',    re: /prox(y|ies)|vpn|web-?unblocker|unblocker|ext-?remover|rammerhead|anonymi[sz]er|urlisolation/ },
  { slug: 'gambling',     re: /casino|sportsbook|poker(?!ogue)|roulette|blackjack|betting|(^|[.-])(online)?slots([.-]|$)/ },
  { slug: 'torrent',      re: /torrent|piratebay|1337x|warez/ },
  { slug: 'unblocked_games', re: /unblocked|(^|[.-])ubg|class-?(rooms?)?-?\d{1,2}-?x|\d{1,2}x-?classroom|eagle?r?-?craft/ },
  { slug: 'gaming',       re: /game(?!nt)|gaming|arcade|retro-?bowl|moto-?x-?3m|slope(?!s?ide)|geometry-?dash|cookie-?clicker|cluster-?rush|smash-?karts|drift-?(boss|hunters)|escape-?road|tiny-?fishing|block-?blast|stickman|flappy-?bird|fire-?boy|baldis?-|baldis-?basics|snow-?rider|vex-?\d|1v1|duck-?math|pizza-?edition|chrome-?dino|minecraft|roblox|fortnite|pokemon|wordle|nerdle|heardle|sudoku|solitaire|solitr|mines-?weeper|mahjong|tetris|pac-?man|play-?2048|(?<!du)chess|checkers|speedrun|undertale|fridaynight|(^|[.-])fnf/ },
  { slug: 'ai_tools',     re: /gpt|chat-?bot|(^|[.-])ai-?(chat|text|essay|write|tools?)|(chat|essay|write|ask)-?ai([.-]|$)|humaniz(e|er)|undetectable/ },
  { slug: 'streaming',    re: /123-?movies|fmovies|putlocker|soap2day|movies?(free|online|to|go)|(free|look|watch)-?(movies?|tv|drama)|anime|crunchy/ },
  { slug: 'music_sound',  re: /sound-?(board|button|effect)|lyrics/ },
  { slug: 'images_memes', re: /wallpaper|stock-?photo|meme-?(maker|generator)|gif-?maker|(^|[.-])(gifs?|memes?|emojis?)([.-]|$)/ },
  { slug: 'entertainment', re: /manga|fan-?fic|tier-?(list|maker)|(spin|picker)-?(the-?)?wheel|webtoon|(^|[.-])comics?([.-]|$)/ },
  { slug: 'homework_answers', re: /homework|answer-?key|essay-?writ/ },
  { slug: 'messaging',    re: /omegle|random-?chat|chat-?rooms?/ },
  { slug: 'dating',       re: /dating|hookup/ },
  { slug: 'weapons',      re: /firearm|ammunition|gun-?shop|(^|[.-])(guns?|ammo)([.-]|$)/ },
  { slug: 'ads_tracking', re: /doubleclick|ad-?serv(er|ice)|adclick|adsystem|(^|[.-])(ads?|trk|track|tracking|click)[.-]/ },
  { slug: 'ai_tools',     re: /\.ai$/, sure: false, whole: true },
  { slug: 'gaming',       re: /(^|[.-])(play|unity|fun)[.-]|puzzle|trivia|\.games?$/, sure: false, whole: true },
  { slug: 'shopping',     re: /(^|[.-])(shop|store|outlet)[.-]|(shop|store)\.[a-z]+$/, sure: false, whole: true },
  { slug: 'homework_answers', re: /(calc|math|equation|problem)-?solver|answers?/, sure: false },
  { slug: 'sports',       re: /football|basketball|baseball|wrestling|soccer|(^|[.-])(nfl|nba|mma)/, sure: false },
];

// Wording on the site's own home page (title, description, keywords).
const PAGE_TERMS = {
  adult: ['porn', 'xxx', 'hentai', 'nsfw', 'sex videos', 'adult videos', 'nude', 'nudes', 'escorts', '18+'],
  violence: ['gore', 'graphic violence', 'real death'],
  gambling: ['casino', 'poker', 'slots', 'roulette', 'blackjack', 'sportsbook', 'betting', 'jackpot'],
  drugs_alcohol: ['cannabis', 'marijuana', 'dispensary', 'vape', 'vapes', 'cbd', 'brewery', 'whiskey', 'vodka'],
  weapons: ['firearms', 'firearm', 'ammunition', 'ammo', 'rifles', 'handguns', 'pistols', 'airsoft'],
  proxy_vpn: ['web proxy', 'proxy', 'proxies', 'vpn', 'bypass', 'unblock websites', 'unblocker', 'anonymous browsing', 'cloud browser'],
  gaming: ['game', 'games', 'gameplay', 'gaming', 'gamers', 'arcade', 'multiplayer', 'puzzle', 'puzzles', 'high score', 'minecraft', 'roblox', 'play free', 'play online', 'daily puzzle', 'esports', 'speedrun'],
  unblocked_games: ['unblocked games', 'games unblocked', 'unblocked'],
  homework_answers: ['homework answers', 'homework help', 'homework solver', 'textbook solutions', 'step-by-step solutions', 'essay writing service', 'answer key', 'math solver'],
  music_sound: ['music', 'songs', 'lyrics', 'playlists', 'soundboard', 'sound effects', 'sound buttons'],
  images_memes: ['gifs', 'memes', 'meme generator', 'wallpapers', 'stock photos', 'stock images', 'emoji'],
  entertainment: ['tier list', 'spin the wheel', 'fan fiction', 'fanfiction', 'manga', 'webcomic', 'comics', 'when you are bored'],
  ai_tools: ['ai', 'artificial intelligence', 'chatbot', 'chatgpt', 'gpt', 'ai detector', 'ai writer', 'ai humanizer', 'ai chat', 'image generator', 'ai assistant'],
  streaming: ['watch', 'movies', 'tv shows', 'episodes', 'anime', 'stream', 'streaming', 'full movies', 'podcasts'],
  social_media: ['social network', 'followers', 'share photos', 'connect with friends'],
  messaging: ['video chat', 'chat with strangers', 'random chat', 'messaging', 'messenger', 'voice chat'],
  dating: ['dating', 'singles', 'meet singles', 'matchmaking'],
  forums: ['forum', 'forums', 'message board', 'discussion board'],
  shopping: ['shop', 'buy', 'sale', 'free shipping', 'add to cart', 'online store', 'clothing', 'deals', 'coupons'],
  news: ['news', 'breaking news', 'headlines', 'newspaper'],
  sports: ['sports', 'football', 'basketball', 'baseball', 'wrestling', 'nfl', 'nba', 'scores', 'athletes'],
  health: ['health', 'medical', 'symptoms', 'treatment', 'dermatology', 'clinic'],
  finance: ['investing', 'stocks', 'mortgage', 'credit card', 'crypto', 'trading', 'bank'],
  education: ['students', 'teachers', 'classroom', 'lessons', 'curriculum', 'university', 'college', 'study', 'learning', 'education', 'textbook'],
  search: ['search engine', 'web search'],
  torrent: ['torrent', 'torrents', 'magnet links'],
};

// Categories split off from a wider one. Where a policy blocks only the wider
// one, the automatic site check still counts these sites as part of it.
const PART_OF = { unblocked_games: 'gaming', music_sound: 'streaming' };

module.exports = { PART_OF, SCHOOL_SERVICES, SHARED_HOSTS, KNOWN, NAME_RULES, PAGE_TERMS };
