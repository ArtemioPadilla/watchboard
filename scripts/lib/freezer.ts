/**
 * The freezer: quiet trackers stop being updated automatically and come back
 * by themselves when new coverage shows up (owner decision 2026-12-15, O5).
 *
 * A frozen tracker keeps `status: "active"` — its pages, homepage card and
 * sitemap rules do not change — and carries a dated marker in tracker.json:
 *
 *   "frozen": { "since": "2026-12-15", "reason": "Prune: ..." }
 *
 * While frozen:
 *   - the nightly (update-data.yml, resolve) does not select it;
 *   - the heavy scan's act matrix drops updates for it (triage-plan.ts);
 *   - the light scan still scores it, so new coverage is seen, and this
 *     module decides from that coverage whether it is time to thaw.
 *
 * Freeze: the weekly Prune (scripts/lib/prune.ts) freezes what it used to
 * propose for archiving. `archived` stays for what a human archives on purpose.
 *
 * Thaw: deterministic, no model call. Within THAW_WINDOW_HOURS the light scan
 * must have routed to the tracker, at a score of at least HIGH_THRESHOLD
 * (the alert bar, which already requires substance), either
 *   - THAW_MIN_PUBLISHERS independent publishers whose outlet is tier <= 3
 *     (the same corroboration the public alerts use, scripts/lib/alert-format.ts), or
 *   - one tier 1 publisher (an official source such as GDACS).
 * The moderate band (0.25-0.85) is not evidence: replayed over eight weeks of
 * triage logs it would have thawed india-youth-uprising on six outlets
 * covering an escaped tiger. A thaw removes the marker, writes
 * `"thawed": { "at", "reason" }` (which keeps Prune off it for
 * FREEZE_GRACE_DAYS) and is recorded in public/_hourly/freezer-log.json.
 *
 * Pure: no I/O here. The CLI is scripts/ci/freezer.ts.
 */
import { HIGH_THRESHOLD } from '../../src/lib/keyword-match.js';
import { publisherOf, CORROBORATION_MAX_TIER, type AlertSource } from './alert-format.js';
import { parseLocated, prop, removeProp, applyEdits, type JsonNode, type TextEdit } from './json-splice.js';

/** Coverage older than this does not count towards a thaw. */
export const THAW_WINDOW_HOURS = 72;
/** Light-scan score a candidate needs to count: the public-alert bar. */
export const THAW_MIN_SCORE = HIGH_THRESHOLD;
/** Independent publishers (outlet tier <= CORROBORATION_MAX_TIER) needed. */
export const THAW_MIN_PUBLISHERS = 2;
/** A thawed tracker is not refrozen by Prune for this long. */
export const FREEZE_GRACE_DAYS = 30;
/** At most one thaw per tracker in this many hours. */
export const THAW_MIN_INTERVAL_HOURS = 24;
/** A thaw whose nightly could not be dispatched is retried for this long. */
export const DISPATCH_RETRY_HOURS = 24;
/** Entries kept in freezer-log.json. */
export const FREEZER_LOG_MAX_ENTRIES = 500;

export const PRUNE_FREEZE_REASON_PREFIX = 'Prune:';

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export interface FrozenMarker {
  since: string;
  reason: string;
}

export interface ThawedMarker {
  at: string;
  reason: string;
}

/** The fields of tracker.json this module reads. */
export interface FreezerConfig {
  slug?: string;
  status?: string;
  temporal?: string;
  frozen?: FrozenMarker;
  thawed?: ThawedMarker;
}

export function isFrozen(c: FreezerConfig | null | undefined): boolean {
  return !!c && !!c.frozen && typeof c.frozen === 'object' && typeof c.frozen.since === 'string';
}

/** Days since the last thaw, or null when the tracker was never thawed. */
export function daysSinceThaw(c: FreezerConfig, now: Date): number | null {
  const at = c.thawed?.at ? Date.parse(c.thawed.at) : NaN;
  return Number.isNaN(at) ? null : (now.getTime() - at) / DAY_MS;
}

/** Why Prune must leave a thawed tracker alone, or null when it may judge it. */
export function freezeGraceBlock(c: FreezerConfig, now: Date): string | null {
  const d = daysSinceThaw(c, now);
  if (d === null || d >= FREEZE_GRACE_DAYS) return null;
  return `thawed ${Math.floor(d)} day(s) ago (grace ${FREEZE_GRACE_DAYS} days)`;
}

// ── Thaw rule ────────────────────────────────────────────────────────────

