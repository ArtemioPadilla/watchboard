/**
 * event-verification.ts — the sourcing bar for high-impact events (review
 * item E4-09).
 *
 * The 2026-12 fact-check found a "300% tariffs" event dated a month late and
 * a "Hamas military wing chief" claim nobody corroborated, both carried by a
 * single weak source. The rule: an event that is breaking or reports deaths
 * needs either one source of tier ≤ 2 or two independent sources; otherwise
 * it is published with `status: 'unverified'` and the UI says so.
 *
 * Tiers here are the table's, not the declared ones: a Google News link
 * labelled tier 2 counts as the tier 4 it is (`src/lib/source-tiers.ts`).
 * Independent means different publishers (registrable domain, or the lead of
 * the source name when there is no URL), each of tier ≤ 3: two tier-4 posts
 * are still unverified, which is what tier 4 means.
 *
 * Pure: no I/O. Consumers: `scripts/mark-unverified-events.ts` (corpus),
 * `scripts/lib/event-lint.ts` (new events), the timeline and event page
 * (render `status`).
 */
import { classifySource, hostOf } from './source-tiers';

export type EventStatus = 'unverified';

export interface SourceInput {
  name?: unknown;
  url?: unknown;
  tier?: unknown;
}

export interface EventInput {
  title?: unknown;
  detail?: unknown;
  sources?: unknown;
  breaking?: unknown;
  status?: unknown;
}

/**
 * Words that report deaths in a title. Title only: details routinely recap a
 * war's cumulative toll ("since 2023, 60,000 killed"), which would make every
 * event of a conflict tracker "high impact".
 */
export const DEATH_PATTERN =
  /\b(?:kill(?:ed|s|ing)?|dead|deadly|deaths?|died|dies|dying|fatal(?:ity|ities)?|death toll|massacred?|slain|lives lost|bodies|muert[oa]s?|fallecid[oa]s?|asesinad[oa]s?)\b/i;

/** Phrases that contain a death word without reporting a death. */
export const DEATH_FALSE_POSITIVES =
  /\b(?:death (?:penalty|penalties|sentences?|row|threats?)|dead ?(?:sea|line|lock|heat|end)|kill (?:switch|chain)|killer app|pena de muerte)\b/gi;

export function reportsDeaths(title: string): boolean {
  return DEATH_PATTERN.test(title.replace(DEATH_FALSE_POSITIVES, ' '));
}

/** Breaking (flag on the event, or the caller knows the run was breaking) or reports deaths. */
export function isHighImpact(ev: EventInput, opts: { breaking?: boolean } = {}): boolean {
  if (opts.breaking || ev.breaking === true) return true;
  return typeof ev.title === 'string' && reportsDeaths(ev.title);
}

/** The tier the table lets this source carry: the declared one, or worse. */
export function effectiveTier(src: SourceInput): number {
  const declared = typeof src.tier === 'number' && src.tier >= 1 && src.tier <= 4 ? src.tier : 4;
  return Math.max(declared, classifySource(src).bestTier);
}

/** Two-letter country codes whose registries sell names under a second level (`bbc.co.uk`, `abc.net.au`). */
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'ac', 'edu', 'gob', 'gouv', 'go', 'or', 'ne', 'mil', 'nic', 'govt']);

/** Registrable domain of a host, roughly: `news.bbc.co.uk` → `bbc.co.uk`, `edition.cnn.com` → `cnn.com`. */
export function registrableDomain(host: string): string {
  const labels = host.split('.');
  if (labels.length <= 2) return host;
  const tld = labels[labels.length - 1];
  const sld = labels[labels.length - 2];
  const n = tld.length === 2 && SECOND_LEVEL.has(sld) ? 3 : 2;
  return labels.slice(-n).join('.');
}

/** Who published this source: its domain, else the lead of its name ("Reuters / AP" → "reuters"). */
export function sourceOrigin(src: SourceInput): string | null {
  const host = hostOf(typeof src.url === 'string' ? src.url : null);
  if (host) return registrableDomain(host);
  if (typeof src.name !== 'string') return null;
  const lead = src.name
    .toLowerCase()
    .split(/\s*(?:[/;,|(]|\s[-–—]\s|\bvia\b)\s*/)[0]
    .trim();
  return lead || null;
}

export interface VerificationResult {
  highImpact: boolean;
  /** Meets the bar (always true for events that are not high impact). */
  verified: boolean;
  /** Best effective tier among the sources (5 when there are none). */
  bestTier: number;
  /** Distinct publishers of tier ≤ 3. */
  independentSources: number;
  reason: string;
}

export function assessEvent(ev: EventInput, opts: { breaking?: boolean } = {}): VerificationResult {
  const sources: SourceInput[] = Array.isArray(ev.sources) ? ev.sources.filter((s) => s && typeof s === 'object') : [];
  const tiers = sources.map(effectiveTier);
  const bestTier = tiers.length ? Math.min(...tiers) : 5;
  const origins = new Set<string>();
  sources.forEach((s, i) => {
    if (tiers[i] > 3) return;
    const o = sourceOrigin(s);
    if (o) origins.add(o);
  });
  const highImpact = isHighImpact(ev, opts);
  const why = opts.breaking || ev.breaking === true ? 'breaking' : 'reports deaths';
  if (!highImpact) return { highImpact, verified: true, bestTier, independentSources: origins.size, reason: 'not high impact' };
  if (bestTier <= 2) return { highImpact, verified: true, bestTier, independentSources: origins.size, reason: `${why}; has a tier ${bestTier} source` };
  if (origins.size >= 2) return { highImpact, verified: true, bestTier, independentSources: origins.size, reason: `${why}; ${origins.size} independent sources` };
  return {
    highImpact,
    verified: false,
    bestTier,
    independentSources: origins.size,
    reason: `${why} but best source is tier ${bestTier > 4 ? 'none' : bestTier} and ${origins.size} independent source${origins.size === 1 ? '' : 's'} of tier ≤ 3: needs one tier ≤ 2 or two independent`,
  };
}

/** The `status` an event should carry, or undefined to remove it. */
export function statusFor(ev: EventInput, opts: { breaking?: boolean } = {}): EventStatus | undefined {
  return assessEvent(ev, opts).verified ? undefined : 'unverified';
}
