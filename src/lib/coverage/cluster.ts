/**
 * coverage/cluster.ts — link each tracker event to the headlines that cover
 * the same story (W10). Pure and deterministic: no model, no network.
 *
 * Two ways a headline joins an event's coverage:
 *
 *  1. `cited`: the event cites the article (same URL key). The event's own
 *     sources are always coverage, seen in the scan logs or not.
 *  2. `headline`: a headline seen by the light or heavy scan inside the
 *     event's time window whose words say what the event's title, or one of
 *     its cited headlines, says. Words are weighted by rarity over the whole
 *     headline pool (IDF), so "Gaza" or "Trump" alone never link a headline;
 *     two rare words in common are required, and a headline the scan did not
 *     route to the event's tracker needs a higher bar than one it did.
 *
 * Precision first: a headline goes to the one event it matches best (a story
 * is never counted twice in one tracker), live blogs and roundups only join
 * by citation, and one outlet counts once per story (its earliest item).
 * Copies of one wire story (same headline from several outlets) are kept,
 * each outlet listed, and grouped under one `syndicate` key so the page can
 * say "N outlets ran the same agency text".
 */
import { cleanHeadline, fold, guessLang, shortHash, syndicationKey, tokens } from './text';

export type Tier = 1 | 2 | 3 | 4;

export interface CoverageEventInput {
  tracker: string;
  id: string;
  /** Day the event happened, YYYY-MM-DD. */
  date: string;
  title: string;
  sources: { url?: string; name?: string; tier?: number }[];
}

export interface HeadlineInput {
  /** The title as the feed gave it (Google News tail included). */
  title: string;
  url: string;
  /** Feed id (`google-news-mx`, `bsky:reuters.com`…). */
  source?: string;
  /** The item's own publication time, when the feed gave one. */
  publishedAt?: string;
  /** When the scan first saw it. */
  seenAt: string;
  /** Feed registry tier hint (can only make the outlet's tier worse). */
  tierHint?: number;
  /** Trackers the scan routed it to (best tracker plus `alsoTrackers`). */
  trackers: string[];
}

/** Who published an item; injected so the pure code does not read the registry. */
export interface ResolvedOutlet {
  /** Stable identity: registry id, else lowercased outlet name. */
  key: string;
  name: string;
  tier: Tier;
  country: string | null;
  lang: string | null;
  /** Aggregator the item was found through ("Google News"). */
  via?: string;
}
export type OutletResolver = (item: { url: string | null; name?: string; title?: string; source?: string; tierHint?: number; tier?: number }) => ResolvedOutlet;

export interface CoverageItem {
  outlet: string;
  name: string;
  url: string | null;
  /** The outlet's own headline, cleaned of feed wrapping; null for a cited source the scans never saw. */
  headline: string | null;
  /** First time a scan saw it (ISO), null when unknown. */
  firstSeen: string | null;
  publishedAt: string | null;
  tier: Tier;
  lang: string | null;
  country: string | null;
  via?: string;
  match: 'cited' | 'headline';
  /** Similarity for `headline` items (0–1, two decimals). */
  score?: number;
  /** Same headline text as another outlet's item: one wire story. */
  syndicate?: string;
}

export interface StoryCoverage {
  tracker: string;
  eventId: string;
  date: string;
  /** Latest `firstSeen` among the items: when the coverage last grew. */
  updatedAt: string | null;
  items: CoverageItem[];
}

export interface ClusterOptions {
  resolve: OutletResolver;
  /** Days before the event day a headline may be from (reports that precede the filed day). */
  daysBefore?: number;
  /** Days after the event day a headline may be from. */
  daysAfter?: number;
}

/** Thresholds, calibrated on the 2026-12 hand-checked sample (docs in the PR). */
export const MATCH_RULES = {
  routed: { score: 0.5, common: 3, distinctive: 2 },
  unrouted: { score: 0.65, common: 4, distinctive: 2 },
  /** A token in more than this share of the pool's headlines is not distinctive. */
  distinctiveMaxShare: 0.005,
  /**
   * A headline from before the event's day or two or more days after it is
   * usually an earlier or later step of the same storyline (the veto before
   * the override, a second shutdown): it needs this score whatever the route.
   */
  offDayScore: 0.8,
  /** Longer texts are posts, not headlines: every short title fits inside one. */
  maxHeadlineChars: 160,
} as const;

/** URL identity: host without www/m, path without query or fragment, lowercased. */
export function urlKey(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^(www|m|amp)\./, '');
    const path = u.pathname.replace(/\/+$/, '').toLowerCase();
    return `${host}${path}`;
  } catch {
    return null;
  }
}