/** The fields of a triage-log entry the rule reads (scripts/hourly-types.ts TriageLogEntry). */
export interface ThawLogEntry {
  timestamp: string;
  scanType?: string;
  decision?: string;
  confidence?: number | null;
  candidate: AlertSource & { matchedTracker?: string | null; timestamp?: string };
}

export interface ThawEvidence {
  title: string;
  url: string;
  publisher: string;
  tier: number;
  score: number;
  seenAt: string;
}

export interface ThawDecision {
  thaw: boolean;
  reason: string;
  evidence: ThawEvidence[];
}

/**
 * Whether the light scan's recent coverage of `slug` is enough to thaw it.
 * Only light-scan entries routed to the tracker count; coverage before the
 * day it was frozen does not (that news is what it was frozen after).
 */
export function decideThaw(slug: string, frozen: FrozenMarker, entries: ThawLogEntry[], now: Date): ThawDecision {
  const from = Math.max(now.getTime() - THAW_WINDOW_HOURS * HOUR_MS, Date.parse(`${frozen.since}T00:00:00Z`) || 0);
  const evidence: ThawEvidence[] = [];
  const keys = new Set<string>();
  const seenUrls = new Set<string>();
  for (const e of entries) {
    if (e.scanType !== 'light' || e.candidate?.matchedTracker !== slug) continue;
    const score = typeof e.confidence === 'number' ? e.confidence : 0;
    if (score < THAW_MIN_SCORE) continue;
    const t = Date.parse(e.timestamp);
    if (Number.isNaN(t) || t < from || t > now.getTime()) continue;
    if (seenUrls.has(e.candidate.url)) continue;
    seenUrls.add(e.candidate.url);
    const p = publisherOf(e.candidate);
    if (p.outletTier > CORROBORATION_MAX_TIER) continue;
    keys.add(p.key);
    evidence.push({
      title: e.candidate.title,
      url: e.candidate.url,
      publisher: p.name,
      tier: p.outletTier,
      score: Math.round(score * 100) / 100,
      seenAt: e.timestamp,
    });
  }
  const official = evidence.find((e) => e.tier === 1);
  if (keys.size >= THAW_MIN_PUBLISHERS) {
    const names = [...new Set(evidence.map((e) => e.publisher))];
    return {
      thaw: true,
      reason: `${keys.size} independent publishers in ${THAW_WINDOW_HOURS} h at score >= ${THAW_MIN_SCORE} (${names.slice(0, 4).join(', ')})`,
      evidence: evidence,
    };
  }
  if (official) {
    return {
      thaw: true,
      reason: `tier 1 source in ${THAW_WINDOW_HOURS} h at score >= ${THAW_MIN_SCORE} (${official.publisher})`,
      evidence: evidence,
    };
  }
  return {
    thaw: false,
    reason: evidence.length
      ? `${keys.size} qualifying publisher(s) in ${THAW_WINDOW_HOURS} h, ${THAW_MIN_PUBLISHERS} needed`
      : 'no qualifying coverage',
    evidence: evidence,
  };
}

// ── Audit log (public/_hourly/freezer-log.json, written by light-scan.yml only) ──

export type NightlyDispatch = 'dispatch' | 'deferred' | 'expired';

export interface FreezeLogEntry {
  type: 'freeze';
  slug: string;
  /** The marker's `since`. */
  since: string;
  reason: string;
  /** When the light scan first saw the marker. */
  recordedAt: string;
}

export interface ThawLogRecord {
  type: 'thaw';
  slug: string;
  at: string;
  /** The `since` of the marker that was removed. */
  frozenSince: string;
  reason: string;
  evidence: ThawEvidence[];
  /**
   * The nightly run for the slug: `dispatch` (asked for), `deferred` (a
   * nightly was already queued or running; retried by later scans for
   * DISPATCH_RETRY_HOURS), `expired` (never dispatched; the scheduled
   * nightly takes the tracker when it is due).
   */
  nightly: NightlyDispatch;
  nightlyAt?: string;
}

export type FreezerLogEntry = FreezeLogEntry | ThawLogRecord;

export interface FreezerLog {
  version: 1;
  entries: FreezerLogEntry[];
}

export function emptyLog(): FreezerLog {
  return { version: 1, entries: [] };
}

export function parseFreezerLog(raw: unknown): FreezerLog {
  if (!raw || typeof raw !== 'object' || !Array.isArray((raw as FreezerLog).entries)) return emptyLog();
  return { version: 1, entries: (raw as FreezerLog).entries.filter((e) => e && (e.type === 'freeze' || e.type === 'thaw')) };
}

