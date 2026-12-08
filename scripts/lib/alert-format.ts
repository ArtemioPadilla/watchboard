/**
 * alert-format.ts — the public text of a light-scan alert (C-05) and the
 * rule that decides whether an alert may be public at all.
 *
 * The light scan used to post "⚡ Breaking (slug, score 0.95)" followed by
 * the headline: an internal slug and an internal keyword score shown to the
 * public channel, no source name, no tier, and the same "Breaking" word for a
 * Reuters wire and an anonymous OSINT Telegram channel. The 2026-12 audit
 * (audits/notificaciones.md) found tier-4 channels (tg:disclosetv,
 * tg:insiderpaper, osinttechnical) going out as "Breaking".
 *
 * Now every public alert:
 *   - opens with one label line that says what it is: an automated alert,
 *     not verified by anyone, with the publisher's name and its tier from the
 *     fixed table in src/lib/source-tiers.ts (the light scan is keyword-only,
 *     no model involved, so the label says "automated", not "AI");
 *   - carries the headline, the source link and the tracker link;
 *   - never shows the slug-as-label or the score.
 *
 * And an alert is public only when its publisher is tier 1–2, or when at
 * least two independent publishers carry the same story. Everything else is
 * still queued for the heavy scan; it just does not reach the channel.
 *
 * Pure: no I/O. The posting lives in scripts/hourly-light-scan.ts.
 */
import {
  classifySource,
  hostOf,
  majorOutletForHost,
  majorOutletForName,
  type Tier,
} from '../../src/lib/source-tiers.js';

export const SITE_URL = 'https://watchboard.dev';

/** Highest (weakest) tier a lone publisher may have and still alert publicly. */
export const PUBLIC_MAX_TIER: Tier = 2;
/** Independent publishers needed for an alert whose own source is tier 3–4. */
export const CORROBORATION_MIN_SOURCES = 2;
/** Weakest tier a publisher may have and still count as corroboration. */
export const CORROBORATION_MAX_TIER: Tier = 3;

export type AlertLang = 'en' | 'es';

export interface AlertPublisher {
  /** Display name: "Reuters", "@disclosetv (Telegram)", "bnonews.com". */
  name: string;
  /** Tier of what the alert links to, per the source-tier table (never better than the feed's hint). */
  tier: Tier;
  /** Aggregator the item was found through, when the link is an aggregator's. */
  via?: string;
  /**
   * Tier of the outlet named as the reporter. Equal to `tier` except for an
   * aggregator item, whose link is tier 4 while the outlet it names may be a
   * major outlet; used only to count corroboration, never displayed.
   */
  outletTier: Tier;
  /** Identity for counting independent publishers (lowercased outlet). */
  key: string;
}

/** The fields of a candidate the formatter reads. */
export interface AlertSource {
  title: string;
  url: string;
  source?: string;
  sourceTier?: 1 | 2 | 3;
}

const worse = (a: Tier, b: Tier | undefined): Tier => (b !== undefined && b > a ? b : a);

/**
 * Google News titles end in " - Outlet". The outlet is who reported it; the
 * aggregator is only where the scan found it.
 */
export function splitOutletSuffix(title: string): { headline: string; outlet: string | null } {
  const m = title.match(/^(.*\S)\s+[-–—]\s+([^-–—]{2,60})$/);
  if (!m) return { headline: title, outlet: null };
  return { headline: m[1], outlet: m[2].trim() };
}

function aggregatorName(host: string | null): string {
  if (host && /(^|\.)news\.google\.com$|(^|\.)google\.com$/.test(host)) return 'Google News';
  if (host && /yahoo\.com$/.test(host)) return 'Yahoo News';
  if (host && /msn\.com$/.test(host)) return 'MSN';
  return host ?? 'aggregator';
}

/**
 * Who published a candidate, and at what tier. Decided from the URL, so it
 * also works for a retried alert that kept only its URL and title.
 *
 *   - bsky.app/profile/<handle>/…  A domain handle is that domain's account
 *     (Bluesky verifies it), so reuters.com is Reuters at tier 2. A
 *     *.bsky.social handle is an ordinary account: social, tier 4.
 *   - t.me/<channel>/…  A channel name proves nothing on its own. A channel
 *     named after a listed major outlet keeps tier 2; any other is tier 4.
 *   - anything else goes through classifySource(); aggregators stay tier 4.
 *
 * The feed registry's hint (`sourceTier`) can only make the tier worse: the
 * table caps what the curated list claims.
 */
