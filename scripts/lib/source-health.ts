/**
 * source-health.ts — per-source health for the breaking-news scans (pure).
 *
 * Why: until 2026-12 a feed that answered 404 printed one `::warning::` per
 * heavy run among dozens, and a feed that answered 200 with nothing new was
 * counted "ok": El País's old portada feed had served no item since July 2020
 * and every run counted it as working; GDELT delivered 0 items for weeks.
 * Nobody noticed, because nothing kept a memory of what each source had done.
 *
 * What it keeps, per source (an RSS URL, `bsky:<handle>`, `tg:<channel>`,
 * `gdacs`, `gdelt:gkg`):
 *   - lastAttempt / lastSuccess (a fetch that answered and parsed),
 *   - lastItemAt: the newest publication date the source has ever shown us,
 *   - items24h: items dated within 24 h of the latest successful fetch,
 *   - consecutiveFailures and the last error.
 *
 * A source is *silent* when its newest item (or, never having shown one, the
 * first time we polled it) is at least SILENT_DAYS old, whether its fetches
 * fail or succeed. Silence is what matters: a feed that answers 200 with a
 * 2020 item is as dead as one that answers 404.
 *
 * Each scan keeps its own file (one writer per file, ADR-0004/0005):
 *   - the light scan:  public/_hourly/source-health.json (state/light-scan),
 *   - the heavy scan:  public/_hourly/heavy-source-health.json (state/hourly-scan).
 * The light scan, which runs every 15 minutes and already pulls the heavy
 * scan's branch read-only, decides the alert for both and records what it
 * alerted in its own file, so each outage is announced once to the PRIVATE
 * ops chat and a recovery clears it.
 */

/** Days without a new item after which a source is reported. */
export const SILENT_DAYS = 3;
/** A record not attempted for this long belongs to a source no longer configured. */
export const FORGET_AFTER_DAYS = 7;
/** Publication dates further than this in the future are ignored. */
const FUTURE_SKEW_MS = 60 * 60 * 1000;
const DAY_MS = 24 * 3600_000;
/** Lines listed in one alert before "and N more". */
const MAX_ALERT_LINES = 20;
/** Telegram caps a message at 4,096 characters. */
const MAX_ALERT_CHARS = 3_500;
/**
 * Kinds that are alerted. A per-tracker Google News search can be quiet for
 * days because its topic is (a ceasefire, an observatory between results):
 * those are counted in the alert and the log, not announced one by one.
 */
export const ALERTED_KINDS: ReadonlySet<SourceKind> = new Set(['rss', 'bluesky', 'telegram', 'gdacs', 'gdelt']);

export type SourceKind = 'rss' | 'gnews' | 'bluesky' | 'telegram' | 'gdacs' | 'gdelt';
export type ScanName = 'light' | 'heavy';

/** What one poll of one source returned. */
export interface SourceObservation {
  id: string;
  kind: SourceKind;
  ok: boolean;
  error?: string;
  /** Items the source returned, any age. */
  items: number;
  /** Of those, items published in the 24 h before the poll. */
  items24h: number;
  /** Newest publication date among the items (ISO), or null when none was dated. */
  newestItemAt: string | null;
}

export interface SourceHealthRecord {
  kind: SourceKind;
  firstSeen: string;
  lastAttempt: string;
  lastSuccess: string | null;
  lastItemAt: string | null;
  items24h: number;
  consecutiveFailures: number;
  lastError?: string;
}

export interface SourceHealthFile {
  version: 1;
  scan: ScanName;
  updatedAt: string;
  sources: Record<string, SourceHealthRecord>;
  /**
   * Light-scan file only: the silent sources already announced, keyed
   * `<scan>:<id>`, with the time of the alert. Cleared when the source
   * delivers again, so the next outage is announced again.
   */
  alerted?: Record<string, string>;
}

export function emptyHealthFile(scan: ScanName, now: Date = new Date()): SourceHealthFile {
  return { version: 1, scan, updatedAt: now.toISOString(), sources: {} };
}

/** Accepts anything (a missing, older or hand-edited file) and returns a usable file. */
export function coerceHealthFile(raw: unknown, scan: ScanName, now: Date = new Date()): SourceHealthFile {
  const f = raw as Partial<SourceHealthFile> | null | undefined;
  if (!f || typeof f !== 'object' || f.version !== 1 || typeof f.sources !== 'object' || f.sources === null) {
    return emptyHealthFile(scan, now);
  }
  return {
    version: 1,
    scan,
    updatedAt: typeof f.updatedAt === 'string' ? f.updatedAt : now.toISOString(),
    sources: { ...f.sources },
    ...(f.alerted && typeof f.alerted === 'object' ? { alerted: { ...f.alerted } } : {}),
  };
}

