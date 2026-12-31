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
 * Tiers here are the table's, not the declared ones (`src/lib/source-tiers.ts`).
 * Independent means different publishers (registrable domain, or the lead of
 * the source name when there is no URL), each of tier ≤ 3: two tier-4 posts
 * are still unverified, which is what tier 4 means. A state outlet telling
 * what concerns its own government is that government speaking, whichever the
 * country: it neither clears the bar alone nor counts as the second voice.
 *
 * Pure: no I/O. Consumers: `scripts/mark-unverified-events.ts` (corpus),
 * `scripts/lib/event-lint.ts` (new events), the timeline and event page
 * (render `status`).
 */
import { outletName } from './outlet-name';
import { blueskyDomainHandle, classifySource, hostOf, majorOutletForHost, outletBehindGoogleNews, publisherHost, speaksForItself } from './source-tiers';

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

/** News agencies whose story another outlet prints under "(AFP)": one voice, however many pages. */
const WIRE_DOMAIN: Record<string, string> = { ap: 'apnews.com', reuters: 'reuters.com', afp: 'afp.com', efe: 'efe.com' };
const WIRE_COPY = /\((?:via )?(ap|reuters|afp|efe)\)\s*$/i;

/**
 * Who published this source: the agency whose story it prints ("Arab News
 * (AFP)"), its domain, else the lead of its name ("Reuters / AP" →
 * "reuters"). A Bluesky post by an outlet's own domain handle is that outlet:
 * two of them were counted as one publisher, bsky.app. So is a Google News
 * link that names its outlet, and an outlet with two domains is one (ABC News
 * was "another outlet" beside ABC News).
 */