const LIVE_RE = /(^|\/)(live|liveblog|live-blog|live-updates|live-news|en-direct|ao-vivo|en-vivo)(\/|-|$)/i;
/** Live blogs and roundups cover many stories: they join only by citation. */
export function isMultiStory(h: Pick<HeadlineInput, 'title' | 'url'>): boolean {
  let path = '';
  try { path = new URL(h.url).pathname; } catch { /* not a URL */ }
  return (
    LIVE_RE.test(path) ||
    /^(live|en vivo|ao vivo|en direct)\b/i.test(h.title.trim()) ||
    /\blive\s*[:|]/i.test(h.title) ||
    /\b(what we know|morning brief|news wrap|daily briefing|top stories|resumen|lo que sabemos|outlets (?:framed|compared)|\d+ outlets)\b/i.test(h.title)
  );
}

const DAY = 864e5;
const dayStart = (d: string): number => Date.parse(`${d}T00:00:00Z`);
const timeOf = (h: HeadlineInput): number => Date.parse(h.publishedAt ?? h.seenAt) || Date.parse(h.seenAt);

export interface Pool {
  headlines: HeadlineInput[];
  toks: string[][];
  idf: Map<string, number>;
  distinctiveIdf: number;
  byUrl: Map<string, number>;
}

/** Dedupe by URL (earliest sighting wins, routed trackers unioned) and weigh words by rarity. */
export function buildPool(input: HeadlineInput[]): Pool {
  const byUrl = new Map<string, number>();
  const headlines: HeadlineInput[] = [];
  const sorted = [...input].sort((a, b) => a.seenAt.localeCompare(b.seenAt) || a.url.localeCompare(b.url));
  for (const h of sorted) {
    const k = urlKey(h.url);
    if (!k) continue;
    const at = byUrl.get(k);
    if (at === undefined) {
      byUrl.set(k, headlines.length);
      headlines.push({ ...h, trackers: [...new Set(h.trackers)] });
    } else {
      const cur = headlines[at];
      cur.trackers = [...new Set([...cur.trackers, ...h.trackers])];
      if (!cur.publishedAt && h.publishedAt) cur.publishedAt = h.publishedAt;
    }
  }
  const toks = headlines.map((h) => tokens(cleanHeadline(h.title)));
  const df = new Map<string, number>();
  for (const t of toks) for (const w of t) df.set(w, (df.get(w) ?? 0) + 1);
  const n = Math.max(headlines.length, 1);
  const idf = new Map<string, number>();
  for (const [w, c] of df) idf.set(w, Math.log((n + 1) / (c + 1)) + 1);
  const distinctiveIdf = Math.log((n + 1) / (Math.max(1, n * MATCH_RULES.distinctiveMaxShare) + 1)) + 1;
  return { headlines, toks, idf, distinctiveIdf, byUrl };
}

export interface Similarity { score: number; common: number; distinctive: number }

/** IDF-weighted overlap: weight of the shared words over the lighter of the two texts. */
export function similarity(a: string[], b: string[], pool: Pick<Pool, 'idf' | 'distinctiveIdf'>): Similarity {
  const w = (t: string) => pool.idf.get(t) ?? pool.distinctiveIdf + 1;
  const B = new Set(b);
  let shared = 0;
  let common = 0;
  let distinctive = 0;
  for (const t of a) {
    if (!B.has(t)) continue;
    common++;
    shared += w(t);
    if (w(t) >= pool.distinctiveIdf) distinctive++;
  }
  const wa = a.reduce((s, t) => s + w(t), 0);
  const wb = b.reduce((s, t) => s + w(t), 0);
  const denom = Math.min(wa, wb);
  return { score: denom > 0 ? shared / denom : 0, common, distinctive };
}

const QUOTED_RE = /(?:^|[\s(])['"“‘«]([^'"“”‘’«»]{2,40})['"”’»](?=$|[\s,.:;!?)])/g;
/** Short quoted names ('El Balak', "Operation X"): folded, lowercased. */
export function quotedNames(text: string): Set<string> {
  const out = new Set<string>();
  for (const m of text.matchAll(QUOTED_RE)) {
    const q = fold(m[1].toLowerCase()).replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (q && q.split(' ').length <= 4) out.add(q);
  }
  return out;
}

/**
 * Two texts that each quote a short name and share none name different
 * people or operations ('El Balak' arrested vs "El Apa" arrested): the rest
 * of the words agreeing does not make them one story.
 */