/**
 * Summarise the publication dates one poll returned: how many items, how many
 * from the last 24 h, and the newest. Undated and unparseable dates count as
 * items but never as fresh; dates more than an hour ahead are ignored.
 */
export function observeDates(dates: ReadonlyArray<string | null | undefined>, now: Date = new Date()): Pick<SourceObservation, 'items' | 'items24h' | 'newestItemAt'> {
  let newest = -Infinity;
  let in24h = 0;
  for (const d of dates) {
    const t = d ? Date.parse(d) : NaN;
    if (Number.isNaN(t) || t > now.getTime() + FUTURE_SKEW_MS) continue;
    if (t > newest) newest = t;
    if (now.getTime() - t <= DAY_MS) in24h++;
  }
  return {
    items: dates.length,
    items24h: in24h,
    newestItemAt: Number.isFinite(newest) ? new Date(newest).toISOString() : null,
  };
}

/** One observation for a source that could not be fetched. */
export function failedObservation(id: string, kind: SourceKind, error: string): SourceObservation {
  return { id, kind, ok: false, error, items: 0, items24h: 0, newestItemAt: null };
}

/**
 * Merge several polls of the same source within one run (the heavy scan
 * fetches a URL once per tracker that lists it): one success makes the run a
 * success, and the newest item wins.
 */
export function mergeObservations(obs: ReadonlyArray<SourceObservation>): SourceObservation[] {
  const byId = new Map<string, SourceObservation>();
  for (const o of obs) {
    const prev = byId.get(o.id);
    if (!prev) { byId.set(o.id, { ...o }); continue; }
    const newest = [prev.newestItemAt, o.newestItemAt].filter((x): x is string => !!x).sort().pop() ?? null;
    byId.set(o.id, {
      id: o.id,
      kind: prev.kind,
      ok: prev.ok || o.ok,
      ...(prev.ok || o.ok ? {} : { error: o.error ?? prev.error }),
      items: Math.max(prev.items, o.items),
      items24h: Math.max(prev.items24h, o.items24h),
      newestItemAt: newest,
    });
  }
  return [...byId.values()];
}

/**
 * Fold one run's observations into the file. Sources not observed this run
 * keep their record untouched; records not attempted for FORGET_AFTER_DAYS
 * are dropped (the source left the configuration). Returns a new file.
 */
export function applyObservations(
  file: SourceHealthFile,
  observations: ReadonlyArray<SourceObservation>,
  now: Date = new Date(),
): SourceHealthFile {
  const ts = now.toISOString();
  const sources: Record<string, SourceHealthRecord> = { ...file.sources };
  for (const o of mergeObservations(observations)) {
    const prev = sources[o.id];
    const rec: SourceHealthRecord = prev
      ? { ...prev, kind: o.kind }
      : { kind: o.kind, firstSeen: ts, lastAttempt: ts, lastSuccess: null, lastItemAt: null, items24h: 0, consecutiveFailures: 0 };
    rec.lastAttempt = ts;
    if (o.ok) {
      rec.lastSuccess = ts;
      rec.consecutiveFailures = 0;
      rec.items24h = o.items24h;
      delete rec.lastError;
      if (o.newestItemAt && (!rec.lastItemAt || o.newestItemAt > rec.lastItemAt)) rec.lastItemAt = o.newestItemAt;
    } else {
      rec.consecutiveFailures += 1;
      rec.items24h = 0;
      rec.lastError = (o.error ?? 'failed').slice(0, 200);
    }
    sources[o.id] = rec;
  }
  const forgetBefore = now.getTime() - FORGET_AFTER_DAYS * DAY_MS;
  for (const [id, rec] of Object.entries(sources)) {
    if (Date.parse(rec.lastAttempt) < forgetBefore) delete sources[id];
  }
  return { ...file, updatedAt: ts, sources };
}

/** Since when the source has shown nothing new: its newest item, else when we first polled it. */
export function silentSince(rec: SourceHealthRecord): string {
  return rec.lastItemAt ?? rec.firstSeen;
}

/** True when the source has delivered no new item for `days` days. */
export function isSilent(rec: SourceHealthRecord, now: Date = new Date(), days: number = SILENT_DAYS): boolean {
  const since = Date.parse(silentSince(rec));
  return !Number.isNaN(since) && now.getTime() - since >= days * DAY_MS;
}

export interface SilentSource {
  key: string;
  scan: ScanName;
  id: string;
  record: SourceHealthRecord;
}

