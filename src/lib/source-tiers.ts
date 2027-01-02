/**
 * source-tiers.ts — the one fixed outlet → tier table.
 *
 * The tier scale is the product's core promise (CLAUDE.md, "Data
 * Conventions"), and until now the model picked the number. The 2026-12
 * fact-check found that every "tier 1" event in a 50-event sample was a news
 * outlet rather than an official source, and that Google News redirects were
 * labelled tier 1, 2 and 3 for the same kind of item. A tier the model
 * chooses describes the model's confidence, not the source.
 *
 * So the table decides, by domain first and by name only when there is no
 * URL:
 *
 *   - Tier 1 is reserved for an allowlist of official / primary domains
 *     (governments, militaries, courts, central banks, UN and other
 *     intergovernmental bodies). No other domain can be tier 1.
 *   - Aggregators (Google News, Yahoo, MSN, AllAfrica...) are fixed at tier 4:
 *     they are where a story was found, not who reported it. One exception
 *     (2026-12-24): a Google News link whose source name says which outlet
 *     published the item gets that outlet's tier, as story coverage and the
 *     alerts already did. The links of outlets whose own feed we cannot read
 *     (every Israeli one) all came through Google News, so their stories read
 *     "tier 4, unverified" beside Al Jazeera's at tier 2. A page nobody
 *     opened is a matter for event-verification.ts, the same for all.
 *   - Social platforms and wikis are tier 4. One exception: a Bluesky post
 *     by an account whose handle is a listed outlet's or official domain
 *     (`bsky.app/profile/reuters.com/...`) is that outlet speaking — Bluesky
 *     verifies a domain handle against the domain — so it gets the domain's
 *     tier. Any other Bluesky account stays tier 4.
 *   - Listed news outlets (MAJOR_OUTLETS: wires, international and national
 *     newsrooms) are tier 2 — never tier 1.
 *   - Known institutional sources (think tanks, NGOs, universities) are
 *     tier 3 at best.
 *   - Any other domain is tier 3 at best (2026-12-20, round-3 audit #6: an
 *     unlisted host used to be tier 2, so 119 of 125 citations of unlisted
 *     sites in 6-19 Dec, oilprice.com and anonymous local portals among
 *     them, cleared the high-impact bar alone). Tier 2 is earned by listing.
 *
 * Consumers: `scripts/check-source-tiers.ts` (whole corpus),
 * `scripts/lint-new-events.ts` (events a run added) and the AI prompts, which
 * should embed `renderTierTableForPrompt()` instead of describing the scale
 * in their own words (`npx tsx scripts/check-source-tiers.ts --print-table`).
 *
 * Pure: no I/O, no network. Adding a domain is a one-line change here and in
 * nothing else.
 */

export type Tier = 1 | 2 | 3 | 4;

export type SourceKind =
  | 'official' // allowlisted government / intergovernmental domain
  | 'major-outlet' // listed news organisation
  | 'institutional' // listed think tank, NGO, university
  | 'aggregator' // republishes or links other outlets' stories
  | 'social' // user-generated platform
  | 'reference' // wiki / encyclopedia
  | 'unknown'; // anything else: tier 3 at best (tier 2 only for a listed outlet)

export interface SourceClassification {
  kind: SourceKind;
  /** Best (lowest) tier this source may carry. A declared tier below it is wrong. */
  bestTier: Tier;
  /** Lowercased host without `www.`, when the source had a parseable URL. */
  host: string | null;
  /** Whether the decision came from the URL host or from the source name. */
  by: 'host' | 'name' | 'none';
  /** Human-readable rule, quoted in reports. */
  rule: string;
}

/** The scale itself, worded once. Prompts and reports quote this. */
export const TIER_SCALE: Readonly<Record<Tier, string>> = {
  1: 'Official / primary: a government, military, court, central bank, UN agency or other intergovernmental body speaking for itself, on its own domain.',
  2: 'Major outlet: a news organisation reporting the story itself (Reuters, AP, BBC, Al Jazeera, Le Monde...). A news outlet is never tier 1, whoever it quotes.',
  3: 'Other outlets and institutions: news sites this table does not list, think tanks, NGOs, research groups and universities (CSIS, ISW, HRW, Amnesty...).',
  4: 'Unverified: aggregators (Google News, Yahoo, MSN, AllAfrica...), social media, wikis, blogs and anything unattributed.',
};

/**
 * Aggregators and republishers. Their URL says where a headline was found,
 * not who reported it, so the source is tier 4 until the original outlet's
 * own URL is cited instead.
 */
export const AGGREGATOR_HOSTS: readonly string[] = [
  'news.google.com',
  'google.com', // google.com/url?..., news redirects
  'yahoo.com', // news.yahoo.com, finance.yahoo.com, sports.yahoo.com
  'msn.com',
  'ground.news',
  'flipboard.com',
  'newsnow.co.uk',
  'newsbreak.com',
  'smartnews.com',
  'apple.news',
  'feedly.com',
  'allafrica.com', // republishes African outlets under its own URL
  'libnanews.com', // live aggregator; cited as "IDF statement" in the fact-check
  'inkl.com',
  'newsbreakapp.com',
  'muckrack.com',
  'headtopics.com',
  'archive.ph',
  'archive.org',
];

/** What a source name adds around the outlet when the link is Google News's. */
const VIA_GOOGLE = /\s*\(?\b(?:via|from|on) Google News\b[^)]*\)?\s*/i;
const GOOGLE_WRAP = /^Google News\s*\((?:citing|relaying|link to|via|aggregated)?\s*(.*?)\s*\)?$/i;
const ITEM_WORD = /\s*(?:,\s*original not resolved)?\s*\b(?:listing|report|item|exclusive|headline|feed|figures|aggregat\w*|aggregator|original not resolved)\b.*$/i;

/**
 * The outlet a source name gives for a Google News link: "Haaretz (via Google
 * News)", "Google News (Arab News listing)". Null when it names none ("Google
 * News (aggregated headline)", "Google News (multiple outlets)") and when it
 * does not say Google News: a bare "Reuters" on such a link hides that nobody
 * opened Reuters' page.
 */
export function outletBehindGoogleNews(name: unknown): string | null {
  if (typeof name !== 'string' || !/\bgoogle news\b/i.test(name)) return null;
  const wrapped = GOOGLE_WRAP.exec(name.trim());
  const bare = (wrapped ? wrapped[1].replace(ITEM_WORD, '') : name.replace(VIA_GOOGLE, ' ')).split(/,\s+(?:citing|quoting)\b/i)[0].trim();
  if (!/\p{L}{2}/u.test(bare) || /\b(?:google news|aggregat\w*|multiple|several|various|outlets|headline)\b/i.test(bare)) return null;
  return bare;
}

/** Name fragments that mark an aggregator when there is no URL to go by. */
export const AGGREGATOR_NAME_PATTERNS: readonly RegExp[] = [
  /\bgoogle news\b/i,
  /\byahoo\b/i,
  /\bmsn\b/i,
  /\bground news\b/i,
  /\bflipboard\b/i,
  /\bnewsnow\b/i,
  /\bnewsbreak\b/i,
  /\ballafrica\b/i,
  /\blibnanews\b/i,
  /\bapple news\b/i,
  /\baggregat/i, // "Google News (aggregated)", "aggregated report"
];