function lastThaw(log: FreezerLog, slug: string): ThawLogRecord | undefined {
  for (let i = log.entries.length - 1; i >= 0; i--) {
    const e = log.entries[i];
    if (e.type === 'thaw' && e.slug === slug) return e;
  }
  return undefined;
}

export interface TrackerState {
  slug: string;
  config: FreezerConfig;
}

export interface FreezerPassInput {
  trackers: TrackerState[];
  entries: ThawLogEntry[];
  log: FreezerLog;
  now: Date;
  /**
   * Whether a nightly run is queued or in progress (null: could not tell).
   * Called at most once, and only when a nightly has to be asked for: a
   * dispatch while one is queued would replace that pending run, which may
   * be the scheduled nightly for every tracker.
   */
  nightlyInFlight: () => boolean | null;
}

export interface FreezerPassResult {
  log: FreezerLog;
  /** Slugs to thaw now, with their new `thawed` marker. */
  thaws: { slug: string; thawed: ThawedMarker; frozen: FrozenMarker; decision: ThawDecision }[];
  /** Slugs whose nightly should be dispatched after the commit. */
  dispatch: string[];
  /** One line per tracker considered, for the step log. */
  notes: string[];
}

/**
 * One light-scan pass: records freezes it has not logged yet, decides thaws,
 * and settles which nightly runs to ask for. Returns a new log; the caller
 * writes it and the tracker.json edits.
 */
export function freezerPass(input: FreezerPassInput): FreezerPassResult {
  const { trackers, entries, now } = input;
  const log: FreezerLog = { version: 1, entries: input.log.entries.map((e) => ({ ...e })) };
  const notes: string[] = [];
  const thaws: FreezerPassResult['thaws'] = [];
  const nowIso = now.toISOString();
  let inFlight: boolean | null | undefined;
  const canDispatchNow = (): boolean => {
    if (inFlight === undefined) inFlight = input.nightlyInFlight();
    return inFlight === false;
  };

  for (const { slug, config } of trackers) {
    if (!isFrozen(config) || config.status !== 'active') continue;
    const frozen = config.frozen!;
    const logged = log.entries.some((e) => e.type === 'freeze' && e.slug === slug && e.since === frozen.since);
    if (!logged) {
      log.entries.push({ type: 'freeze', slug, since: frozen.since, reason: frozen.reason, recordedAt: nowIso });
      notes.push(`recorded freeze of ${slug} (since ${frozen.since})`);
    }
    const prev = lastThaw(log, slug);
    if (prev && now.getTime() - Date.parse(prev.at) < THAW_MIN_INTERVAL_HOURS * HOUR_MS) {
      notes.push(`${slug}: frozen; thawed ${prev.at}, at most one thaw per ${THAW_MIN_INTERVAL_HOURS} h`);
      continue;
    }
    const decision = decideThaw(slug, frozen, entries, now);
    if (!decision.thaw) {
      notes.push(`${slug}: stays frozen (${decision.reason})`);
      continue;
    }
    const thawed: ThawedMarker = { at: nowIso, reason: decision.reason };
    thaws.push({ slug, thawed, frozen, decision });
    const canDispatch = canDispatchNow();
    log.entries.push({
      type: 'thaw', slug, at: nowIso, frozenSince: frozen.since, reason: decision.reason,
      evidence: decision.evidence.slice(0, 6),
      nightly: canDispatch ? 'dispatch' : 'deferred',
      ...(canDispatch ? { nightlyAt: nowIso } : {}),
    });
    notes.push(`${slug}: THAW — ${decision.reason}`);
  }

  // Thaws whose nightly could not be asked for yet: ask now if nothing is in
  // flight, give up (the schedule takes over) after DISPATCH_RETRY_HOURS.
  const dispatch = new Set<string>();
  for (const e of log.entries) {
    if (e.type !== 'thaw') continue;
    if (e.at === nowIso) {
      if (e.nightly === 'dispatch') dispatch.add(e.slug);
      continue;
    }
    if (e.nightly !== 'deferred') continue;
    if (now.getTime() - Date.parse(e.at) >= DISPATCH_RETRY_HOURS * HOUR_MS) {
      e.nightly = 'expired';
      notes.push(`${e.slug}: nightly never dispatched in ${DISPATCH_RETRY_HOURS} h; the scheduled nightly takes it when due`);
    } else if (canDispatchNow()) {
      e.nightly = 'dispatch';
      e.nightlyAt = nowIso;
      dispatch.add(e.slug);
    }
  }

  if (log.entries.length > FREEZER_LOG_MAX_ENTRIES) log.entries = log.entries.slice(-FREEZER_LOG_MAX_ENTRIES);
  return { log, thaws, dispatch: [...dispatch].sort(), notes };
}