export function silentSources(files: ReadonlyArray<SourceHealthFile>, now: Date = new Date(), days: number = SILENT_DAYS): SilentSource[] {
  const out: SilentSource[] = [];
  for (const f of files) {
    for (const [id, record] of Object.entries(f.sources)) {
      if (isSilent(record, now, days)) out.push({ key: `${f.scan}:${id}`, scan: f.scan, id, record });
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export interface HealthAlertPlan {
  /** The text for the private ops chat, or null when nothing new is silent. */
  text: string | null;
  /** `alerted` to store once the text was sent (or now, when there is no text). */
  alerted: Record<string, string>;
  newlySilent: SilentSource[];
  recovered: string[];
}

function describeRecord(s: SilentSource, now: Date): string {
  const r = s.record;
  const days = Math.floor((now.getTime() - Date.parse(silentSince(r))) / DAY_MS);
  const last = r.lastItemAt ? `last item ${r.lastItemAt.slice(0, 10)} (${days} d)` : `no dated item since ${r.firstSeen.slice(0, 10)}`;
  const fail = r.consecutiveFailures > 0 ? `; ${r.consecutiveFailures} failed polls in a row${r.lastError ? `: ${r.lastError}` : ''}` : '; answers, but nothing new';
  return `• [${s.scan} ${r.kind}] ${s.id} — ${last}${fail}`;
}

/**
 * Decide the ops alert for this run. Each silent source is announced once:
 * `alerted` remembers it until the source delivers again (it is then listed
 * as recovered in the next alert, if any, and forgotten). Entries for sources
 * that no longer exist are dropped quietly.
 */
export function planHealthAlert(
  files: ReadonlyArray<SourceHealthFile>,
  alerted: Readonly<Record<string, string>>,
  now: Date = new Date(),
  days: number = SILENT_DAYS,
): HealthAlertPlan {
  const all = silentSources(files, now, days);
  const silent = all.filter((s) => ALERTED_KINDS.has(s.record.kind));
  const quietSearches = all.length - silent.length;
  const silentKeys = new Set(silent.map((s) => s.key));
  const known = new Set(files.flatMap((f) => Object.keys(f.sources).map((id) => `${f.scan}:${id}`)));
  const next: Record<string, string> = {};
  const recovered: string[] = [];
  for (const [key, at] of Object.entries(alerted)) {
    if (silentKeys.has(key)) next[key] = at;
    else if (known.has(key)) recovered.push(key);
  }
  const newlySilent = silent.filter((s) => !(s.key in alerted));
  if (newlySilent.length === 0) return { text: null, alerted: next, newlySilent, recovered };

  for (const s of newlySilent) next[s.key] = now.toISOString();
  const header =
    `source-health: ${newlySilent.length} source(s) delivered no new item for ${days}+ days ` +
    `(${silent.length} silent in all). Fix or remove them in src/lib/tracker-feeds.ts / realtime-sources.ts / tracker.json ai.rssFeeds.`;
  const tail = [
    ...(recovered.length ? [`Delivering again: ${recovered.join(', ')}`.slice(0, 300)] : []),
    ...(quietSearches ? [`Also ${quietSearches} per-tracker Google News search(es) with nothing new for ${days}+ days (not alerted one by one).`] : []),
  ];
  // Whole lines only, within Telegram's limit, then "and N more".
  let budget = MAX_ALERT_CHARS - header.length - tail.join('\n').length - 40;
  const lines: string[] = [];
  for (const s of newlySilent) {
    const line = describeRecord(s, now).slice(0, 300);
    if (lines.length >= MAX_ALERT_LINES || line.length + 1 > budget) break;
    lines.push(line);
    budget -= line.length + 1;
  }
  if (lines.length < newlySilent.length) lines.push(`… and ${newlySilent.length - lines.length} more`);
  const text = [header, ...lines, ...tail].join('\n');
  return { text, alerted: next, newlySilent, recovered };
}

/** One line per kind for the run log: sources, silent, failing. */
export function summarizeHealth(file: SourceHealthFile, now: Date = new Date()): string[] {
  const byKind = new Map<string, { n: number; silent: number; failing: number; items24h: number }>();
  for (const r of Object.values(file.sources)) {
    const k = byKind.get(r.kind) ?? { n: 0, silent: 0, failing: 0, items24h: 0 };
    k.n++;
    if (isSilent(r, now)) k.silent++;
    if (r.consecutiveFailures > 0) k.failing++;
    k.items24h += r.items24h;
    byKind.set(r.kind, k);
  }
  return [...byKind.entries()].sort().map(([kind, k]) =>
    `${file.scan} ${kind}: ${k.n} source(s), ${k.failing} failing now, ${k.silent} silent ${SILENT_DAYS}+ days, ${k.items24h} item(s) dated in the last 24 h`);
}
