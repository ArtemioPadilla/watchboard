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
 *     intergovernmental bodies). Any other domain can be tier 2 at best.
 *   - Aggregators (Google News, Yahoo, MSN, AllAfrica...) are fixed at tier 4:
 *     they are where a story was found, not who reported it.
 *   - Social platforms and wikis are tier 4. One exception: a Bluesky post
 *     by an account whose handle is a listed outlet's or official domain
 *     (`bsky.app/profile/reuters.com/...`) is that outlet speaking — Bluesky
 *     verifies a domain handle against the domain — so it gets the domain's
 *     tier. Any other Bluesky account stays tier 4.
 *   - Known major outlets are tier 2 — never tier 1.
 *   - Known institutional sources (think tanks, NGOs, universities) are
 *     tier 3 at best.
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
  | 'unknown'; // anything else: tier 2 at best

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
  3: 'Institutional: think tanks, NGOs, research groups and universities (CSIS, ISW, HRW, Amnesty...).',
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
  // Parliaments, courts, election and investigation bodies on generic domains
  'parliament.uk', 'government.se', 'electoralcommission.org.uk', 'senado.cl',
  'prosecutionservice.nl', 'onderzoeksraad.nl', 'auswaertiges-amt.de', 'pancanal.com',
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
 * Primary research and issuers' own releases: a peer-reviewed paper is the
 * primary record of its finding, and a release on a wire service is the
 * issuer's own words.
 */
export const PRIMARY_PUBLICATION_HOSTS: readonly string[] = [
  'nature.com', 'science.org', 'nejm.org', 'thelancet.com', 'cell.com', 'bmj.com',
  'jamanetwork.com', 'pnas.org', 'doi.org',
  'prnewswire.com', 'globenewswire.com', 'businesswire.com',
];

/** Subdomains a company uses for its own releases: primary for its own announcements. */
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

/**
 * Major outlets: tier 2, never tier 1. Listed so a tier 1 label on them is a
 * certain error rather than a guess. An outlet missing from this list is
 * still capped at tier 2 by the allowlist rule; listing it only makes the
 * report sharper and lets a name without a URL be checked.
 */
export const MAJOR_OUTLETS: readonly MajorOutlet[] = [
  { name: 'Reuters', hosts: ['reuters.com'], aliases: ['reuters'] },
  { name: 'Associated Press', hosts: ['apnews.com'], aliases: ['ap', 'associated press', 'ap news'] },
  { name: 'AFP', hosts: ['afp.com'], aliases: ['afp', 'agence france-presse', 'agence france presse'] },
  { name: 'BBC', hosts: ['bbc.com', 'bbc.co.uk'], aliases: ['bbc', 'bbc news', 'bbc world'] },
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
];

/** Think tanks, NGOs and research bodies: tier 3 at best. */
export const INSTITUTIONAL_HOSTS: readonly string[] = [
  'csis.org', 'understandingwar.org', 'criticalthreats.org', 'hrw.org', 'amnesty.org',
  'crisisgroup.org', 'acleddata.com', 'sipri.org', 'brookings.edu', 'rand.org',
  'chathamhouse.org', 'iiss.org', 'cfr.org', 'atlanticcouncil.org', 'carnegieendowment.org',
  'rusi.org', 'msf.org', 'savethechildren.org', 'oxfam.org', 'icij.org', 'bellingcat.com',
  'airwars.org', 'globalsecurity.org', 'fdd.org', 'washingtoninstitute.org', 'lowyinstitute.org',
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
  if (OFFICIAL_SECOND_LEVEL.test(host)) return true;
  return ISSUER_SUBDOMAINS.test(host);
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
 * consulted without a URL (a "Reuters" label on a news.google.com link is an
 * aggregator link, whatever it is called).
 */
export function classifySource(source: { name?: unknown; url?: unknown }): SourceClassification {
  const name = typeof source.name === 'string' ? source.name : '';
  const host = hostOf(typeof source.url === 'string' ? source.url : null);

  if (host) {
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
    if (inList(host, INSTITUTIONAL_HOSTS)) return rule('institutional', 3, host, 'host', `${host} is institutional: tier 3`);
    return rule('unknown', 2, host, 'host', `${host} is not on the official allowlist: tier 2 at best`);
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
    `- Tier 1 — ${TIER_SCALE[1]} Only these domains qualify: ${officialExamples.join(', ')} and the other allowlisted official domains. Every other domain is tier 2 at best.`,
    `- Tier 2 — ${TIER_SCALE[2]}`,
    `- Tier 3 — ${TIER_SCALE[3]}`,
    `- Tier 4 — ${TIER_SCALE[4]}`,
    `- Aggregator domains, always tier 4: ${AGGREGATOR_HOSTS.filter((h) => h !== 'google.com').join(', ')}. Open the article and cite the original outlet's own URL instead; if you cannot, the source stays tier 4 and does not support an event on its own.`,
    `- Social and wiki domains, always tier 4: ${[...SOCIAL_HOSTS.slice(0, 10), ...REFERENCE_HOSTS.slice(0, 2)].join(', ')} and similar.`,
    '- One exception: a Bluesky post by an account whose handle is a listed outlet\'s or official domain (bsky.app/profile/reuters.com/..., bsky.app/profile/apnews.com/...) is that outlet speaking: give it the outlet\'s tier (Reuters, AP, Al Jazeera: tier 2). Any other Bluesky account (*.bsky.social, unlisted domains) is tier 4.',
    '- `tier` is the tier of the page you cite (its URL), not of whoever that page quotes: Reuters quoting the Pentagon is tier 2.',
  ];
  return lines.join('\n');
}