/** User-generated platforms. A post is evidence that someone said something, nothing more. */
export const SOCIAL_HOSTS: readonly string[] = [
  'x.com', 'twitter.com', 't.co', 'reddit.com', 'facebook.com', 'fb.com', 'instagram.com',
  'tiktok.com', 't.me', 'telegram.me', 'telegram.org', 'youtube.com', 'youtu.be',
  'bsky.app', 'threads.net', 'mastodon.social', 'truthsocial.com', 'vk.com', 'weibo.com',
  'substack.com', 'medium.com', 'blogspot.com', 'wordpress.com', 'tumblr.com', 'linkedin.com',
];

export const SOCIAL_NAME_PATTERNS: readonly RegExp[] = [
  // A telegram can also be a historical cable cited as a document or a book
  // title ("The Zimmermann Telegram", "The Blood Telegram", "blank cheque
  // telegram"); those are not the messaging app.
  /\btwitter\b/i, /\bx\.com\b/i, /\breddit\b/i, /(?<!\b(?:zimmermann|blood|cheque|check|ems|kruger|long)\s)\btelegram\b/i, /\bfacebook\b/i,
  /\binstagram\b/i, /\btiktok\b/i, /\byoutube\b/i, /\bsubstack\b/i, /\bblogspot\b/i,
  /\bmedium\.com\b/i, /\btruth social\b/i, /\bbluesky\b/i,
];

/** Wikis are tertiary by construction: a pointer to sources, never one. */
export const REFERENCE_HOSTS: readonly string[] = [
  'wikipedia.org', 'wikimedia.org', 'wikidata.org', 'wikiwand.com', 'britannica.com', 'fandom.com',
];

export const REFERENCE_NAME_PATTERNS: readonly RegExp[] = [/\bwikipedia\b/i, /\bwikimedia\b/i, /\bwikidata\b/i];

/**
 * Domain suffixes that only a government or an intergovernmental body can
 * register. Matched against the end of the host.
 */
export const OFFICIAL_HOST_SUFFIXES: readonly string[] = [
  '.gov', '.mil', '.int', '.europa.eu', '.gc.ca', '.canada.ca', '.admin.ch', '.bund.de',
  '.govt.nz', '.gv.at', '.gub.uy', '.jus.br', '.leg.br', '.mil.br',
];

/**
 * Second-level government domains under a country code: `gov.uk`, `gob.mx`,
 * `gouv.fr`, `go.jp`, `mil.ru`, `nic.in`... (`<label>.<cc>` at the end of the host).
 */
export const OFFICIAL_SECOND_LEVEL = /(^|\.)(gov|gob|gouv|go|govt|mil|nic|gub)\.[a-z]{2}$/;

/**
 * Official domains that the suffix rules cannot see: UN agencies and other
 * intergovernmental bodies on .org, central banks, heads of state, militaries
 * and ministries on generic or national TLDs.
 */
export const OFFICIAL_HOSTS: readonly string[] = [
  // UN system and intergovernmental bodies
  'un.org', 'unhcr.org', 'unicef.org', 'wfp.org', 'unocha.org', 'undp.org', 'unesco.org',
  'ilo.org', 'fao.org', 'iaea.org', 'ohchr.org', 'unrwa.org', 'unfpa.org', 'unep.org',
  'unaids.org', 'icj-cij.org', 'imf.org', 'worldbank.org', 'oecd.org', 'wto.org', 'paho.org',
  'opcw.org', 'osce.org', 'icrc.org', 'ifrc.org', 'africacdc.org', 'asean.org', 'bis.org',
  'wmo.int', 'ipcinfo.org', 'iom.int', 'europa.eu', 'nato.int', 'au.int',
  'unmissions.org', 'ochaopt.org', 'unscear.org', 'iea.org', 'irena.org', 'iter.org',
  'eunavfor.eu', 'vatican.va', 'vaticannews.va',
  'gdacs.org', // Global Disaster Alert and Coordination System: UN OCHA and the European Commission
  // Parliaments, courts, election and investigation bodies on generic domains
  'parliament.uk', 'government.se', 'electoralcommission.org.uk', 'senado.cl',
  'prosecutionservice.nl', 'onderzoeksraad.nl', 'government.nl',
  'cverdad.org.pe', // Peru's Truth and Reconciliation Commission, set up by the state
  'auswaertiges-amt.de', 'pancanal.com',
  'dvidshub.net', // US military's own media distribution
  // Central banks and statistics offices outside the suffix rules
  'bankofengland.co.uk', 'banxico.org.mx', 'boj.or.jp', 'bankofcanada.ca', 'snb.ch',
  'cbr.ru', 'rbi.org.in', 'bundesbank.de', 'banque-france.fr', 'bde.es', 'inegi.org.mx',
  'ons.gov.uk', 'insee.fr', 'destatis.de',
  // Heads of state and government, ministries, militaries
  'kremlin.ru', 'government.ru', 'mid.ru', 'mil.ru', 'elysee.fr', 'idf.il',
  'president.gov.ua', 'mfa.gov.ua', 'mod.gov.ua', 'mfa.gov.il', 'president.az',
  'presidencia.gob.mx', 'planalto.gov.br', 'pmindia.gov.in', 'mea.gov.in', 'pib.gov.in',
  'bundesregierung.de', 'bundeskanzler.de', 'diplomatie.gouv.fr', 'english.www.gov.cn',
  'fmprc.gov.cn', 'mofa.go.jp', 'kantei.go.jp', 'korea.kr', 'mofa.go.kr', 'ispr.gov.pk',
  'tse.jus.br', 'ine.mx', 'cne.gob.ve',
  // Space agencies
  'esa.int', 'jaxa.jp', 'roscosmos.ru', 'isro.gov.in', 'cnsa.gov.cn',
];

/**
 * Primary research: a peer-reviewed paper is the primary record of its finding.
 */
export const PRIMARY_PUBLICATION_HOSTS: readonly string[] = [
  'nature.com', 'science.org', 'nejm.org', 'thelancet.com', 'cell.com', 'bmj.com',
  'jamanetwork.com', 'pnas.org', 'doi.org',
];

/**
 * Where an issuer publishes its own releases. Until 2026-12-31 they were tier
 * 1, "official", which readers are told means governments, courts and the UN:
 * a company on its own trial or record is one side of the story, tier 3.
 */
export const RELEASE_HOSTS: readonly string[] = ['prnewswire.com', 'globenewswire.com', 'businesswire.com'];

/** Subdomains a company uses for its own releases. */
export const ISSUER_SUBDOMAINS = /^(ir|investor|investors|newsroom|press|pressroom)\./;

/**
 * Hosts that belong to a known agency but republish other organisations'
 * documents. Never official, whatever the suffix says.
 */
export const OFFICIAL_EXCEPTIONS: readonly string[] = ['reliefweb.int'];