// ── tracker.json edits that keep the file's layout ────────────────────────

/** `"key": value` rendered in a 2-space file, nested lines indented to match `indent`. */
function renderPair(key: string, value: unknown, indent: string): string {
  const body = JSON.stringify(value, null, 2).split('\n').join(`\n${indent}`);
  return `${JSON.stringify(key)}: ${body}`;
}

/** Insert or replace a top-level property, placing a new one right after `after`. */
function setTopLevel(text: string, root: JsonNode, key: string, value: unknown, after: string): TextEdit {
  if (root.kind !== 'object') throw new Error('tracker.json is not an object');
  const existing = prop(root, key);
  const anchor = prop(root, after) ?? root.props[root.props.length - 1];
  if (!anchor) throw new Error('tracker.json has no properties');
  // A one-line object (written by JSON.stringify without indentation) gets a
  // one-line property; an indented one gets the anchor's indentation.
  const sameLine = text.slice(root.start, anchor.keyStart).indexOf('\n') < 0;
  if (sameLine) {
    const compact = JSON.stringify(value);
    if (existing) return { start: existing.value.start, end: existing.value.end, text: compact };
    return { start: anchor.value.end, end: anchor.value.end, text: `,${JSON.stringify(key)}:${compact}` };
  }
  const lineStart = text.lastIndexOf('\n', anchor.keyStart) + 1;
  const indent = text.slice(lineStart, anchor.keyStart);
  const rendered = JSON.stringify(value, null, 2).split('\n').join(`\n${indent}`);
  if (existing) return { start: existing.value.start, end: existing.value.end, text: rendered };
  return { start: anchor.value.end, end: anchor.value.end, text: `,\n${indent}${renderPair(key, value, indent)}` };
}

function checked(text: string, out: string, expected: Record<string, unknown>): string {
  const parsed = JSON.parse(out);
  if (JSON.stringify(parsed) !== JSON.stringify(expected)) {
    // Never expected; a full re-serialisation is always correct.
    return JSON.stringify(expected, null, 2) + (text.endsWith('\n') ? '\n' : '');
  }
  return out;
}

/** tracker.json text with `frozen` set (after `status`) and any `thawed` removed. */
export function freezeConfigText(text: string, marker: FrozenMarker): string {
  if (!ISO_DAY.test(marker.since)) throw new Error(`frozen.since must be YYYY-MM-DD, got ${marker.since}`);
  const obj = JSON.parse(text) as Record<string, unknown>;
  const expected: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'thawed' || k === 'frozen') continue;
    expected[k] = v;
    if (k === 'status') expected.frozen = marker;
  }
  if (!('frozen' in expected)) expected.frozen = marker;
  // Two passes: positions shift after the first edit.
  let out = text;
  let root = parseLocated(out);
  const drop = removeProp(out, root, 'thawed');
  if (drop) {
    out = applyEdits(out, [drop]);
    root = parseLocated(out);
  }
  if (prop(root, 'frozen')) {
    out = applyEdits(out, [removeProp(out, root, 'frozen')!]);
    root = parseLocated(out);
  }
  out = applyEdits(out, [setTopLevel(out, root, 'frozen', marker, 'status')]);
  return checked(text, out, expected);
}

/** tracker.json text with `frozen` removed and `thawed` set in its place. */
export function thawConfigText(text: string, marker: ThawedMarker): string {
  const obj = JSON.parse(text) as Record<string, unknown>;
  const expected: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'frozen' || k === 'thawed') continue;
    expected[k] = v;
    if (k === 'status') expected.thawed = marker;
  }
  if (!('thawed' in expected)) expected.thawed = marker;
  let out = text;
  let root = parseLocated(out);
  for (const key of ['frozen', 'thawed']) {
    const e = removeProp(out, root, key);
    if (e) {
      out = applyEdits(out, [e]);
      root = parseLocated(out);
    }
  }
  out = applyEdits(out, [setTopLevel(out, root, 'thawed', marker, 'status')]);
  return checked(text, out, expected);
}