export function sourceOrigin(src: SourceInput): string | null {
  const wire = typeof src.name === 'string' ? WIRE_COPY.exec(src.name) : null;
  if (wire) return WIRE_DOMAIN[wire[1].toLowerCase()];
  const url = typeof src.url === 'string' ? src.url : null;
  const host = blueskyDomainHandle(url) ?? (hostOf(url) === 'news.google.com' ? publisherHost(src) ?? null : hostOf(url));
  if (host) return registrableDomain(majorOutletForHost(host)?.hosts[0] ?? host);
  if (typeof src.name !== 'string') return null;
  const lead = (hostOf(url) === 'news.google.com' ? outletBehindGoogleNews(src.name) ?? 'google news' : src.name)
    .toLowerCase()
    .split(/\s*(?:[/;,|(]|\s[-–—]\s|\bvia\b)\s*/)[0]
    .trim();
  return lead || null;
}

/**
 * The publisher of each source, told apart together: a Google News link names
 * its outlet and no domain, so "Vanguardia (via Google News)" beside
 * Vanguardia's own page was a second, independent source (reader, 2026-12-31).
 */
export function sourceOrigins(sources: readonly SourceInput[]): (string | null)[] {
  const own = sources.map(sourceOrigin);
  const name = (s: SourceInput): string => (typeof s.name === 'string' ? outletName(s.name).toLowerCase() : '');
  return sources.map((s, i) => {
    if (typeof s.url !== 'string' || hostOf(s.url) !== 'news.google.com' || own[i]?.includes('.')) return own[i];
    const same = sources.findIndex((o, j) => j !== i && !!name(s) && name(o) === name(s) && !!own[j]?.includes('.'));
    return same >= 0 ? own[same] : own[i];
  });
}

/** Sources at the tier the fixed table allows them: the one a row declares may be older than the table. Mutates and returns. */
export function atTableTier<T extends { name: string; url?: string; tier: number }>(sources: T[]): T[] {
  for (const s of sources) if (s.tier < 3) s.tier = effectiveTier(s) as T['tier'];
  return sources;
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
  const text = `${typeof ev.title === 'string' ? ev.title : ''} ${typeof ev.detail === 'string' ? ev.detail : ''}`;
  const own = sources.map((s) => speaksForItself(s, text));
  const tiers = sources.map((s, i) => (own[i] ? Math.max(3, effectiveTier(s)) : effectiveTier(s)));
  const bestTier = tiers.length ? Math.min(...tiers) : 5;
  const origins = new Set<string>();
  const from = sourceOrigins(sources);
  sources.forEach((_, i) => {
    if (tiers[i] > 3 || own[i]) return;
    const o = from[i];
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

// ── One rule for "unverified" (2026-12-20, round-3 audit, agents #3 and data #4) ──
//
// Until now three places decided the mark with three rules: the bar above
// (lint, prompts), mark-unverified-events.ts's own extra rules (every source
// tier 4; which marks `--clear` may remove) and the prompts' wording, which
// left a page the agent could not open to the agent's choice — 11 of 27 such
// events marked, 16 not — and `--clear` cleared "could not be read" while
// it kept "could not be opened". Everything that decides the mark now asks
// `verificationStatus()` and `clearableMark()` here.

/** Every source is tier 4 by the table (at least one source). */
export function allSourcesTier4(ev: { sources?: unknown }): boolean {
  const sources: SourceInput[] = Array.isArray(ev.sources) ? ev.sources.filter((s) => s && typeof s === 'object') : [];
  return sources.length > 0 && sources.every((s) => effectiveTier(s) >= 4);
}

/** A `confidenceReason` that blames the tier of a source (the table's old rating), not the claim. */
export const TIER_CAUSE = /\btier[- ]?4\b|\bsocial[- ]?(?:media|domain|post)\b|\bbluesky\b|\baggregator\b/i;

/**
 * A `confidenceReason` that says the agent could not read what it cites, in
 * any wording: "could not be opened / fetched / read / retrieved /
 * resolved", "unable to access", "HTTP 403", "paywalled", "headline only",
 * "from the feed summary". The verb used to decide whether `--clear` kept
 * the mark (data audit #4: 29 "could not be read" cleared, 28 "could not be
 * opened" kept).
 */
export const READ_FAILURE =
  /\b(?:could ?n[o']t|can ?n[o']t|cannot|(?:was|were)? ?unable to|failed to|not able to)\s+(?:be\s+)?(?:open|fetch|read|retriev|resolv|access|load|reach)\w*|\b(?:HTTP|status)\s*[45]\d\d\b|\bpaywall(?:ed)?\b|\b(?:only|just) (?:the|a) (?:headline|title|feed)\b|\bheadline only\b|\b(?:feed|triage)(?:'s)? (?:summary|headline|description|item|data)\b/i;

/**
 * A `confidenceReason` that doubts the claim itself: unconfirmed, attributed,
 * denied, disputed, from partisan media. The table cannot overrule that.
 */
export const CLAIM_DOUBT =
  /\b(?:unconfirmed|attributed to|assertion|the claim is|not independently|independent(?:ly)? confirm|anonymous|propaganda|own claim|alleg(?:ation|ations|ed|es)|reject(?:s|ed)|den(?:y|ies|ied)|disputed|contradict\w*|claim\w* (?:comes?|is|are) from|according to (?:\w+ )?(?:state |rebel |houthi |hamas |militant )?media)\b/i;

/** What the agent recorded in `confidenceReason`, as far as the mark is concerned. */
export function agentReason(ev: { confidenceReason?: unknown }): { readFailure: boolean; claimDoubt: boolean; tierOnly: boolean; text: string } {
  const text = typeof ev.confidenceReason === 'string' ? ev.confidenceReason.trim() : '';
  const readFailure = READ_FAILURE.test(text);
  const claimDoubt = CLAIM_DOUBT.test(text);
  return { readFailure, claimDoubt, tierOnly: !!text && TIER_CAUSE.test(text) && !readFailure && !claimDoubt, text };
}

export interface StatusOptions {
  /** The run that writes the event is a breaking-news run (the hourly act job): every event is high impact. */
  breaking?: boolean;
  /** `events` for a daily partition, `timeline` for an era of timeline.json (background history). */
  scope?: 'events' | 'timeline';
}

export interface StatusDecision {
  status: EventStatus | undefined;
  /** Why, quoted in logs, lint messages and prompts. */
  reason: string;
  /** Which rule decided: the sourcing bar, every source tier 4, or the agent's own record that it read nothing. */
  rule: 'bar' | 'tier4-only' | 'not-read' | 'ok';
}

/**
 * The status an event should carry, by the one rule:
 *
 *   1. high impact (breaking, or a title that reports deaths) below the bar
 *      (one tier ≤ 2 source or two independent tier ≤ 3 ones);
 *   2. an event in a daily partition whose sources are all tier 4 by the
 *      table (Google News, a Telegram post, a wiki), whatever its impact;
 *   3. high impact, and the agent recorded in `confidenceReason` that it
 *      could not read what it cites: the bar counts sources, and a source
 *      nobody read is a headline, not a report.
 */
export function verificationStatus(ev: EventInput & { confidenceReason?: unknown }, opts: StatusOptions = {}): StatusDecision {
  const assessed = assessEvent(ev, { breaking: opts.breaking });
  if (!assessed.verified) return { status: 'unverified', reason: assessed.reason, rule: 'bar' };
  if ((opts.scope ?? 'events') === 'events' && allSourcesTier4(ev)) return { status: 'unverified', reason: 'every source is tier 4', rule: 'tier4-only' };
  if (assessed.highImpact && agentReason(ev).readFailure) {
    return { status: 'unverified', reason: `${assessed.reason}, but confidenceReason says the source could not be read`, rule: 'not-read' };
  }
  return { status: undefined, reason: assessed.reason, rule: 'ok' };
}

/**
 * May an existing mark be removed (`mark-unverified-events.ts --clear`)? Only
 * when the event passes the rule even as a breaking event (the hourly scan
 * holds every event it writes to that bar) and the agent recorded no doubt
 * about the claim and no unread source: only a reason that blames the tier
 * of a source, which the table now rates differently, is the rule's own.
 */
export function clearableMark(ev: EventInput & { confidenceReason?: unknown }): boolean {
  if (ev.status !== 'unverified') return false;
  if (verificationStatus(ev, { breaking: true }).status) return false;
  const r = agentReason(ev);
  if (!r.text) return true;
  return r.tierOnly;
}

/**
 * Did a source added since `previous` answer the reason for the mark? The
 * note in `confidenceReason` was written about the sources the event had
 * then ("single tier-3 source", "the page could not be opened"), and an agent
 * that adds a second one seldom rewrites it, so `clearableMark` alone kept
 * every mark the second-source pass had just answered (nightly of 2026-12-22:
 * six events gained a source, none lost the mark).
 *
 * Only the added sources count when the old note says the earlier ones were
 * not read. A doubt about the claim itself keeps the mark, and so does a note
 * rewritten since that says a page still could not be read.
 */
export function corroboratedMark(ev: EventInput & { confidenceReason?: unknown }, previous: EventInput & { confidenceReason?: unknown }): boolean {
  if (ev.status !== 'unverified' || previous.status !== 'unverified') return false;
  const list = (e: EventInput): SourceInput[] => (Array.isArray(e.sources) ? e.sources.filter((s) => s && typeof s === 'object') : []);
  const cited = new Set(list(previous).map((s) => s.url));
  const added = list(ev).filter((s) => typeof s.url === 'string' && !cited.has(s.url));
  if (!added.length) return false;
  const now = agentReason(ev);
  const before = agentReason(previous);
  if (now.claimDoubt || (now.readFailure && now.text !== before.text)) return false;
  return assessEvent({ ...ev, sources: before.readFailure ? added : list(ev) }, { breaking: true }).verified;
}

/**
 * The rule as prompt text, so the agents apply what the checks enforce.
 * Rendered into the act and nightly prompts by scripts/prompts/source-reading.ts.
 */
export function renderVerificationRuleForPrompt(opts: { breaking?: boolean } = {}): string {
  return [
    'UNVERIFIED — one rule, the same one the checks apply (src/lib/event-verification.ts):',
    opts.breaking
      ? '- Everything this job writes is breaking news, so every event is HIGH IMPACT.'
      : '- HIGH IMPACT = breaking, or a title that reports deaths.',
    '- A high-impact event needs one source of tier 1-2, or two independent sources (different outlets on different domains) of tier 1-3, tiers from the table above. A state outlet on what concerns its own government counts for neither, whichever the country.',
    '- Set "status": "unverified" (and "eventConfidence": "unverified") when (a) a high-impact event is below that bar, (b) every source is tier 4, whatever the impact, or (c) a high-impact event rests on a source you could not read: say which in confidenceReason ("the Reuters page could not be opened"). A source you could not read does not count as read because its outlet is tier 2.',
    '- Below the bar, still write the event with the mark: the site labels it instead of presenting it as established. Never write the mark\'s reason into the title or detail.',
  ].join('\n');
}