export function quotedConflict(a: string, b: string): boolean {
  const A = quotedNames(a);
  const B = quotedNames(b);
  if (!A.size || !B.size) return false;
  for (const x of A) for (const y of B) if (x === y || x.includes(y) || y.includes(x)) return false;
  return true;
}

export function passes(sim: Similarity, routed: boolean): boolean {
  const r = routed ? MATCH_RULES.routed : MATCH_RULES.unrouted;
  return sim.score >= r.score && sim.common >= r.common && sim.distinctive >= r.distinctive;
}

interface Hit { event: number; headline: number; score: number; cited: boolean }

/**
 * Coverage of every event. Events with no item beyond their own single
 * cited source are still returned; the writer decides what to store.
 */
export function buildCoverage(events: CoverageEventInput[], pool: Pool, opts: ClusterOptions): StoryCoverage[] {
  const before = (opts.daysBefore ?? 1) * DAY;
  const after = (opts.daysAfter ?? 3) * DAY;
  // Headlines sorted by time for windowed scans.
  const order = pool.headlines.map((_, i) => i).sort((x, y) => timeOf(pool.headlines[x]) - timeOf(pool.headlines[y]));
  const times = order.map((i) => timeOf(pool.headlines[i]));
  const lowerBound = (t: number): number => {
    let lo = 0;
    let hi = times.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (times[mid] < t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  const hits: Hit[] = [];
  events.forEach((ev, ei) => {
    const cited = new Set<number>();
    for (const s of ev.sources) {
      const k = urlKey(s.url);
      const at = k ? pool.byUrl.get(k) : undefined;
      if (at !== undefined) cited.add(at);
    }
    for (const hi of cited) hits.push({ event: ei, headline: hi, score: 1, cited: true });
    const anchors = [tokens(ev.title), ...[...cited].filter((i) => !isMultiStory(pool.headlines[i])).map((i) => pool.toks[i])].filter((t) => t.length);
    if (!anchors.length) return;
    const anchorTitles = [...cited].map((i) => pool.headlines[i].title);
    const start = dayStart(ev.date) - before;
    const end = dayStart(ev.date) + DAY + after;
    for (let p = lowerBound(start); p < order.length && times[p] < end; p++) {
      const hi = order[p];
      if (cited.has(hi)) continue;
      const h = pool.headlines[hi];
      if (isMultiStory(h) || cleanHeadline(h.title).length > MATCH_RULES.maxHeadlineChars) continue;
      const routed = h.trackers.includes(ev.tracker);
      let best: Similarity | null = null;
      for (const a of anchors) {
        const s = similarity(a, pool.toks[hi], pool);
        if (!best || s.score > best.score) best = s;
      }
      const day = Math.floor((times[p] - dayStart(ev.date)) / DAY);
      const offDay = day < 0 || day >= 2;
      if (!best || !passes(best, routed) || (offDay && best.score < MATCH_RULES.offDayScore)) continue;
      if (quotedConflict(ev.title, h.title) || anchorTitles.some((t) => quotedConflict(t, h.title))) continue;
      hits.push({ event: ei, headline: hi, score: Math.round(best.score * 100) / 100, cited: false });
    }
  });

  // One event per headline within a tracker: citation first, then score, then the closer day.
  const keep = new Map<string, Hit>();
  for (const h of hits) {
    const k = `${events[h.event].tracker}|${h.headline}`;
    const cur = keep.get(k);
    if (h.cited) {
      // A citation is never displaced; two events of one tracker citing one article both keep it.
      keep.set(`${k}|${h.event}`, h);
      continue;
    }
    if (!cur || h.score > cur.score || (h.score === cur.score && dayGap(events[h.event], pool.headlines[h.headline]) < dayGap(events[cur.event], pool.headlines[cur.headline]))) keep.set(k, h);
  }
  const citedPairs = new Set([...keep.values()].filter((h) => h.cited).map((h) => `${events[h.event].tracker}|${h.headline}`));
  const byEvent = new Map<number, Hit[]>();
  for (const [k, h] of keep) {
    if (!h.cited && citedPairs.has(k)) continue; // cited by another event of the tracker
    const l = byEvent.get(h.event) ?? [];
    l.push(h);
    byEvent.set(h.event, l);
  }

  return events.map((ev, ei) => storyOf(ev, byEvent.get(ei) ?? [], pool, opts.resolve));
}

function dayGap(ev: CoverageEventInput, h: HeadlineInput): number {
  return Math.abs(timeOf(h) - (dayStart(ev.date) + DAY / 2));
}

function storyOf(ev: CoverageEventInput, hits: Hit[], pool: Pool, resolve: OutletResolver): StoryCoverage {
  const items: CoverageItem[] = [];
  const hitByUrl = new Map<string, Hit>();
  for (const h of hits) {
    const k = urlKey(pool.headlines[h.headline].url);
    if (k) hitByUrl.set(k, h);
  }
  const fromHeadline = (h: Hit, cited: boolean, sourceName?: string, sourceTier?: number): CoverageItem => {
    const hl = pool.headlines[h.headline];
    const o = resolve({ url: hl.url, name: sourceName, title: hl.title, source: hl.source, tierHint: hl.tierHint, tier: sourceTier });
    const headline = cleanHeadline(hl.title);
    return {
      outlet: o.key,
      name: o.name,
      url: hl.url,
      headline,
      firstSeen: hl.seenAt,
      publishedAt: hl.publishedAt ?? null,
      tier: o.tier,
      lang: o.lang ?? guessLang(headline),
      country: o.country,
      ...(o.via ? { via: o.via } : {}),
      match: cited ? 'cited' : 'headline',
      ...(cited ? {} : { score: h.score }),
    };
  };
  for (const s of ev.sources) {
    const k = urlKey(s.url);
    const h = k ? hitByUrl.get(k) : undefined;
    if (h) {
      items.push(fromHeadline(h, true, s.name, s.tier));
      hitByUrl.delete(k!);
      continue;
    }
    const o = resolve({ url: s.url ?? null, name: s.name, tier: s.tier });
    items.push({ outlet: o.key, name: o.name, url: s.url ?? null, headline: null, firstSeen: null, publishedAt: null, tier: o.tier, lang: o.lang, country: o.country, ...(o.via ? { via: o.via } : {}), match: 'cited' });
  }
  for (const h of hitByUrl.values()) items.push(fromHeadline(h, h.cited));
  return { tracker: ev.tracker, eventId: ev.id, date: ev.date, ...finishItems(items) };
}

/** One item per outlet (citation first, then earliest), syndicate groups, time order, `updatedAt`. */
export function finishItems(all: CoverageItem[]): { updatedAt: string | null; items: CoverageItem[] } {
  const rank = (i: CoverageItem) => (i.match === 'cited' ? 0 : 1);
  const sorted = [...all].sort((a, b) => rank(a) - rank(b) || (a.firstSeen ?? '9').localeCompare(b.firstSeen ?? '9') || (a.url ?? '').localeCompare(b.url ?? ''));
  const byOutlet = new Map<string, CoverageItem>();
  for (const i of sorted) {
    const cur = byOutlet.get(i.outlet);
    if (!cur) { byOutlet.set(i.outlet, { ...i }); continue; }
    // A cited source the scans never saw borrows the outlet's sighting.
    if (!cur.headline && i.headline) Object.assign(cur, { headline: i.headline, firstSeen: i.firstSeen, publishedAt: i.publishedAt, url: cur.url ?? i.url });
  }
  const items = [...byOutlet.values()];
  const groups = new Map<string, CoverageItem[]>();
  for (const i of items) {
    delete i.syndicate;
    if (!i.headline) continue;
    const k = syndicationKey(i.headline);
    if (k.split(' ').length < 4) continue;
    const l = groups.get(k) ?? [];
    l.push(i);
    groups.set(k, l);
  }
  for (const [k, l] of groups) if (l.length > 1) for (const i of l) i.syndicate = shortHash(k);
  items.sort((a, b) => (a.firstSeen ?? a.publishedAt ?? '9').localeCompare(b.firstSeen ?? b.publishedAt ?? '9') || a.outlet.localeCompare(b.outlet));
  const seen = items.map((i) => i.firstSeen).filter((x): x is string => !!x).sort();
  return { updatedAt: seen.length ? seen[seen.length - 1] : null, items };
}

/**
 * Merge a recomputed story with what was stored: recomputed items win;
 * stored items whose URL is no longer in the scan logs (aged out) are kept,
 * so coverage only grows once the logs rotate.
 */
export function mergeStored(fresh: StoryCoverage, stored: StoryCoverage | undefined, poolUrls: Set<string>): StoryCoverage {
  if (!stored) return fresh;
  const freshUrls = new Set(fresh.items.map((i) => urlKey(i.url)).filter(Boolean));
  const kept = stored.items.filter((i) => {
    const k = urlKey(i.url);
    return k && !freshUrls.has(k) && !poolUrls.has(k) && i.match === 'headline';
  });
  return { ...fresh, ...finishItems([...fresh.items, ...kept]) };
}
