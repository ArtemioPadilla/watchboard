import type { TrackerConfig } from './tracker-config';

export type FeedLanguage = 'en' | 'es' | 'fr' | 'pt' | 'ar' | 'zh' | 'ja' | 'hi';

/**
 * One RSS/Atom/RDF feed the scans poll.
 *
 * `tier` is a hint and can only be worse than what the fixed table in
 * `source-tiers.ts` gives the feed's host: 1 only on the official allowlist,
 * 2 for a listed outlet, 3 for anything else, 4 for an aggregator
 * (tracker-feeds.test.ts holds every entry to that).
 *
 * Every URL here answered with dated items to the scans' own User-Agent
 * (`Watchboard/1.0 hourly-scan`, no browser string) on the day it was added;
 * a feed that only answers a browser is left out rather than spoofed. Whether
 * it keeps answering is the source-health monitor's job
 * (`scripts/lib/source-health.ts`): it alerts the private ops chat after 3
 * days without an item.
 */
export interface FeedSpec {
  url: string;
  tier: 1 | 2 | 3 | 4;
  lang: FeedLanguage;
}

/** A feed polled by the 15-minute light scan, with the short `source` id its
 *  candidates and the triage log carry. */
export interface LightFeed {
  url: string;
  tier: 1 | 2 | 3;
  source: string;
}

/**
 * Feeds the 15-minute light scan polls (no LLM). Kept short and fast: each
 * one is fetched every 15 minutes under a 15 s deadline, in parallel.
 *
 * Reuters is not here: feeds.reuters.com has served no RSS since 2020 and
 * failed 97 of 97 runs in the 2026-12 audit. Reuters, AP and a dozen other
 * outlets reach the scan through their Bluesky accounts (realtime-sources.ts),
 * which post 1–10 minutes after publication.
 */