export interface MajorOutlet {
  name: string;
  hosts: readonly string[];
  /** Lowercased names the outlet appears under in `source.name`. */
  aliases: readonly string[];
}

export interface StateAgency {
  name: string;
  hosts: readonly string[];
  /** ISO country of the government that owns, runs or mainly funds it. */
  country: string;
  /** Paid by the government, not run by it as its agency. */
  funded?: true;
  /** How the event's text names that government or its country. */
  own: RegExp;
}

/**
 * News outlets a government owns, runs or mainly pays for. They are outlets
 * like any other about the rest of the world; about their own government they
 * repeat it, so they are not a second, independent voice (audit h1b 32: "2
 * independent publishers: Ukrinform and Kyiv Independent" on what Zelensky
 * said). The test is the same for every country: who pays, not what it says.
 * Public broadcasters with editorial independence in law (BBC, DW, NPR, NHK)
 * are not here. Ownership with its basis: ontology/outlets/overrides.json.
 */
export const STATE_AGENCIES: readonly StateAgency[] = [
  { name: 'TASS', hosts: ['tass.com', 'tass.ru'], country: 'RU', own: /\b(?:Russia\w*|Kremlin|Putin|Moscow|Lavrov|Peskov)\b/ },
  { name: 'RIA Novosti / Sputnik / RT', hosts: ['ria.ru', 'sputniknews.com', 'sputnikglobe.com', 'rt.com'], country: 'RU', own: /\b(?:Russia\w*|Kremlin|Putin|Moscow|Lavrov|Peskov)\b/ },
  { name: 'Ukrinform', hosts: ['ukrinform.net', 'ukrinform.ua', 'ukrinform.com'], country: 'UA', own: /\b(?:Ukrain\w*|Zelensk\w*|Kyiv|Syrskyi|Sybiha|SBU)\b/ },
  { name: 'Xinhua', hosts: ['xinhuanet.com', 'news.cn'], country: 'CN', own: /\b(?:China|Chinese|Beijing|Xi Jinping|PLA|Taiwan)\b/ },
  { name: 'CGTN / Global Times / China Daily / CCTV', hosts: ['cgtn.com', 'globaltimes.cn', 'chinadaily.com.cn', 'cctv.com', 'people.cn'], country: 'CN', own: /\b(?:China|Chinese|Beijing|Xi Jinping|PLA|Taiwan)\b/ },
  { name: 'IRNA', hosts: ['irna.ir'], country: 'IR', own: /\b(?:Iran\w*|Tehran|IRGC|Khamenei|Pezeshkian|Araghchi)\b/ },
  { name: 'Press TV', hosts: ['presstv.ir', 'presstv.co.uk', 'presstv.com'], country: 'IR', own: /\b(?:Iran\w*|Tehran|IRGC|Khamenei|Pezeshkian|Araghchi)\b/ },
  { name: 'Tasnim / Fars / Mehr', hosts: ['tasnimnews.com', 'tasnimnews.ir', 'farsnews.ir', 'mehrnews.com'], country: 'IR', own: /\b(?:Iran\w*|Tehran|IRGC|Khamenei|Pezeshkian|Araghchi)\b/ },
  { name: 'Anadolu Agency', hosts: ['aa.com.tr'], country: 'TR', own: /\b(?:T(?:ü|u)rk\w*|Ankara|Erdo(?:ğ|g)an|Fidan)\b/ },
  { name: 'TRT World', hosts: ['trtworld.com'], country: 'TR', own: /\b(?:T(?:ü|u)rk\w*|Ankara|Erdo(?:ğ|g)an|Fidan)\b/ },
  { name: 'WAFA', hosts: ['wafa.ps'], country: 'PS', own: /\b(?:Palestin\w*|West Bank|Gaza|Abbas|Ramallah)\b/ },
  { name: 'SANA', hosts: ['sana.sy'], country: 'SY', own: /\b(?:Syria\w*|Damascus|Sharaa)\b/ },
  { name: 'SPA', hosts: ['spa.gov.sa'], country: 'SA', own: /\b(?:Saudi\w*|Riyadh|MBS|bin Salman)\b/ },
  { name: 'Al Jazeera', hosts: ['aljazeera.com', 'aljazeera.net', 'aje.news'], country: 'QA', funded: true, own: /\b(?:Qatar\w*|Doha)\b/ },
  { name: 'Al Arabiya', hosts: ['alarabiya.net'], country: 'SA', funded: true, own: /\b(?:Saudi\w*|Riyadh|bin Salman)\b/ },
  { name: 'Radio Free Europe/Radio Liberty', hosts: ['rferl.org'], country: 'US', funded: true, own: /\b(?:U\.?S\.?(?!\w)|United States|American?|White House|Trump|Pentagon|Washington)\b/ },
  { name: 'Voice of America', hosts: ['voanews.com'], country: 'US', own: /\b(?:U\.?S\.?(?!\w)|United States|American?|White House|Trump|Pentagon|Washington)\b/ },
  { name: 'Associated Press of Pakistan', hosts: ['app.com.pk'], country: 'PK', own: /\b(?:Pakistan\w*|Islamabad|Sharif)\b/ },
  { name: 'Bernama', hosts: ['bernama.com'], country: 'MY', own: /\b(?:Malaysia\w*|Kuala Lumpur|Anwar)\b/ },
  { name: 'Ahram Online', hosts: ['ahram.org.eg'], country: 'EG', own: /\b(?:Egypt\w*|Cairo|Sisi)\b/ },
  { name: 'KCNA', hosts: ['kcna.kp'], country: 'KP', own: /\b(?:North Korea\w*|DPRK|Pyongyang|Kim Jong)\b/ },
  { name: 'teleSUR', hosts: ['telesurtv.net', 'telesurenglish.net'], country: 'VE', own: /\b(?:Venezuela\w*|Caracas|Maduro)\b/ },
  { name: 'Prensa Latina / Granma', hosts: ['prensa-latina.cu', 'plenglish.com', 'granma.cu'], country: 'CU', own: /\b(?:Cuba\w*|Havana|D(?:í|i)az-Canel)\b/ },
];

/**
 * News outlets: tier 2, never tier 1. Since 2026-12-20 the list is also what
 * makes a news site tier 2 at all: a domain missing from it is tier 3 at best
 * (`classifySource`), so an established newsroom the trackers cite belongs
 * here. Aliases let a source name without a URL be checked.
 */