export function publisherOf(c: AlertSource): AlertPublisher {
  const host = hostOf(c.url);
  let path: string[] = [];
  try { path = new URL(c.url).pathname.split('/').filter(Boolean); } catch { /* not a URL */ }

  if (host === 'bsky.app' && path[0] === 'profile' && path[1]) {
    const handle = path[1].toLowerCase();
    if (handle.endsWith('.bsky.social') || !handle.includes('.') || handle.startsWith('did:')) {
      return { name: `@${handle} (Bluesky)`, tier: 4, outletTier: 4, key: handle };
    }
    const cls = classifySource({ url: `https://${handle}/` });
    const outlet = majorOutletForHost(handle);
    const tier = worse(cls.bestTier, c.sourceTier);
    return { name: outlet?.name ?? handle, tier, outletTier: tier, key: (outlet?.name ?? handle).toLowerCase() };
  }

  if ((host === 't.me' || host === 'telegram.me') && path[0]) {
    const channel = (path[0] === 's' ? path[1] : path[0]) ?? '';
    const outlet = majorOutletForName(channel);
    if (outlet) {
      const tier = worse(2, c.sourceTier);
      return { name: `${outlet.name} (Telegram)`, tier, outletTier: tier, key: outlet.name.toLowerCase() };
    }
    return { name: `@${channel} (Telegram)`, tier: 4, outletTier: 4, key: channel.toLowerCase() };
  }

  const cls = classifySource({ url: c.url });
  if (cls.kind === 'aggregator') {
    const via = aggregatorName(host);
    const { outlet } = splitOutletSuffix(c.title);
    const named = outlet ? majorOutletForName(outlet) : null;
    const outletTier: Tier = named ? 2 : 4;
    const name = named?.name ?? outlet ?? via;
    return { name, via, tier: 4, outletTier, key: name.toLowerCase() };
  }
  if (cls.kind === 'social' || cls.kind === 'reference') {
    const name = host ?? c.source ?? 'unknown';
    return { name, tier: 4, outletTier: 4, key: name.toLowerCase() };
  }
  if (!host) {
    // Not checkable by the table: trust nothing better than the feed's hint.
    const tier = c.sourceTier ?? 4;
    const name = c.source ?? 'unknown';
    return { name, tier, outletTier: tier, key: name.toLowerCase() };
  }
  const outlet = majorOutletForHost(host);
  const name = outlet?.name ?? (host === 'gdacs.org' || host.endsWith('.gdacs.org') ? 'GDACS' : host);
  const tier = worse(cls.bestTier, c.sourceTier);
  return { name, tier, outletTier: tier, key: name.toLowerCase() };
}

/**
 * Whether an alert may go to the public channels: its own publisher is tier
 * 1–2, or `independentSources` (distinct publishers at tier ≤ 3 carrying the
 * same story, this one included when it qualifies) reaches the minimum.
 */
export function isPublicAlert(pub: AlertPublisher, independentSources: number): boolean {
  if (pub.tier <= PUBLIC_MAX_TIER) return true;
  return independentSources >= CORROBORATION_MIN_SOURCES;
}

/**
 * Distinct publishers among `sameStory` that count as corroboration (outlet
 * tier ≤ CORROBORATION_MAX_TIER). Pass the candidate itself in the list.
 */
export function countIndependentSources(sameStory: AlertSource[]): number {
  const keys = new Set<string>();
  for (const c of sameStory) {
    const p = publisherOf(c);
    if (p.outletTier <= CORROBORATION_MAX_TIER) keys.add(p.key);
  }
  return keys.size;
}

const ES_MARKERS = /\b(el|la|los|las|del|que|por|para|con|una|tras|según|sobre|ante|entre|sus|más|año|años|también)\b/gi;
const EN_MARKERS = /\b(the|of|and|to|is|for|on|with|after|as|by|from|at|says|over|into|its|was|were|has|have)\b/gi;

/** Language of a headline, for the label and Bluesky's `langs`. */
export function guessAlertLang(c: { title: string; source?: string; language?: string }): AlertLang {
  if (c.language === 'es' || c.source === 'google-news-mx') return 'es';
  if (c.language === 'en') return 'en';
  const es = (c.title.match(ES_MARKERS) ?? []).length + (/[¿¡ñ]/i.test(c.title) ? 2 : 0);
  const en = (c.title.match(EN_MARKERS) ?? []).length;
  return es >= 2 && es > en ? 'es' : 'en';
}

const TIER_WORD: Record<AlertLang, Record<Tier, string>> = {
  en: { 1: 'official', 2: 'major outlet', 3: 'institutional', 4: 'low confidence' },
  es: { 1: 'oficial', 2: 'medio principal', 3: 'institucional', 4: 'baja confianza' },
};

const COPY = {
  en: { label: 'Unverified automated alert', via: 'via', sources: 'sources', source: 'Source', tracker: 'Tracker' },
  es: { label: 'Alerta automática sin verificar', via: 'vía', sources: 'fuentes', source: 'Fuente', tracker: 'Seguimiento' },
} as const;

export interface AlertInput {
  title: string;
  url: string;
  /** Tracker slug, used only to build the link. */
  tracker: string;
  /** Tracker display name; the slug is never shown as a label. */
  trackerName?: string;
  publisher: AlertPublisher;
  /** Independent publishers carrying the story (shown when ≥ 2). */
  sources?: number;
  lang: AlertLang;
}

/**
 * The one-line label, e.g.
 *   "⚠️ Alerta automática sin verificar · Reuters · tier 2 (medio principal)"
 *   "⚠️ Unverified automated alert · Reuters via Google News · tier 4 (low confidence) · 2 sources"
 */