export const LIGHT_FEEDS: LightFeed[] = [
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',                tier: 2, source: 'bbc' },
  // Google News items are tier 4 unless the outlet Google names in the title
  // is a listed one (publisherOf, scripts/lib/alert-format.ts): the hint
  // below is the best those can reach, not what an item gets.
  { url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',      tier: 2, source: 'google-news-en' },
  { url: 'https://news.google.com/rss?hl=es-419&gl=MX&ceid=MX:es-419', tier: 2, source: 'google-news-mx' },
  // Added 2026-12-20 (fast, dated, answer the scan's own User-Agent).
  { url: 'https://www.aljazeera.com/xml/rss/all.xml',                  tier: 2, source: 'aljazeera' },
  { url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',     tier: 1, source: 'un-news' },
  { url: 'https://rss.dw.com/xml/rss-en-world',                        tier: 2, source: 'dw' },
  { url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/america/portada', tier: 2, source: 'elpais-america' },
  { url: 'https://www.bbc.co.uk/mundo/index.xml',                      tier: 2, source: 'bbc-mundo' },
];

/** Broad feeds every heavy scan polls, whatever trackers are active. */
export const GENERAL_FEEDS: FeedSpec[] = [
  { url: 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml',     tier: 2, lang: 'en' },
  { url: 'https://www.theguardian.com/world/rss',                      tier: 2, lang: 'en' },
  { url: 'https://www.latimes.com/world-nation/rss2.0.xml',            tier: 2, lang: 'en' },
  { url: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',      tier: 4, lang: 'en' },
  { url: 'https://news.google.com/rss?hl=es-419&gl=MX&ceid=MX:es-419', tier: 4, lang: 'es' },
  { url: 'https://www.aljazeera.com/xml/rss/all.xml',                  tier: 2, lang: 'en' },
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml',                tier: 2, lang: 'en' },
  { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml',           tier: 2, lang: 'en' },
  { url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', tier: 2, lang: 'en' },
  { url: 'https://www.bbc.co.uk/mundo/index.xml',                      tier: 2, lang: 'es' },
  { url: 'https://www.france24.com/en/rss',                            tier: 2, lang: 'en' },
  { url: 'https://www.rfi.fr/en/rss',                                  tier: 2, lang: 'en' },
  { url: 'https://rss.dw.com/xml/rss-en-world',                        tier: 2, lang: 'en' },
  { url: 'https://www.middleeasteye.net/rss',                          tier: 2, lang: 'en' },
  { url: 'https://www.scmp.com/rss/91/feed',                           tier: 2, lang: 'en' },
  { url: 'https://www.japantimes.co.jp/feed/',                         tier: 2, lang: 'en' },
  { url: 'https://www.thehindu.com/news/international/feeder/default.rss', tier: 2, lang: 'en' },
  // Humanitarian and official. ReliefWeb answers 406 to some IPs (2 of 3
  // runner runs worked in Dec 2026); the health monitor says if it stops.
  { url: 'https://reliefweb.int/updates/rss.xml',                      tier: 3, lang: 'en' },
  { url: 'https://news.un.org/feed/subscribe/en/news/all/rss.xml',     tier: 1, lang: 'en' },
  // Security Council / General Assembly meeting coverage.
  { url: 'https://press.un.org/en/rss.xml',                            tier: 1, lang: 'en' },
  // Was /rss.xml, whose newest item was 66 days old (2026-12 audit).
  { url: 'https://www.thenewhumanitarian.org/rss/all.xml',             tier: 3, lang: 'en' },
  // Was elpais.com/rss/elpais/portada.xml: newest item July 2020, yet every
  // run counted it "ok". This is El País's current feed host.
  { url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/america/portada', tier: 2, lang: 'es' },
  { url: 'https://www.insightcrime.org/feed/',                         tier: 3, lang: 'en' },
  { url: 'https://www.borderreport.com/feed/',                         tier: 3, lang: 'en' },
];

/**
 * Country (ISO-2 code) → national outlets and official sources. tracker.json
 * carries `country` at the tracker root (e.g. `"country": "MX"`); adding a
 * tracker with one of these codes auto-extends the heavy scan's source list.
 * Only countries with an active tracker are polled.
 *
 * Removed 2026-12-20, each failing every heavy run: Animal Político (504),
 * Aristegui (serves HTML), El Universal (404), Indian Express (403 to the
 * runner), Times of Israel (403), News24 (404). Haaretz, Folha and the Kyiv
 * Independent moved to the URLs below.
 */
export const COUNTRY_FEEDS: Record<string, FeedSpec[]> = {
  MX: [
    { url: 'https://www.jornada.com.mx/rss/edicion.xml',                tier: 2, lang: 'es' },
    { url: 'https://www.elfinanciero.com.mx/arc/outboundfeeds/rss/?outputType=xml', tier: 2, lang: 'es' },
    { url: 'https://www.eleconomista.com.mx/rss/ultimas-noticias',      tier: 3, lang: 'es' },
    { url: 'https://www.reforma.com/rss/portada.xml',                   tier: 3, lang: 'es' },
    { url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/section/mexico/portada', tier: 2, lang: 'es' },
    { url: 'https://insightcrime.org/es/feed/',                         tier: 3, lang: 'es' },
  ],
  US: [
    { url: 'https://www.whitehouse.gov/news/feed/',                     tier: 1, lang: 'en' },
    { url: 'https://www.justice.gov/news/rss?m=1',                      tier: 1, lang: 'en' },
    { url: 'https://www.defense.gov/DesktopModules/ArticleCS/RSS.ashx?ContentType=9&Site=945&max=10', tier: 1, lang: 'en' },
    { url: 'https://www.npr.org/rss/rss.php?id=1004',                   tier: 2, lang: 'en' },
  ],
  CA: [
    { url: 'https://www.cbc.ca/webfeed/rss/rss-world',                  tier: 2, lang: 'en' },
  ],
  IN: [
    { url: 'https://www.thehindu.com/news/national/feeder/default.rss', tier: 2, lang: 'en' },
    { url: 'https://timesofindia.indiatimes.com/rssfeedstopstories.cms',tier: 2, lang: 'en' },
    { url: 'https://feeds.feedburner.com/ndtvnews-top-stories',         tier: 3, lang: 'en' },
  ],
  PK: [
    { url: 'https://www.dawn.com/feeds/home',                           tier: 2, lang: 'en' },
  ],
  IL: [
    { url: 'https://www.haaretz.com/srv/haaretz-latest-headlines',      tier: 2, lang: 'en' },
    { url: 'https://www.jpost.com/rss/rssfeedsfrontpage.aspx',          tier: 2, lang: 'en' },
  ],
  SA: [
    { url: 'https://www.arabnews.com/rss.xml',                          tier: 2, lang: 'en' },
  ],
  TR: [
    { url: 'https://www.dailysabah.com/rss/turkey',                     tier: 3, lang: 'en' },
    { url: 'https://www.hurriyetdailynews.com/rss.aspx',                tier: 3, lang: 'en' },
    { url: 'https://www.aa.com.tr/en/rss/default?cat=world',            tier: 3, lang: 'en' },
  ],
  AR: [
    { url: 'https://www.clarin.com/rss/lo-ultimo/',                     tier: 3, lang: 'es' },
    { url: 'https://www.lanacion.com.ar/arc/outboundfeeds/rss/?outputType=xml', tier: 3, lang: 'es' },
  ],
  BR: [
    // Was folha/rss091.xml (404 every run) and g1's general feed (441
    // candidates triaged in a week, 1 update).
    { url: 'https://feeds.folha.uol.com.br/emcimadahora/rss091.xml',    tier: 2, lang: 'pt' },
    { url: 'https://g1.globo.com/rss/g1/politica/',                     tier: 2, lang: 'pt' },
    { url: 'https://g1.globo.com/rss/g1/mundo/',                        tier: 2, lang: 'pt' },
    { url: 'https://agenciabrasil.ebc.com.br/rss/ultimasnoticias/feed.xml', tier: 3, lang: 'pt' },
  ],
  CO: [
    { url: 'https://www.eltiempo.com/rss/colombia.xml',                 tier: 3, lang: 'es' },
  ],
  PE: [
    { url: 'https://elcomercio.pe/arc/outboundfeeds/rss/?outputType=xml', tier: 3, lang: 'es' },
  ],
  EC: [
    { url: 'https://www.eluniverso.com/arc/outboundfeeds/rss/?outputType=xml', tier: 3, lang: 'es' },
  ],
  CL: [
    { url: 'https://www.latercera.com/arc/outboundfeeds/rss/?outputType=xml', tier: 3, lang: 'es' },
  ],
  VE: [
    { url: 'https://www.elnacional.com/feed/',                          tier: 3, lang: 'es' },
    { url: 'https://www.efectococuyo.com/feed/',                        tier: 3, lang: 'es' },
    { url: 'https://talcualdigital.com/feed/',                          tier: 3, lang: 'es' },
  ],
  CU: [
    { url: 'https://www.14ymedio.com/rss/',                             tier: 3, lang: 'es' },
  ],
  NI: [
    { url: 'https://confidencial.digital/feed/',                        tier: 3, lang: 'es' },
  ],
  PY: [
    { url: 'https://www.abc.com.py/arc/outboundfeeds/rss/?outputType=xml', tier: 3, lang: 'es' },
  ],
  ES: [
    { url: 'https://feeds.elpais.com/mrss-s/pages/ep/site/elpais.com/portada', tier: 2, lang: 'es' },
    { url: 'https://www.eldiario.es/rss/',                              tier: 3, lang: 'es' },
  ],
  FR: [
    { url: 'https://www.lemonde.fr/international/rss_full.xml',         tier: 2, lang: 'fr' },
    { url: 'https://www.france24.com/fr/rss',                           tier: 2, lang: 'fr' },
  ],
  GB: [
    { url: 'https://www.gov.uk/search/news-and-communications.atom',    tier: 1, lang: 'en' },
  ],
  EU: [
    { url: 'https://ec.europa.eu/commission/presscorner/api/rss?language=en', tier: 1, lang: 'en' },
  ],
  VA: [
    { url: 'https://www.vaticannews.va/en.rss.xml',                     tier: 1, lang: 'en' },
  ],
  PL: [
    { url: 'https://notesfrompoland.com/feed/',                         tier: 3, lang: 'en' },
  ],
  RS: [
    { url: 'https://balkaninsight.com/feed/',                           tier: 3, lang: 'en' },
  ],
  UA: [
    { url: 'https://kyivindependent.com/news-archive/rss/',             tier: 2, lang: 'en' },
    { url: 'https://www.pravda.com.ua/eng/rss/',                        tier: 2, lang: 'en' },
    { url: 'https://www.ukrinform.net/rss/block-lastnews',              tier: 2, lang: 'en' },
  ],
  RU: [
    { url: 'https://www.themoscowtimes.com/rss/news',                   tier: 2, lang: 'en' },
    { url: 'https://meduza.io/rss/en/all',                              tier: 3, lang: 'en' },
    // The Kremlin serves its feed over plain HTTP only (https times out).
    { url: 'http://en.kremlin.ru/events/president/news/feed',           tier: 1, lang: 'en' },
  ],
  JP: [
    { url: 'https://www.japantimes.co.jp/feed/',                        tier: 2, lang: 'en' },
  ],
  CN: [
    { url: 'https://www.scmp.com/rss/91/feed',                          tier: 2, lang: 'en' },
  ],
  TW: [
    { url: 'https://www.taipeitimes.com/xml/index.rss',                 tier: 3, lang: 'en' },
  ],
  KR: [
    { url: 'https://www.koreaherald.com/rss/newsAll',                   tier: 2, lang: 'en' },
    { url: 'https://www.koreatimes.co.kr/www/rss/nation.xml',           tier: 3, lang: 'en' },
  ],
  KP: [
    { url: 'https://www.nknews.org/feed/',                              tier: 3, lang: 'en' },
  ],
  PH: [
    { url: 'https://www.rappler.com/feed/',                             tier: 3, lang: 'en' },
    { url: 'https://www.inquirer.net/fullfeed',                         tier: 3, lang: 'en' },
  ],
  TH: [
    { url: 'https://www.bangkokpost.com/rss/data/topstories.xml',       tier: 3, lang: 'en' },
  ],
  ID: [
    { url: 'https://en.antaranews.com/rss/news.xml',                    tier: 3, lang: 'en' },
  ],
  MM: [
    { url: 'https://www.irrawaddy.com/feed',                            tier: 3, lang: 'en' },
  ],
  ZA: [
    { url: 'https://www.dailymaverick.co.za/dmrss/',                    tier: 3, lang: 'en' },
  ],
  NG: [
    { url: 'https://www.premiumtimesng.com/feed',                       tier: 3, lang: 'en' },
    { url: 'https://punchng.com/feed/',                                 tier: 3, lang: 'en' },
  ],
  SO: [
    { url: 'https://www.garoweonline.com/en/rss',                       tier: 3, lang: 'en' },
  ],
  CD: [
    { url: 'https://actualite.cd/rss.xml',                              tier: 3, lang: 'fr' },
  ],
  SD: [
    { url: 'https://www.dabangasudan.org/en/feed',                      tier: 3, lang: 'en' },
    { url: 'https://www.radiotamazuj.org/en/rss',                       tier: 3, lang: 'en' },
  ],
  // Trackers without a country-specific feed list still pick up region +
  // domain feeds below.
};

/**
 * Region → broad outlets covering the geography. Keys MUST match the values
 * in `RegionSchema` (`src/lib/tracker-config.ts`): `africa`, `central-america`,
 * `central-europe`, `east-asia`, `europe`, `global`, `middle-east`,
 * `north-america`, `south-america`, `south-asia`, `southeast-asia`.
 */
export const REGION_FEEDS: Record<string, FeedSpec[]> = {
  'middle-east': [
    // Al Arabiya (403 every run) replaced by the regional outlets below.
    { url: 'https://www.aljazeera.com/xml/rss/all.xml',                tier: 2, lang: 'en' },
    { url: 'https://feeds.bbci.co.uk/news/world/middle_east/rss.xml',  tier: 2, lang: 'en' },
    { url: 'https://www.arabnews.com/rss.xml',                         tier: 2, lang: 'en' },
    { url: 'https://www.al-monitor.com/rss',                           tier: 2, lang: 'en' },
    { url: 'https://www.thenationalnews.com/arc/outboundfeeds/rss/?outputType=xml', tier: 2, lang: 'en' },
    { url: 'https://english.aawsat.com/feed',                          tier: 3, lang: 'en' },
    { url: 'https://news.un.org/feed/subscribe/en/news/region/middle-east/feed/rss.xml', tier: 1, lang: 'en' },
  ],
  'north-america': [
    { url: 'https://www.cbc.ca/webfeed/rss/rss-world',                 tier: 2, lang: 'en' },
  ],
  'south-america': [
    { url: 'https://feeds.folha.uol.com.br/mundo/rss091.xml',          tier: 2, lang: 'pt' },
    { url: 'https://g1.globo.com/rss/g1/mundo/',                       tier: 2, lang: 'pt' },
    { url: 'https://feeds.bbci.co.uk/news/world/latin_america/rss.xml',tier: 2, lang: 'en' },
    { url: 'https://www.france24.com/es/am%C3%A9rica-latina/rss',      tier: 2, lang: 'es' },
    { url: 'https://www.infobae.com/arc/outboundfeeds/rss/?outputType=xml', tier: 2, lang: 'es' },
  ],
  'central-america': [
    { url: 'https://www.prensalibre.com/feed/',                        tier: 3, lang: 'es' },
    { url: 'https://confidencial.digital/feed/',                       tier: 3, lang: 'es' },
    { url: 'https://feeds.bbci.co.uk/news/world/latin_america/rss.xml',tier: 2, lang: 'en' },
  ],
  africa: [
    // AllAfrica is an aggregator (tier 4 in the table). News24 (404) removed.
    { url: 'https://allafrica.com/tools/headlines/rdf/latest/headlines.rdf', tier: 4, lang: 'en' },
    { url: 'https://feeds.bbci.co.uk/news/world/africa/rss.xml',       tier: 2, lang: 'en' },
    { url: 'https://feeds.bbci.co.uk/afrique/rss.xml',                 tier: 2, lang: 'fr' },
    { url: 'https://www.rfi.fr/fr/afrique/rss',                        tier: 2, lang: 'fr' },
    { url: 'https://www.africanews.com/feed/rss',                      tier: 3, lang: 'en' },
    { url: 'https://www.jeuneafrique.com/feed/',                       tier: 3, lang: 'fr' },
    { url: 'https://www.theafricareport.com/feed/',                    tier: 3, lang: 'en' },
    { url: 'https://news.un.org/feed/subscribe/en/news/region/africa/feed/rss.xml', tier: 1, lang: 'en' },
  ],
  europe: [
    { url: 'https://feeds.bbci.co.uk/news/world/europe/rss.xml',       tier: 2, lang: 'en' },
    { url: 'https://www.euronews.com/rss?level=theme&name=news',       tier: 2, lang: 'en' },
    { url: 'https://www.lemonde.fr/international/rss_full.xml',        tier: 2, lang: 'fr' },
  ],
  'central-europe': [
    { url: 'https://notesfrompoland.com/feed/',                        tier: 3, lang: 'en' },
    { url: 'https://balkaninsight.com/feed/',                          tier: 3, lang: 'en' },
  ],
  'east-asia': [
    { url: 'https://www.scmp.com/rss/91/feed',                         tier: 2, lang: 'en' },
    { url: 'https://www.japantimes.co.jp/feed/',                       tier: 2, lang: 'en' },
    { url: 'https://www.koreaherald.com/rss/newsAll',                  tier: 2, lang: 'en' },
  ],
  'south-asia': [
    { url: 'https://www.thehindu.com/news/international/feeder/default.rss', tier: 2, lang: 'en' },
    { url: 'https://www.dawn.com/feeds/home',                          tier: 2, lang: 'en' },
  ],
  'southeast-asia': [
    { url: 'https://www.straitstimes.com/news/asia/rss.xml',           tier: 2, lang: 'en' },
    { url: 'https://www.channelnewsasia.com/api/v1/rss-outbound-feed?_format=xml&category=6511', tier: 3, lang: 'en' },
    { url: 'https://feeds.bbci.co.uk/news/world/asia/rss.xml',         tier: 2, lang: 'en' },
  ],
};

export const DOMAIN_FEEDS: Record<string, FeedSpec[]> = {
  // NASA's /news/all/feed/ and ESA's Highlights_RSS answered 404 every run.
  space: [
    { url: 'https://www.nasa.gov/feed/',                         tier: 1, lang: 'en' },
    { url: 'https://www.esa.int/rssfeed/TopNews',                tier: 1, lang: 'en' },
    { url: 'https://spacenews.com/feed/',                        tier: 3, lang: 'en' },
    { url: 'https://spaceflightnow.com/feed/',                   tier: 3, lang: 'en' },
    { url: 'https://www.space.com/feeds/all',                    tier: 3, lang: 'en' },
  ],
  // nature.rss is RSS 1.0 (RDF): it read as "not an RSS or Atom document"
  // until parseRssFeed learnt RDF. Science's feed answers 403 and is gone.
  science: [
    { url: 'https://www.nature.com/nature.rss',                  tier: 3, lang: 'en' },
    { url: 'https://phys.org/rss-feed/breaking/',                tier: 3, lang: 'en' },
    { url: 'https://www.statnews.com/feed/',                     tier: 3, lang: 'en' },
  ],
  // No economy feed from Reuters: feeds.reuters.com/reuters/businessNews has
  // served no RSS since 2020. Central banks are tier 1.
  economy: [
    { url: 'https://www.federalreserve.gov/feeds/press_all.xml', tier: 1, lang: 'en' },
    { url: 'https://www.ecb.europa.eu/rss/press.html',           tier: 1, lang: 'en' },
    { url: 'https://www.ft.com/world?format=rss',                tier: 2, lang: 'en' },
  ],
  disaster: [
    { url: 'https://reliefweb.int/updates/rss.xml',              tier: 3, lang: 'en' },
    { url: 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/significant_week.atom', tier: 1, lang: 'en' },
    { url: 'https://www.nhc.noaa.gov/index-at.xml',              tier: 1, lang: 'en' },
    { url: 'https://www.nhc.noaa.gov/index-ep.xml',              tier: 1, lang: 'en' },
  ],
  'human-rights': [
    { url: 'https://www.hrw.org/rss/news',                       tier: 3, lang: 'en' },
    { url: 'https://www.amnesty.org/en/feed/',                   tier: 3, lang: 'en' },
  ],
};

/** Resolve all feeds (country + region + domain) that apply to a single
 *  tracker. Dedupes by URL within the tracker; the union across many
 *  trackers is deduped again by `resolveFeedsForActiveTrackers`. */
export function resolveFeedsForTracker(
  tracker: Pick<TrackerConfig, 'region' | 'domain' | 'status' | 'country'>,
): FeedSpec[] {
  const seen = new Set<string>();
  const out: FeedSpec[] = [];
  const push = (feeds?: FeedSpec[]) => {
    if (!feeds) return;
    for (const f of feeds) {
      if (seen.has(f.url)) continue;
      seen.add(f.url);
      out.push(f);
    }
  };
  if (tracker.country) push(COUNTRY_FEEDS[tracker.country]);
  if (tracker.region)  push(REGION_FEEDS[tracker.region]);
  if (tracker.domain)  push(DOMAIN_FEEDS[tracker.domain]);
  return out;
}

/** Walk all active trackers, union + dedupe their resolved feeds. */
export function resolveFeedsForActiveTrackers(
  trackers: Pick<TrackerConfig, 'region' | 'domain' | 'status' | 'country'>[],
): FeedSpec[] {
  const seen = new Set<string>();
  const out: FeedSpec[] = [];
  for (const tr of trackers) {
    if (tr.status !== 'active') continue;
    for (const f of resolveFeedsForTracker(tr)) {
      if (seen.has(f.url)) continue;
      seen.add(f.url);
      out.push(f);
    }
  }
  return out;
}
