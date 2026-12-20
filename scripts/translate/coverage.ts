/**
 * coverage.ts — how much of each priority tier a locale serves now.
 *
 * File level, because the site serves per file (#591, `src/lib/locale-data.ts`):
 * a file counts when its translation is recorded for today's English text.
 *
 *   front   — meta.json and kpis.json, counted separately; "heroes" is the
 *             number of trackers whose meta.json is current
 *   events  — event partitions of the last RECENT_EVENT_DAYS days
 *   digests — trackers with a digest in the last RECENT_DIGEST_DAYS days whose
 *             translated log is current and reaches back over all of them
 *   backlog — every other translatable file (older partitions, timeline,
 *             claims, …); older digest entries are not counted here
 *
 * The extract step records it before the run, the summary step after.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { currentTranslationHash, pendingFiles, readHashes, translatableSourceFiles } from '../lib/translation-run.js';
import { isRecentDigest, partitionAgeDays, RECENT_EVENT_DAYS, TIER_LABELS, TIERS } from './priority.js';

export interface Share {
  done: number;
  total: number;
}

export interface Coverage {
  locale: string;
  meta: Share;
  kpis: Share;
  recentEvents: Share;
  recentDigests: Share;
  backlog: Share;
  /** Trackers whose meta.json (the hero) is missing in this locale. */
  metaMissing: string[];
}

const share = (): Share => ({ done: 0, total: 0 });

function readJson(p: string): unknown {
  try {
    return JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    return undefined;
  }
}

export function coverageFromDisk(trackersDir: string, slugs: string[], locale: string, now: number): Coverage {
  const c: Coverage = { locale, meta: share(), kpis: share(), recentEvents: share(), recentDigests: share(), backlog: share(), metaMissing: [] };
  for (const slug of slugs) {
    const dir = join(trackersDir, slug);
    const hashes = readHashes(dir);
    const pending = new Set(pendingFiles(dir, locale, hashes));
    for (const rel of translatableSourceFiles(join(dir, 'data'))) {
      const current = !pending.has(rel);
      let bucket: Share;
      if (rel === 'meta.json') {
        bucket = c.meta;
        if (!existsSync(join(dir, `data-${locale}`, rel))) c.metaMissing.push(slug);
      } else if (rel === 'kpis.json') bucket = c.kpis;
      else if (rel === 'digests.json') {
        const en = readJson(join(dir, 'data', rel));
        const recent = Array.isArray(en) ? en.filter((e) => isRecentDigest(e, now)).length : 0;
        if (recent === 0) continue;
        c.recentDigests.total++;
        const recorded = hashes.locales[locale]?.hashes[rel];
        if (!recorded || recorded !== currentTranslationHash(dir, locale, rel)) continue;
        const tr = readJson(join(dir, `data-${locale}`, rel));
        if (Array.isArray(tr) && tr.length >= recent) c.recentDigests.done++;
        continue;
      } else {
        const age = partitionAgeDays(rel, now);
        bucket = age !== null && age <= RECENT_EVENT_DAYS ? c.recentEvents : c.backlog;
      }
      bucket.total++;
      if (current) bucket.done++;
    }
  }
  return c;
}

const pct = (s: Share) => (s.total === 0 ? '—' : `${Math.round((100 * s.done) / s.total)} %`);
const cell = (s: Share) => `${s.done}/${s.total} (${pct(s)})`;

/** Markdown table; with `before`, one column for each. */
export function coverageMarkdown(after: Coverage, before?: Coverage): string[] {
  const rows: Array<[string, keyof Coverage]> = [
    [`${TIERS.front} ${TIER_LABELS[TIERS.front]}: meta.json (heroes)`, 'meta'],
    [`${TIERS.front} ${TIER_LABELS[TIERS.front]}: kpis.json`, 'kpis'],
    [`${TIERS.recentEvents} ${TIER_LABELS[TIERS.recentEvents]} (partitions)`, 'recentEvents'],
    [`${TIERS.recentDigests} ${TIER_LABELS[TIERS.recentDigests]} (trackers)`, 'recentDigests'],
    [`${TIERS.backlog} ${TIER_LABELS[TIERS.backlog]} (files)`, 'backlog'],
  ];
  const lines = [`### Coverage by priority tier (${after.locale})`, ''];
  if (before) {
    lines.push('| Tier | Before the run | After the run |', '|---|---|---|');
    for (const [label, k] of rows) lines.push(`| ${label} | ${cell(before[k] as Share)} | ${cell(after[k] as Share)} |`);
  } else {
    lines.push('| Tier | Current |', '|---|---|');
    for (const [label, k] of rows) lines.push(`| ${label} | ${cell(after[k] as Share)} |`);
  }
  lines.push('');
  if (after.metaMissing.length) {
    lines.push(`No \`data-${after.locale}/meta.json\` at all (front tier, first in the queue): ${after.metaMissing.join(', ')}`, '');
  }
  return lines;
}