export const MAJOR_OUTLETS: readonly MajorOutlet[] = [
  { name: 'Reuters', hosts: ['reuters.com'], aliases: ['reuters'] },
  { name: 'Associated Press', hosts: ['apnews.com'], aliases: ['ap', 'associated press', 'ap news'] },
  { name: 'AFP', hosts: ['afp.com'], aliases: ['afp', 'agence france-presse', 'agence france presse'] },
  { name: 'BBC', hosts: ['bbc.com', 'bbc.co.uk', 'bbci.co.uk'], aliases: ['bbc', 'bbc news', 'bbc world'] },
  { name: 'CNN', hosts: ['cnn.com'], aliases: ['cnn'] },
  { name: 'Al Jazeera', hosts: ['aljazeera.com', 'aljazeera.net', 'aje.news'], aliases: ['al jazeera', 'aljazeera', 'al jazeera english'] },
  { name: 'The New York Times', hosts: ['nytimes.com'], aliases: ['new york times', 'the new york times', 'nyt', 'nytimes'] },
  { name: 'The Wall Street Journal', hosts: ['wsj.com'], aliases: ['wall street journal', 'the wall street journal', 'wsj'] },
  { name: 'The Washington Post', hosts: ['washingtonpost.com'], aliases: ['washington post', 'the washington post'] },
  { name: 'The Guardian', hosts: ['theguardian.com'], aliases: ['the guardian', 'guardian'] },
  { name: 'Financial Times', hosts: ['ft.com'], aliases: ['financial times', 'ft'] },
  { name: 'Bloomberg', hosts: ['bloomberg.com'], aliases: ['bloomberg'] },
  { name: 'The Economist', hosts: ['economist.com'], aliases: ['the economist', 'economist'] },
  { name: 'NPR', hosts: ['npr.org'], aliases: ['npr'] },
  { name: 'PBS', hosts: ['pbs.org'], aliases: ['pbs', 'pbs newshour'] },
  { name: 'CBS News', hosts: ['cbsnews.com'], aliases: ['cbs', 'cbs news'] },
  { name: 'NBC News', hosts: ['nbcnews.com'], aliases: ['nbc', 'nbc news'] },
  { name: 'ABC News', hosts: ['abcnews.go.com', 'abcnews.com'], aliases: ['abc news'] },
  { name: 'Fox News', hosts: ['foxnews.com'], aliases: ['fox news'] },
  { name: 'CNBC', hosts: ['cnbc.com'], aliases: ['cnbc'] },
  { name: 'Politico', hosts: ['politico.com', 'politico.eu'], aliases: ['politico'] },
  { name: 'Axios', hosts: ['axios.com'], aliases: ['axios'] },
  { name: 'The Hill', hosts: ['thehill.com'], aliases: ['the hill'] },
  { name: 'Time', hosts: ['time.com'], aliases: ['time magazine'] },
  { name: 'USA Today', hosts: ['usatoday.com'], aliases: ['usa today'] },
  { name: 'Los Angeles Times', hosts: ['latimes.com'], aliases: ['los angeles times', 'la times'] },
  { name: 'Le Monde', hosts: ['lemonde.fr'], aliases: ['le monde'] },
  { name: 'Le Figaro', hosts: ['lefigaro.fr'], aliases: ['le figaro'] },
  { name: 'France 24', hosts: ['france24.com'], aliases: ['france 24', 'france24'] },
  { name: 'RFI', hosts: ['rfi.fr'], aliases: ['rfi'] },
  { name: 'Deutsche Welle', hosts: ['dw.com'], aliases: ['dw', 'deutsche welle'] },
  { name: 'Der Spiegel', hosts: ['spiegel.de'], aliases: ['der spiegel', 'spiegel'] },
  { name: 'El País', hosts: ['elpais.com'], aliases: ['el país', 'el pais'] },
  { name: 'Euronews', hosts: ['euronews.com'], aliases: ['euronews'] },
  { name: 'The Independent', hosts: ['independent.co.uk'], aliases: ['the independent'] },
  { name: 'The Telegraph', hosts: ['telegraph.co.uk'], aliases: ['the telegraph'] },
  { name: 'Sky News', hosts: ['news.sky.com'], aliases: ['sky news'] },
  { name: 'The Times of Israel', hosts: ['timesofisrael.com'], aliases: ['times of israel', 'the times of israel'] },
  { name: 'Haaretz', hosts: ['haaretz.com'], aliases: ['haaretz'] },
  { name: 'The Jerusalem Post', hosts: ['jpost.com'], aliases: ['jerusalem post', 'the jerusalem post'] },
  { name: 'Ynet', hosts: ['ynetnews.com'], aliases: ['ynet', 'ynetnews'] },
  { name: 'The Kyiv Independent', hosts: ['kyivindependent.com'], aliases: ['kyiv independent', 'the kyiv independent'] },
  { name: 'Kyiv Post', hosts: ['kyivpost.com'], aliases: ['kyiv post'] },
  { name: 'Ukrinform', hosts: ['ukrinform.net', 'ukrinform.ua'], aliases: ['ukrinform'] },
  { name: 'Ukrainska Pravda', hosts: ['pravda.com.ua'], aliases: ['ukrainska pravda'] },
  { name: 'The Moscow Times', hosts: ['themoscowtimes.com'], aliases: ['moscow times', 'the moscow times'] },
  { name: 'TASS', hosts: ['tass.com', 'tass.ru'], aliases: ['tass'] },
  { name: 'Xinhua', hosts: ['xinhuanet.com', 'news.cn'], aliases: ['xinhua'] },
  { name: 'South China Morning Post', hosts: ['scmp.com'], aliases: ['south china morning post', 'scmp'] },
  { name: 'The Japan Times', hosts: ['japantimes.co.jp'], aliases: ['japan times', 'the japan times'] },
  { name: 'Nikkei', hosts: ['nikkei.com'], aliases: ['nikkei', 'nikkei asia'] },
  { name: 'Yonhap', hosts: ['yna.co.kr'], aliases: ['yonhap'] },
  { name: 'The Korea Herald', hosts: ['koreaherald.com'], aliases: ['korea herald', 'the korea herald'] },
  { name: 'The Straits Times', hosts: ['straitstimes.com'], aliases: ['straits times', 'the straits times'] },
  { name: 'The Hindu', hosts: ['thehindu.com'], aliases: ['the hindu'] },
  { name: 'Hindustan Times', hosts: ['hindustantimes.com'], aliases: ['hindustan times'] },
  { name: 'The Times of India', hosts: ['timesofindia.indiatimes.com'], aliases: ['times of india', 'the times of india'] },
  { name: 'Dawn', hosts: ['dawn.com'], aliases: ['dawn'] },
  { name: 'Arab News', hosts: ['arabnews.com'], aliases: ['arab news'] },
  { name: 'The National', hosts: ['thenationalnews.com'], aliases: ['the national'] },
  { name: 'Middle East Eye', hosts: ['middleeasteye.net'], aliases: ['middle east eye'] },
  { name: 'Al-Monitor', hosts: ['al-monitor.com'], aliases: ['al-monitor', 'al monitor'] },
  { name: 'Infobae', hosts: ['infobae.com'], aliases: ['infobae'] },
  { name: 'El Universal', hosts: ['eluniversal.com.mx'], aliases: ['el universal'] },
  { name: 'La Jornada', hosts: ['jornada.com.mx'], aliases: ['la jornada'] },
  { name: 'El Financiero', hosts: ['elfinanciero.com.mx'], aliases: ['el financiero'] },
  { name: 'Proceso', hosts: ['proceso.com.mx'], aliases: ['proceso'] },
  { name: 'Milenio', hosts: ['milenio.com'], aliases: ['milenio'] },
  { name: 'Folha de S.Paulo', hosts: ['folha.uol.com.br'], aliases: ['folha de s.paulo', 'folha'] },
  { name: 'g1 / Globo', hosts: ['globo.com'], aliases: ['g1', 'globo'] },
  { name: 'CBC', hosts: ['cbc.ca'], aliases: ['cbc', 'cbc news'] },
  { name: 'ABC (Australia)', hosts: ['abc.net.au'], aliases: ['abc australia'] },

  // National and regional outlets (2026-12-20 audit, round 3 agents #6). An
  // unlisted host is tier 3 since then, so the established newsrooms the
  // trackers cite most are listed here: newspapers of record, public
  // broadcasters and national news agencies, each cited at least twice in
  // Sep-Dec 2026 or polled by the light scan. Not listed on purpose: advocacy
  // and partisan sites (Middle East Monitor, IMEMC, Palinfo, Antiwar.com,
  // Israel National News, Euromaidan Press), state-run TeleSUR, aggregating
  // or anonymous local portals (Rio Times, Línea Directa, Los Noticieristas,
  // Sinaloa Hoy), blogs (Electrek) and US local TV stations.
  // — Latin America
  { name: 'Clarín', hosts: ['clarin.com'], aliases: ['clarín', 'clarin'] },
  { name: 'La Nación (Argentina)', hosts: ['lanacion.com.ar'], aliases: ['la nación argentina', 'la nacion argentina'] },
  { name: 'Página/12', hosts: ['pagina12.com.ar'], aliases: ['página/12', 'pagina 12', 'página 12'] },
  { name: 'Buenos Aires Times', hosts: ['batimes.com.ar'], aliases: ['buenos aires times'] },
  { name: 'Excélsior', hosts: ['excelsior.com.mx'], aliases: ['excélsior', 'excelsior'] },
  { name: 'Reforma', hosts: ['reforma.com'], aliases: ['reforma'] },
  { name: 'Animal Político', hosts: ['animalpolitico.com'], aliases: ['animal político', 'animal politico'] },
  { name: 'Aristegui Noticias', hosts: ['aristeguinoticias.com'], aliases: ['aristegui noticias', 'aristegui'] },
  { name: 'El Heraldo de México', hosts: ['heraldodemexico.com.mx'], aliases: ['el heraldo de méxico', 'el heraldo de mexico'] },
  { name: 'La Razón (México)', hosts: ['razon.com.mx'], aliases: ['la razón de méxico', 'la razon de mexico'] },
  { name: 'Expansión', hosts: ['expansion.mx'], aliases: ['expansión', 'expansion política', 'expansión política'] },
  { name: 'N+', hosts: ['nmas.com.mx'], aliases: ['n+', 'nmas'] },
  { name: 'Uno TV', hosts: ['unotv.com'], aliases: ['uno tv', 'unotv'] },
  { name: 'El Informador', hosts: ['informador.mx'], aliases: ['el informador', 'informador'] },
  { name: 'Vanguardia', hosts: ['vanguardia.com.mx'], aliases: ['vanguardia mx'] },
  { name: 'El Imparcial', hosts: ['elimparcial.com'], aliases: ['el imparcial'] },
  { name: 'Noroeste', hosts: ['noroeste.com.mx'], aliases: ['noroeste'] },
  { name: 'Mexico News Daily', hosts: ['mexiconewsdaily.com'], aliases: ['mexico news daily'] },
  { name: 'El Tiempo', hosts: ['eltiempo.com'], aliases: ['el tiempo'] },
  { name: 'El Espectador', hosts: ['elespectador.com'], aliases: ['el espectador'] },
  { name: 'El Mercurio / Emol', hosts: ['emol.com'], aliases: ['emol', 'el mercurio'] },
  { name: 'La Tercera', hosts: ['latercera.com'], aliases: ['la tercera'] },
  { name: 'BioBioChile', hosts: ['biobiochile.cl'], aliases: ['biobiochile', 'radio bío-bío', 'radio bio-bio'] },
  { name: 'El Mostrador', hosts: ['elmostrador.cl'], aliases: ['el mostrador'] },
  { name: 'La República (Perú)', hosts: ['larepublica.pe'], aliases: ['la república perú', 'la republica peru'] },
  { name: 'El Comercio (Perú)', hosts: ['elcomercio.pe'], aliases: ['el comercio perú', 'el comercio peru'] },
  { name: 'El Universo', hosts: ['eluniverso.com'], aliases: ['el universo'] },
  { name: 'Primicias', hosts: ['primicias.ec'], aliases: ['primicias'] },
  { name: 'Estadão', hosts: ['estadao.com.br'], aliases: ['estadão', 'estadao', 'o estado de s. paulo'] },
  // — Africa
  { name: 'Radio Okapi', hosts: ['radiookapi.net'], aliases: ['radio okapi'] },
  { name: 'Actualite.cd', hosts: ['actualite.cd'], aliases: ['actualite.cd', 'actualité.cd'] },
  { name: 'Sudan Tribune', hosts: ['sudantribune.com'], aliases: ['sudan tribune'] },
  { name: 'Radio Dabanga', hosts: ['dabangasudan.org'], aliases: ['radio dabanga', 'dabanga'] },
  { name: 'Radio Tamazuj', hosts: ['radiotamazuj.org'], aliases: ['radio tamazuj'] },
  { name: 'Africanews', hosts: ['africanews.com'], aliases: ['africanews'] },
  { name: 'Premium Times', hosts: ['premiumtimesng.com'], aliases: ['premium times'] },
  { name: 'Punch', hosts: ['punchng.com'], aliases: ['punch', 'the punch'] },
  { name: 'Daily Nation', hosts: ['nation.africa'], aliases: ['daily nation', 'nation africa'] },
  { name: 'News24', hosts: ['news24.com'], aliases: ['news24'] },
  { name: 'TimesLIVE', hosts: ['timeslive.co.za'], aliases: ['timeslive', 'times live'] },
  { name: 'Daily Maverick', hosts: ['dailymaverick.co.za'], aliases: ['daily maverick'] },
  { name: 'Mail & Guardian', hosts: ['mg.co.za'], aliases: ['mail & guardian', 'mail and guardian'] },
  { name: 'Ahram Online', hosts: ['ahram.org.eg'], aliases: ['ahram online', 'al-ahram', 'al ahram'] },
  { name: 'Daily News Egypt', hosts: ['dailynewsegypt.com'], aliases: ['daily news egypt'] },
  { name: 'Libya Herald', hosts: ['libyaherald.com'], aliases: ['libya herald'] },
  { name: 'Hiiraan Online', hosts: ['hiiraan.com'], aliases: ['hiiraan online', 'hiiraan'] },
  { name: 'Garowe Online', hosts: ['garoweonline.com'], aliases: ['garowe online'] },
  // — Middle East, Turkey, Iran
  { name: 'Anadolu Agency', hosts: ['aa.com.tr'], aliases: ['anadolu', 'anadolu agency', 'anadolu ajansı'] },
  { name: 'Daily Sabah', hosts: ['dailysabah.com'], aliases: ['daily sabah'] },
  { name: 'Hürriyet Daily News', hosts: ['hurriyetdailynews.com'], aliases: ['hürriyet daily news', 'hurriyet daily news'] },
  { name: 'Asharq Al-Awsat', hosts: ['aawsat.com'], aliases: ['asharq al-awsat', 'asharq al awsat'] },
  { name: 'Al Arabiya', hosts: ['alarabiya.net'], aliases: ['al arabiya', 'al arabiya english'] },
  { name: 'Gulf News', hosts: ['gulfnews.com'], aliases: ['gulf news'] },
  { name: 'The New Arab', hosts: ['newarab.com'], aliases: ['the new arab', 'new arab'] },
  { name: 'Naharnet', hosts: ['naharnet.com'], aliases: ['naharnet'] },
  { name: "L'Orient Today", hosts: ['lorientlejour.com', 'today.lorientlejour.com'], aliases: ["l'orient today", "l'orient-le jour", "l'orient le jour"] },
  { name: 'WAFA', hosts: ['wafa.ps'], aliases: ['wafa', 'wafa news agency'] },
  { name: 'Shafaq News', hosts: ['shafaq.com'], aliases: ['shafaq news', 'shafaq'] },
  { name: 'Rudaw', hosts: ['rudaw.net'], aliases: ['rudaw'] },
  { name: 'Iran International', hosts: ['iranintl.com'], aliases: ['iran international'] },
  // — South and East Asia
  { name: 'The Express Tribune', hosts: ['tribune.com.pk'], aliases: ['express tribune', 'the express tribune'] },
  { name: 'Geo News', hosts: ['geo.tv'], aliases: ['geo news', 'geo tv'] },
  { name: 'The Nation (Pakistan)', hosts: ['nation.com.pk'], aliases: ['the nation pakistan'] },
  { name: 'Associated Press of Pakistan', hosts: ['app.com.pk'], aliases: ['associated press of pakistan'] },
  { name: 'The Tribune (India)', hosts: ['tribuneindia.com'], aliases: ['the tribune india', 'tribune india'] },
  { name: 'The Indian Express', hosts: ['indianexpress.com'], aliases: ['indian express', 'the indian express'] },
  { name: 'NDTV', hosts: ['ndtv.com'], aliases: ['ndtv'] },
  { name: 'ThePrint', hosts: ['theprint.in'], aliases: ['theprint', 'the print'] },
  { name: 'Outlook India', hosts: ['outlookindia.com'], aliases: ['outlook india'] },
  { name: 'The Week (India)', hosts: ['theweek.in'], aliases: ['the week india'] },
  { name: 'Business Standard', hosts: ['business-standard.com'], aliases: ['business standard'] },
  { name: 'ANI', hosts: ['aninews.in'], aliases: ['ani', 'asian news international'] },
  { name: 'The Daily Star (Bangladesh)', hosts: ['thedailystar.net'], aliases: ['the daily star bangladesh'] },
  { name: 'The Kathmandu Post', hosts: ['kathmandupost.com'], aliases: ['kathmandu post', 'the kathmandu post'] },
  { name: 'Taipei Times', hosts: ['taipeitimes.com'], aliases: ['taipei times'] },
  { name: 'Focus Taiwan (CNA)', hosts: ['focustaiwan.tw'], aliases: ['focus taiwan', 'central news agency'] },
  { name: 'The Korea Times', hosts: ['koreatimes.co.kr'], aliases: ['korea times', 'the korea times'] },
  { name: 'Korea JoongAng Daily', hosts: ['koreajoongangdaily.joins.com', 'koreajoongangdaily.com'], aliases: ['korea joongang daily', 'joongang daily'] },
  { name: 'SBS (Korea)', hosts: ['news.sbs.co.kr'], aliases: ['sbs news korea'] },
  { name: 'Seoul Economic Daily', hosts: ['sedaily.com'], aliases: ['seoul economic daily'] },
  { name: 'Kyodo News', hosts: ['kyodonews.net'], aliases: ['kyodo', 'kyodo news'] },
  { name: 'NHK', hosts: ['nhk.or.jp'], aliases: ['nhk', 'nhk world'] },
  { name: 'The Asahi Shimbun', hosts: ['asahi.com'], aliases: ['asahi shimbun', 'the asahi shimbun', 'asahi'] },
  { name: 'The Star (Malaysia)', hosts: ['thestar.com.my'], aliases: ['the star malaysia'] },
  { name: 'Malay Mail', hosts: ['malaymail.com'], aliases: ['malay mail'] },
  { name: 'Free Malaysia Today', hosts: ['freemalaysiatoday.com'], aliases: ['free malaysia today'] },
  { name: 'Bernama', hosts: ['bernama.com'], aliases: ['bernama'] },
  { name: 'The Philippine Star', hosts: ['philstar.com'], aliases: ['philstar', 'the philippine star', 'philippine star'] },
  { name: 'GMA News', hosts: ['gmanetwork.com'], aliases: ['gma news', 'gma network'] },
  { name: 'Philippine Daily Inquirer', hosts: ['inquirer.net'], aliases: ['inquirer', 'philippine daily inquirer'] },
  { name: 'Rappler', hosts: ['rappler.com'], aliases: ['rappler'] },
  { name: 'The Manila Times', hosts: ['manilatimes.net'], aliases: ['manila times', 'the manila times'] },
  { name: 'Bangkok Post', hosts: ['bangkokpost.com'], aliases: ['bangkok post'] },
  { name: 'The Nation (Thailand)', hosts: ['nationthailand.com'], aliases: ['the nation thailand'] },
  { name: 'Khmer Times', hosts: ['khmertimeskh.com'], aliases: ['khmer times'] },
  { name: 'The Irrawaddy', hosts: ['irrawaddy.com'], aliases: ['the irrawaddy', 'irrawaddy'] },
  { name: 'DVB', hosts: ['dvb.no'], aliases: ['dvb', 'democratic voice of burma'] },
  { name: 'The Diplomat', hosts: ['thediplomat.com'], aliases: ['the diplomat'] },
  // — Europe, Russia, Ukraine, North America, Oceania
  { name: 'The Irish Times', hosts: ['irishtimes.com'], aliases: ['irish times', 'the irish times'] },
  { name: 'RTÉ', hosts: ['rte.ie'], aliases: ['rté', 'rte', 'rté news'] },
  { name: 'ITV News', hosts: ['itv.com'], aliases: ['itv', 'itv news'] },
  { name: 'Meduza', hosts: ['meduza.io'], aliases: ['meduza'] },
  { name: 'Radio Free Europe/Radio Liberty', hosts: ['rferl.org'], aliases: ['rfe/rl', 'radio free europe', 'radio liberty'] },
  { name: 'NV (Novoye Vremya)', hosts: ['nv.ua'], aliases: ['nv', 'new voice of ukraine'] },
  { name: 'Militarnyi', hosts: ['militarnyi.com'], aliases: ['militarnyi'] },
  { name: 'Telex', hosts: ['telex.hu'], aliases: ['telex'] },
  { name: 'UPI', hosts: ['upi.com'], aliases: ['upi', 'united press international'] },
  { name: 'U.S. News & World Report', hosts: ['usnews.com'], aliases: ['us news', 'u.s. news', 'u.s. news & world report'] },
  { name: 'The Washington Times', hosts: ['washingtontimes.com'], aliases: ['washington times', 'the washington times'] },
  { name: 'Newsweek', hosts: ['newsweek.com'], aliases: ['newsweek'] },
  { name: 'Fortune', hosts: ['fortune.com'], aliases: ['fortune'] },
  { name: 'STAT', hosts: ['statnews.com'], aliases: ['stat', 'stat news'] },
  { name: 'Stars and Stripes', hosts: ['stripes.com'], aliases: ['stars and stripes'] },
  { name: 'CTV News', hosts: ['ctvnews.ca'], aliases: ['ctv', 'ctv news'] },
  { name: 'Global News', hosts: ['globalnews.ca'], aliases: ['global news'] },
  { name: 'SpaceNews', hosts: ['spacenews.com'], aliases: ['spacenews', 'space news'] },
  { name: 'BNO News', hosts: ['bnonews.com'], aliases: ['bno news', 'bno'] },
  { name: 'The Intercept', hosts: ['theintercept.com'], aliases: ['the intercept'] },
  { name: 'Billboard', hosts: ['billboard.com'], aliases: ['billboard'] },
  { name: 'Spaceflight Now', hosts: ['spaceflightnow.com'], aliases: ['spaceflight now'] },
  { name: 'SBS News (Australia)', hosts: ['sbs.com.au'], aliases: ['sbs news'] },
  { name: 'The Sydney Morning Herald', hosts: ['smh.com.au'], aliases: ['sydney morning herald', 'the sydney morning herald'] },
];