export function alertLabel(a: AlertInput): string {
  const t = COPY[a.lang];
  const who = a.publisher.via && a.publisher.via !== a.publisher.name
    ? `${a.publisher.name} ${t.via} ${a.publisher.via}`
    : a.publisher.name;
  const parts = [`⚠️ ${t.label}`, who, `tier ${a.publisher.tier} (${TIER_WORD[a.lang][a.publisher.tier]})`];
  if ((a.sources ?? 0) >= CORROBORATION_MIN_SOURCES) parts.push(`${a.sources} ${t.sources}`);
  return parts.join(' · ');
}

/** One line, no control characters; aggregator titles lose their " - Outlet" tail (the label names it). */
export function cleanHeadline(a: Pick<AlertInput, 'title' | 'publisher'>): string {
  const flat = a.title.replace(/\s+/g, ' ').trim();
  return a.publisher.via ? splitOutletSuffix(flat).headline : flat;
}

export function trackerUrl(slug: string, lang: AlertLang, utm?: string): string {
  return `${SITE_URL}/${lang === 'es' ? 'es/' : ''}${slug}/${utm ? `?${utm}` : ''}`;
}

/** Plain-text Telegram message (no Markdown: headlines carry `_*[]()`). */
export function formatTelegramAlert(a: AlertInput): string {
  const t = COPY[a.lang];
  const tracker = a.trackerName ? `${t.tracker} · ${a.trackerName}` : t.tracker;
  return [
    alertLabel(a),
    cleanHeadline(a),
    '',
    `${t.source}: ${a.url}`,
    `${tracker}: ${trackerUrl(a.tracker, a.lang)}`,
  ].join('\n');
}

export interface BskyLinkFacet {
  index: { byteStart: number; byteEnd: number };
  features: { $type: 'app.bsky.richtext.facet#link'; uri: string }[];
}

export interface BlueskyAlertRecord {
  text: string;
  facets: BskyLinkFacet[];
  langs: string[];
}

/** Bluesky's post limit, in graphemes. */
export const BSKY_MAX_GRAPHEMES = 300;

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
export function graphemeLength(s: string): number {
  let n = 0;
  for (const _ of segmenter.segment(s)) n++;
  return n;
}
function truncateGraphemes(s: string, max: number): string {
  if (graphemeLength(s) <= max) return s;
  const out: string[] = [];
  for (const { segment } of segmenter.segment(s)) {
    if (out.length >= max - 1) break;
    out.push(segment);
  }
  return `${out.join('').trimEnd()}…`;
}

/** "reuters.com/world/middle-east/…" — the visible text of a link facet. */
export function shortLinkText(url: string, max = 40): string {
  let shown = url.replace(/^https?:\/\/(www\.)?/, '').replace(/[?#].*$/, '').replace(/\/$/, '');
  if (shown.length > max) shown = `${shown.slice(0, max - 1)}…`;
  return shown;
}

/**
 * Bluesky record for one alert: the same label and headline as Telegram, the
 * links as facets with short visible text so a long URL cannot eat the
 * 300-grapheme budget, and `langs` set from the headline language. The
 * headline is the only part shortened to fit.
 */
export function formatBlueskyAlert(a: AlertInput): BlueskyAlertRecord {
  const t = COPY[a.lang];
  const label = alertLabel(a);
  const trackerLink = trackerUrl(a.tracker, a.lang, 'utm_source=bluesky&utm_medium=alert');
  const sourceText = shortLinkText(a.url);
  const trackerText = shortLinkText(trackerUrl(a.tracker, a.lang), 80);
  const sourcePrefix = `${t.source}: `;
  const trackerPrefix = `${a.trackerName ? `${t.tracker} · ${a.trackerName}` : t.tracker}: `;
  const tail = `\n\n${sourcePrefix}${sourceText}\n${trackerPrefix}${trackerText}`;
  const room = BSKY_MAX_GRAPHEMES - graphemeLength(label) - 1 - graphemeLength(tail);
  // A long tracker name must not squeeze the headline to nothing: drop it first.
  if (room < 40 && a.trackerName) return formatBlueskyAlert({ ...a, trackerName: undefined });
  const headline = truncateGraphemes(cleanHeadline(a), Math.max(room, 20));
  const text = `${label}\n${headline}${tail}`;

  const enc = new TextEncoder();
  const bytes = (s: string) => enc.encode(s).length;
  const facets: BskyLinkFacet[] = [];
  const srcStart = bytes(`${label}\n${headline}\n\n${sourcePrefix}`);
  facets.push({
    index: { byteStart: srcStart, byteEnd: srcStart + bytes(sourceText) },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: a.url }],
  });
  const trkStart = bytes(`${label}\n${headline}\n\n${sourcePrefix}${sourceText}\n${trackerPrefix}`);
  facets.push({
    index: { byteStart: trkStart, byteEnd: trkStart + bytes(trackerText) },
    features: [{ $type: 'app.bsky.richtext.facet#link', uri: trackerLink }],
  });
  return { text, facets, langs: [a.lang] };
}
