/**
 * simulate.ts — what the next runs would translate, without a model.
 *
 * Takes today's pending set and memory, then for each simulated run builds
 * the string table exactly as `extractRun` does, pretends every queued string
 * came back accepted (except the replies the checks are known to reject, see
 * `modelCopies`), and writes back in memory every pending file the memory now
 * covers. Run under the previous order (`legacyPriority`, activity rank, the
 * old per-part check) and under the new one to compare.
 *
 * Nothing is written to disk.
 */
import { join } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { FIELD_SPECS, specKeyFor } from '../lib/translation-run.js';
import { proseOf } from '../check-translations.js';
import { loadPending } from './run.js';
import {
  buildStringTable,
  harvestCurrent,
  materialise,
  partRejectReason,
  rankTrackers,
  readMemory,
  rejectReason,
  type PendingFile,
  type TableItem,
} from './string-table.js';
import { audienceGroup, audienceRank, isRecentDigest, readBehindDays, partitionAgeDays, priorityOf, readAudienceConfigs, RECENT_EVENT_DAYS, type Priority } from './priority.js';
import { topicReaders } from '../lib/topic-readers.js';

const DAY_MS = 86_400_000;

/** The order before this change (#596): meta, kpis, ten newest digests, events of 30 days, timeline, claims/political, other files, the rest. */
export function legacyPriority(file: PendingFile, rootIndex: number, now: number): Priority {
  const { rel } = file;
  if (rel === 'meta.json') return { tier: 0, group: 0, sub: 0 };
  if (rel === 'kpis.json') return { tier: 1, group: 0, sub: 0 };
  if (rel === 'digests.json') return rootIndex >= 10 ? { tier: 7, group: 0, sub: 1e9 } : { tier: 2, group: 0, sub: 0 };
  const m = /^events\/(\d{4}-\d{2}-\d{2})\.json$/.exec(rel);
  if (m) {
    const t = Date.parse(`${m[1]}T00:00:00Z`);
    const age = Number.isFinite(t) ? (now - t) / DAY_MS : Infinity;
    const sub = Number.isFinite(t) ? -Math.floor(t / DAY_MS) : 0;
    return { tier: age <= 30 ? 3 : 7, group: 0, sub };
  }
  if (rel === 'timeline.json') return { tier: 4, group: 0, sub: 0 };
  if (rel === 'claims.json' || rel === 'political.json') return { tier: 5, group: 0, sub: 0 };
  return { tier: 6, group: 0, sub: 0 };
}

/**
 * Would a model hand this text back unchanged? Yes for a run of names (an
 * outlet list), which is what the long footerNotes split into.
 */
export function modelCopies(text: string): boolean {
  return (proseOf(text).match(/(?<![\p{L}])\p{Ll}{2,}/gu) ?? []).length < 3;
}

/** Would the reply checks reject this item when the model copies what it would copy? */
export function predictedRejection(item: TableItem, locale: string, order: 'old' | 'new'): boolean {
  if (!item.parts) return false;
  const check = order === 'old' ? rejectReason : partRejectReason;
  const checkEnglish = !item.f.endsWith(' operationName');
  return item.parts.some((p) => modelCopies(p.text) && check(p.text, p.text, locale, checkEnglish) !== null);
}

export interface SimRun {
  run: number;
  /** Distinct strings sent. */
  queued: number;
  queuedChars: number;
  rejected: number;
  /** Backlog files completed by this run, by audience group of their tracker. */
  backlogWritten: { mx: number; latam: number; rest: number };
  /** After this run. */
  heroes: number;
  kpisCurrent: number;
  recentEventsCurrent: number;
  /** Trackers whose digests of the last 14 days are all translated. */
  recentDigestsCurrent: number;
  /** Trackers that gained a Spanish hero in this run. */
  newHeroes: string[];
}

export interface SimResult {
  order: 'old' | 'new';
  trackers: number;
  heroesBefore: number;
  kpisBefore: number;
  recentEventsTotal: number;
  recentEventsBefore: number;
  recentDigestsTotal: number;
  recentDigestsBefore: number;
  runs: SimRun[];
}