/** Think tanks, NGOs and research bodies: tier 3 at best. */
export const INSTITUTIONAL_HOSTS: readonly string[] = [
  'csis.org', 'understandingwar.org', 'criticalthreats.org', 'hrw.org', 'amnesty.org',
  'crisisgroup.org', 'acleddata.com', 'sipri.org', 'brookings.edu', 'rand.org',
  'chathamhouse.org', 'iiss.org', 'cfr.org', 'atlanticcouncil.org', 'carnegieendowment.org',
  'rusi.org', 'msf.org', 'savethechildren.org', 'oxfam.org', 'icij.org', 'bellingcat.com',
  'airwars.org', 'globalsecurity.org', 'fdd.org', 'washingtoninstitute.org', 'lowyinstitute.org',
  'reliefweb.int', // OCHA's portal republishing agencies' and NGOs' reports (never official: OFFICIAL_EXCEPTIONS)
];

/** Lowercase, strip `www.`, `m.` and a trailing dot. `null` when the URL does not parse. */
export function hostOf(url: string | undefined | null): string | null {
  if (!url || typeof url !== 'string') return null;
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    return null;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  let h = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (h.startsWith('www.')) h = h.slice(4);
  else if (h.startsWith('m.')) h = h.slice(2);
  return h || null;
}