export function simulate(opts: {
  root: string;
  locale: string;
  slugs: string[];
  now: number;
  runs: number;
  maxChars: number;
  maxChunks: number;
  order: 'old' | 'new';
}): SimResult {
  const { root, locale, slugs, now, order } = opts;
  const trackersDir = join(root, 'trackers');
  let pending = loadPending(trackersDir, slugs, locale);
  const memory = readMemory(root, locale);
  harvestCurrent(trackersDir, slugs, memory);
  const activity = rankTrackers(trackersDir, slugs, now);
  const rank = order === 'new' ? audienceRank(slugs, readAudienceConfigs(trackersDir, slugs), topicReaders(root), activity, readBehindDays(trackersDir, slugs, locale)) : activity;
  const priority = order === 'new' ? priorityOf : legacyPriority;

  const withMeta = new Set<string>();
  for (const slug of slugs) {
    try {
      readFileSync(join(trackersDir, slug, 'data', 'meta.json'));
      withMeta.add(slug);
    } catch {
      /* no English meta */
    }
  }
  const allRecent = new Set<string>();
  for (const slug of slugs) {
    // Recent partitions on disk, pending or not.
    const evDir = join(trackersDir, slug, 'data', 'events');
    try {
      for (const f of readdirSync(evDir)) {
        const age = partitionAgeDays(`events/${f}`, now);
        if (age !== null && age <= RECENT_EVENT_DAYS) allRecent.add(`${slug}/events/${f}`);
      }
    } catch {
      /* no partitions */
    }
  }
  const recentEventsTotal = allRecent.size;
  // Trackers with a digest in the last 14 days, and those already covered
  // (their digests.json is not pending at all).
  const recentDigestCount = new Map<string, number>();
  for (const slug of slugs) {
    try {
      const d = JSON.parse(readFileSync(join(trackersDir, slug, 'data', 'digests.json'), 'utf8'));
      const n = Array.isArray(d) ? d.filter((e) => isRecentDigest(e, now)).length : 0;
      if (n > 0) recentDigestCount.set(slug, n);
    } catch {
      /* none */
    }
  }
  const digestsDone = new Set([...recentDigestCount.keys()].filter((s) => !pending.some((f) => f.slug === s && f.rel === 'digests.json')));
  const configs = readAudienceConfigs(trackersDir, slugs);
  const isPending = (slug: string, rel: string) => pending.some((f) => f.slug === slug && f.rel === rel);
  const heroes = () => [...withMeta].filter((s) => !isPending(s, 'meta.json')).length;
  const kpisCurrent = () => slugs.filter((s) => !isPending(s, 'kpis.json')).length;
  const recentCurrent = () => [...allRecent].filter((k) => !pending.some((f) => `${f.slug}/${f.rel}` === k)).length;

  const result: SimResult = {
    order,
    trackers: slugs.length,
    heroesBefore: heroes(),
    kpisBefore: kpisCurrent(),
    recentEventsTotal,
    recentEventsBefore: recentCurrent(),
    recentDigestsTotal: recentDigestCount.size,
    recentDigestsBefore: digestsDone.size,
    runs: [],
  };

  for (let run = 1; run <= opts.runs; run++) {
    const table = buildStringTable({ files: pending, trackerRank: rank, memory, now, maxChars: opts.maxChars, maxChunks: opts.maxChunks, priority });
    let rejected = 0;
    const day = new Date(now).toISOString().slice(0, 10);
    for (const item of table.chunks.flat()) {
      if (predictedRejection(item, locale, order)) {
        rejected++;
        continue;
      }
      memory.entries[item.hash] = { t: item.text, d: day };
    }
    const backlogWritten = { mx: 0, latam: 0, rest: 0 };
    const newHeroes: string[] = [];
    const still: PendingFile[] = [];
    for (const f of pending) {
      const spec = specKeyFor(f.rel)!;
      const text = readFileSync(join(trackersDir, f.slug, 'data', f.rel), 'utf8');
      const res = materialise(f.rel, text, FIELD_SPECS[spec].map((x) => x.path), memory);
      if (!res) {
        still.push(f);
        continue;
      }
      if (f.rel === 'meta.json') newHeroes.push(f.slug);
      if (f.rel === 'digests.json') {
        const recent = recentDigestCount.get(f.slug) ?? 0;
        if (recent > 0 && (res.entries ?? Infinity) >= recent) digestsDone.add(f.slug);
        // A partial log stays pending; its strings are in the memory now.
        if (res.entries !== undefined) still.push(f);
        continue;
      }
      const age = partitionAgeDays(f.rel, now);
      const isBacklog = f.rel !== 'meta.json' && f.rel !== 'kpis.json' && !(age !== null && age <= RECENT_EVENT_DAYS);
      if (isBacklog) {
        const g = audienceGroup(configs.get(f.slug) ?? {});
        backlogWritten[g === 0 ? 'mx' : g === 1 ? 'latam' : 'rest']++;
      }
    }
    pending = still;
    result.runs.push({
      run,
      queued: table.stats.queued,
      queuedChars: table.stats.queuedChars,
      rejected,
      backlogWritten,
      heroes: heroes(),
      kpisCurrent: kpisCurrent(),
      recentEventsCurrent: recentCurrent(),
      recentDigestsCurrent: digestsDone.size,
      newHeroes,
    });
  }
  return result;
}

/** Markdown comparison of two simulations. */
export function simulationMarkdown(locale: string, old: SimResult, neu: SimResult): string[] {
  const bl = (r: SimRun) => `${r.backlogWritten.mx}/${r.backlogWritten.latam}/${r.backlogWritten.rest}`;
  const lines = [
    `### Simulated next ${neu.runs.length} run(s), ${locale}: previous order → new order`,
    '',
    `${neu.trackers} tracker(s). Today: ${neu.heroesBefore} with a current ${locale} hero (meta.json), ${neu.kpisBefore} with current kpis, ` +
      `${neu.recentEventsBefore}/${neu.recentEventsTotal} event partitions of the last 7 days, ${neu.recentDigestsBefore}/${neu.recentDigestsTotal} trackers with their last 14 days of digests.`,
    'Every queued string is taken as accepted except replies the checks are known to reject; the English is held at today\'s state (no new news between runs).',
    '',
    '| After run | Heroes | KPIs | Events ≤ 7 d | Digests ≤ 14 d | Backlog files done MX/LatAm/rest | Rejected strings |',
    '|---|---|---|---|---|---|---|',
  ];
  for (let i = 0; i < neu.runs.length; i++) {
    const o = old.runs[i];
    const n = neu.runs[i];
    lines.push(
      `| ${n.run} | ${o.heroes} → ${n.heroes} | ${o.kpisCurrent} → ${n.kpisCurrent} | ${o.recentEventsCurrent} → ${n.recentEventsCurrent} | ` +
        `${o.recentDigestsCurrent} → ${n.recentDigestsCurrent} | ${bl(o)} → ${bl(n)} | ${o.rejected} → ${n.rejected} |`,
    );
  }
  lines.push('');
  const oldHeroes = new Set(old.runs.flatMap((r) => r.newHeroes));
  const extra = neu.runs.flatMap((r) => r.newHeroes).filter((s) => !oldHeroes.has(s));
  if (extra.length) lines.push(`Heroes only the new order completes: ${extra.join(', ')}`, '');
  return lines;
}