/** `host` is `domain` or a subdomain of it. */
export function hostMatches(host: string, domain: string): boolean {
  return host === domain || host.endsWith(`.${domain}`);
}

function inList(host: string, list: readonly string[]): boolean {
  return list.some((d) => hostMatches(host, d));
}

export function isOfficialHost(host: string): boolean {
  if (inList(host, OFFICIAL_EXCEPTIONS)) return false;
  if (inList(host, OFFICIAL_HOSTS) || inList(host, PRIMARY_PUBLICATION_HOSTS)) return true;
  if (OFFICIAL_HOST_SUFFIXES.some((s) => host.endsWith(s) || host === s.slice(1))) return true;
  return OFFICIAL_SECOND_LEVEL.test(host);
}

/** A company's or organisation's own release, on its newsroom or a release wire. */
export function isReleaseHost(host: string): boolean {
  return inList(host, RELEASE_HOSTS) || (ISSUER_SUBDOMAINS.test(host) && !isOfficialHost(host));
}

export function isAggregatorHost(host: string): boolean {
  return inList(host, AGGREGATOR_HOSTS);
}

export function majorOutletForHost(host: string): MajorOutlet | null {
  return MAJOR_OUTLETS.find((o) => o.hosts.some((d) => hostMatches(host, d))) ?? null;
}

/** First segment of a source name, lowercased: "Reuters / AP" → "reuters". */
function leadName(name: string): string {
  return name
    .toLowerCase()
    .split(/\s*(?:[/;,|(]|\s[-–—]\s|\bvia\b)\s*/)[0]
    .trim();
}

export function majorOutletForName(name: string): MajorOutlet | null {
  const lead = leadName(name);
  if (!lead) return null;
  return MAJOR_OUTLETS.find((o) => o.aliases.includes(lead)) ?? null;
}

/** The host a source speaks from: the page's, a Bluesky account's own domain, or the outlet Google News names. */
export function publisherHost(source: { name?: unknown; url?: unknown }): string | null {
  const url = typeof source.url === 'string' ? source.url : null;
  const host = hostOf(url);
  if (host === 'news.google.com') {
    const outlet = outletBehindGoogleNews(source.name);
    return (outlet && majorOutletForName(outlet)?.hosts[0]) || null;
  }
  if (host) return blueskyDomainHandle(url) ?? host;
  return (typeof source.name === 'string' && majorOutletForName(source.name)?.hosts[0]) || null;
}

/** The government behind the outlet, when one owns, runs or mainly funds it. */
export function stateAgencyOf(source: { name?: unknown; url?: unknown }): StateAgency | null {
  const host = publisherHost(source);
  return (host && STATE_AGENCIES.find((a) => a.hosts.some((d) => hostMatches(host, d)))) || null;
}

/** Is this a state outlet telling what concerns its own government? */
export function speaksForItself(source: { name?: unknown; url?: unknown }, text: string): boolean {
  return stateAgencyOf(source)?.own.test(text) ?? false;
}

/**
 * The handle of a `bsky.app/profile/<handle>/...` URL when it is a domain
 * handle (`reuters.com`), lowercased; null for any other URL and for
 * `*.bsky.social`, bare and `did:` handles, which prove nothing about who
 * posts. The light scan's publisherOf (scripts/lib/alert-format.ts) reads
 * the same handle.
 */
export function blueskyDomainHandle(url: string | undefined | null): string | null {
  if (hostOf(url) !== 'bsky.app') return null;
  let path: string[];
  try {
    path = new URL(String(url).trim()).pathname.split('/').filter(Boolean);
  } catch {
    return null;
  }
  if (path[0] !== 'profile' || !path[1]) return null;
  const handle = decodeURIComponent(path[1]).toLowerCase().replace(/^@/, '');
  if (handle.startsWith('did:') || !handle.includes('.') || handle.endsWith('.bsky.social')) return null;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(handle) ? handle : null;
}

function rule(kind: SourceKind, bestTier: Tier, host: string | null, by: SourceClassification['by'], text: string): SourceClassification {
  return { kind, bestTier, host, by, rule: text };
}

/**
 * Classify one source. The URL decides when there is one; the name is only
 * consulted without a URL, and on a Google News link, where it is the only
 * record of who published.
 */
export function classifySource(source: { name?: unknown; url?: unknown }): SourceClassification {
  const name = typeof source.name === 'string' ? source.name : '';
  const host = hostOf(typeof source.url === 'string' ? source.url : null);

  if (host) {
    if (host === 'news.google.com') {
      const outlet = outletBehindGoogleNews(name);
      const own = outlet ? classifySource({ name: outlet }) : null;
      if (outlet && own?.kind === 'major-outlet') return rule('major-outlet', 2, host, 'name', `${outlet}, as named by Google News: ${own.rule}`);
      if (outlet && own?.kind === 'unknown') return rule('unknown', 3, host, 'name', `${outlet}, as named by Google News, is not a listed outlet: tier 3 at best`);
    }
    if (isAggregatorHost(host)) return rule('aggregator', 4, host, 'host', `${host} is an aggregator: tier 4 until the original outlet's URL is cited`);
    if (inList(host, REFERENCE_HOSTS)) return rule('reference', 4, host, 'host', `${host} is a wiki: tier 4`);
    if (inList(host, SOCIAL_HOSTS)) {
      const handle = blueskyDomainHandle(typeof source.url === 'string' ? source.url : null);
      const own = handle ? classifySource({ url: `https://${handle}/` }) : null;
      if (own && (own.kind === 'official' || own.kind === 'major-outlet' || own.kind === 'institutional')) {
        return rule(own.kind, own.bestTier, host, 'host', `Bluesky account ${handle} (domain-verified handle): ${own.rule}`);
      }
      return rule('social', 4, host, 'host', `${host} is a social/blog platform: tier 4`);
    }
    if (isOfficialHost(host)) return rule('official', 1, host, 'host', `${host} is on the official allowlist`);
    const outlet = majorOutletForHost(host);
    if (outlet) return rule('major-outlet', 2, host, 'host', `${outlet.name} is a news outlet: tier 2, never tier 1`);
    if (isReleaseHost(host)) return rule('institutional', 3, host, 'host', `${host} carries the issuer's own release: tier 3, whoever issues it`);
    if (inList(host, INSTITUTIONAL_HOSTS)) return rule('institutional', 3, host, 'host', `${host} is institutional: tier 3`);
    return rule('unknown', 3, host, 'host', `${host} is not a listed outlet or official domain: tier 3 at best`);
  }

  if (name) {
    if (AGGREGATOR_NAME_PATTERNS.some((p) => p.test(name))) return rule('aggregator', 4, null, 'name', `"${name}" names an aggregator: tier 4`);
    if (REFERENCE_NAME_PATTERNS.some((p) => p.test(name))) return rule('reference', 4, null, 'name', `"${name}" names a wiki: tier 4`);
    if (SOCIAL_NAME_PATTERNS.some((p) => p.test(name))) return rule('social', 4, null, 'name', `"${name}" names a social platform: tier 4`);
    const outlet = majorOutletForName(name);
    if (outlet) return rule('major-outlet', 2, null, 'name', `${outlet.name} is a news outlet: tier 2, never tier 1`);
  }
  // No URL and an unrecognised name: nothing the table can verify. Leave the
  // declared tier alone rather than guess.
  return rule('unknown', 1, null, 'none', 'no URL and no recognised name: not checkable');
}

export interface TierViolation {
  classification: SourceClassification;
  declared: Tier;
  /** `error` when the table is certain, `warning` when it is an allowlist gap. */
  severity: 'error' | 'warning';
  message: string;
}

/**
 * Compare a declared tier with the table. Returns null when the declared tier
 * is allowed (equal to or weaker than `bestTier`). Claiming a weaker tier than
 * the table allows is never an error: under-claiming is honest.
 */
export function checkSourceTier(source: { name?: unknown; url?: unknown; tier?: unknown }): TierViolation | null {
  const declared = source.tier;
  if (declared !== 1 && declared !== 2 && declared !== 3 && declared !== 4) return null;
  const c = classifySource(source);
  if (declared >= c.bestTier) return null;
  // An unlisted domain at tier 1 may be an official site the allowlist has not
  // met yet (an observatory, a company's own release). Report, do not condemn.
  const severity: TierViolation['severity'] = c.kind === 'unknown' || c.kind === 'institutional' ? 'warning' : 'error';
  return {
    classification: c,
    declared,
    severity,
    message: `tier ${declared} claimed, table allows tier ${c.bestTier} at best — ${c.rule}`,
  };
}

/**
 * The table as prompt text. Prompts embed this verbatim so the model applies
 * the same rules the checks enforce.
 */
export function renderTierTableForPrompt(): string {
  const officialExamples = ['*.gov', '*.mil', '*.int', 'gov.uk / gob.mx / gouv.fr / go.jp style domains', 'un.org', 'who.int', 'iaea.org', 'kremlin.ru', 'idf.il'];
  const lines = [
    'SOURCE TIER TABLE (fixed; the checks reject anything else):',
    `- Tier 1 — ${TIER_SCALE[1]} Only these domains qualify: ${officialExamples.join(', ')} and the other allowlisted official domains. No other domain is tier 1.`,
    `- Tier 2 — ${TIER_SCALE[2]} Only the listed outlets are tier 2: ${MAJOR_OUTLETS.map((o) => o.hosts[0]).join(', ')}.`,
    `- Tier 3 — ${TIER_SCALE[3]} Any news site or domain NOT listed above is also tier 3 at best, however well known it seems.`,
    `- Tier 4 — ${TIER_SCALE[4]}`,
    `- Aggregator domains, always tier 4: ${AGGREGATOR_HOSTS.filter((h) => h !== 'google.com').join(', ')}. Open the article and cite the original outlet's own URL instead (search its headline on the outlet's site).`,
    '- Google News only: when you cannot find the original, name the source "<Outlet> (via Google News)", with the outlet the item names, and give it that outlet\'s tier (listed: 2; unlisted: 3). Without an outlet it stays tier 4.',
    `- Social and wiki domains, always tier 4: ${[...SOCIAL_HOSTS.slice(0, 10), ...REFERENCE_HOSTS.slice(0, 2)].join(', ')} and similar.`,
    '- One exception: a Bluesky post by an account whose handle is a listed outlet\'s or official domain (bsky.app/profile/reuters.com/..., bsky.app/profile/apnews.com/...) is that outlet speaking: give it the outlet\'s tier (Reuters, AP, Al Jazeera: tier 2). Any other Bluesky account (*.bsky.social, unlisted domains) is tier 4.',
    `- State outlets (${STATE_AGENCIES.map((a) => a.name.split(' / ')[0]).join(', ')}...) are not an independent source for what concerns their own government: find another outlet for it.`,
    '- `tier` is the tier of the page you cite (its URL), not of whoever that page quotes: Reuters quoting the Pentagon is tier 2.',
  ];
  return lines.join('\n');
}
