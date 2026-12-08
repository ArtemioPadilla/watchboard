#!/usr/bin/env tsx
/**
 * check-source-tiers.ts — flags data entries whose source does not support
 * the tier they claim.
 *
 * The tier scale is this project's core promise: Tier 1 is official/primary,
 * Tier 2 a major outlet, Tier 3 institutional, Tier 4 unverified. A Google
 * News redirect carrying tier 2, or Le Monde carrying tier 1, misrepresents
 * exactly the thing readers are asked to trust.
 *
 * Zod cannot catch this — `tier` is a valid number either way. It needs a
 * semantic check, which is what this is. The rules live in the fixed table in
 * `src/lib/source-tiers.ts`; this script only walks the data.
 *
 * What it walks:
 *   - flat section files (`casualties.json`, ...): entries with `tier` and a
 *     free-text `source` (the original check, unchanged);
 *   - every daily partition `data/events/*.json`, source by source;
 *   - every `events[].sources[]` inside the eras of `data/timeline.json`.
 * Until 2026-12 it read only the first kind and reported 8 findings while
 * 1,000+ aggregator sources sat at tier 1-2 in the other two (audits/datos.md).
 *
 * Exit code is 0 unless --strict is passed: this reports on data written by a
 * model overnight, and failing the nightly over a citation would be worse than
 * the citation. `--strict` exits 1 on any certain (error-severity) finding;
 * run it over the events a run added with `scripts/lint-new-events.ts`, which
 * applies the same table.
 *
 * Usage:
 *   npx tsx scripts/check-source-tiers.ts [--strict] [--json] [--warnings]
 *   npx tsx scripts/check-source-tiers.ts --print-table   # prompt text of the table
 *   npx tsx scripts/check-source-tiers.ts --dir <trackers dir>
 */
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { checkSourceTier, renderTierTableForPrompt, type SourceKind } from '../src/lib/source-tiers';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const TRACKERS = join(ROOT, 'trackers');

/**
 * Free-text sources that cannot carry a Tier 1-2 claim on their own (flat
 * section files, where `source` is a string rather than an object with a URL).
 *
 * Wikipedia is tertiary by construction. The others are aggregators or
 * user-generated: useful for finding a story, not for sourcing a figure at the
 * top of the scale.
 */
const NOT_PRIMARY = [
  'wikipedia', 'wikimedia', 'reddit', 'twitter.com', 'x.com',
  'youtube', 'blogspot', 'medium.com', 'substack',
];

export type FindingScope = 'flat' | 'events' | 'timeline';

export interface TierFinding {
  tracker: string;
  /** File relative to the tracker's `data/` directory, e.g. `events/2026-12-01.json`. */
  file: string;
  id: string;
  tier: number;
  source: string;
  /** True when a primary-looking source is also cited, which is defensible. */
  hasCompanion: boolean;
  scope: FindingScope;
  /** Table classification of the offending source (`legacy` for flat free-text sources). */
  kind: SourceKind | 'legacy';
  /** `error` when the table is certain; `warning` for allowlist gaps. */
  severity: 'error' | 'warning';
  rule: string;
}

/** A source string is defensible at tier 1-2 if something else is cited too. */
export function hasPrimaryCompanion(source: string): boolean {
  // Compound citations like "UNAMA Quarterly Report / Pakistan ISPR / Wikipedia"
  // carry a real primary source; the tier reflects that one.
  const parts = source.split(/[/;,|]| and /i).map((p) => p.trim()).filter(Boolean);
  const nonTertiary = parts.filter(
    (p) => p.length > 2 && !NOT_PRIMARY.some((n) => p.toLowerCase().includes(n)),
  );
  return nonTertiary.length > 0;
}

/** Flat section entry with a free-text `source` (the original check). */
export function checkEntry(
  entry: Record<string, unknown>,
  tracker: string,
  file: string,
): TierFinding | null {
  const tier = entry.tier;
  if (typeof tier !== 'number' || tier > 2) return null;
  const source = `${entry.source ?? ''} ${JSON.stringify(entry.sources ?? '')}`;
  if (!NOT_PRIMARY.some((n) => source.toLowerCase().includes(n))) return null;
  const hasCompanion = hasPrimaryCompanion(source);
  return {
    tracker,
    file,
    id: String(entry.id ?? entry.category ?? entry.label ?? '?'),
    tier,
    source: source.trim().slice(0, 120),
    hasCompanion,
    scope: 'flat',
    kind: 'legacy',
    severity: hasCompanion ? 'warning' : 'error',
    rule: 'tier 1-2 on a tertiary or user-generated source',
  };
}

/** One finding per source object of an event that claims more than the table allows. */
export function checkEventSources(
  event: Record<string, unknown>,
  tracker: string,
  file: string,
  scope: Exclude<FindingScope, 'flat'>,
): TierFinding[] {
  const sources = event.sources;
  if (!Array.isArray(sources)) return [];
  const out: TierFinding[] = [];
  for (const s of sources) {
    if (!s || typeof s !== 'object') continue;
    const src = s as { name?: unknown; url?: unknown; tier?: unknown };
    const v = checkSourceTier(src);
    if (!v) continue;
    out.push({
      tracker,
      file,
      id: String(event.id ?? '?'),
      tier: v.declared,
      source: `${typeof src.name === 'string' ? src.name : '?'} <${typeof src.url === 'string' ? src.url : 'no url'}>`.slice(0, 160),
      // Each source object carries its own tier: another source on the same
      // event does not make this label right.
      hasCompanion: false,
      scope,
      kind: v.classification.kind,
      severity: v.severity,
      rule: v.message,
    });
  }
  return out;
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf-8'));
  } catch {
    return undefined;
  }
}

export function scanTracker(trackersDir: string, slug: string): TierFinding[] {
  const out: TierFinding[] = [];
  const dataDir = join(trackersDir, slug, 'data');
  if (!existsSync(dataDir)) return out;

  for (const file of readdirSync(dataDir).sort()) {
    if (!file.endsWith('.json')) continue;
    const parsed = readJson(join(dataDir, file));
    if (!Array.isArray(parsed)) continue;
    for (const entry of parsed) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as Record<string, unknown>;
      if (Array.isArray(rec.events)) {
        // An era of timeline.json: its events carry source objects.
        for (const ev of rec.events) {
          if (ev && typeof ev === 'object') out.push(...checkEventSources(ev as Record<string, unknown>, slug, file, 'timeline'));
        }
        continue;
      }
      const f = checkEntry(rec, slug, file);
      if (f) out.push(f);
    }
  }

  const eventsDir = join(dataDir, 'events');
  if (existsSync(eventsDir)) {
    for (const file of readdirSync(eventsDir).sort()) {
      if (!file.endsWith('.json')) continue;
      const parsed = readJson(join(eventsDir, file));
      if (!Array.isArray(parsed)) continue;
      for (const ev of parsed) {
        if (ev && typeof ev === 'object') out.push(...checkEventSources(ev as Record<string, unknown>, slug, `events/${file}`, 'events'));
      }
    }
  }
  return out;
}

export function scanAll(trackersDir = TRACKERS): TierFinding[] {
  if (!existsSync(trackersDir)) return [];
  const out: TierFinding[] = [];
  for (const slug of readdirSync(trackersDir).sort()) out.push(...scanTracker(trackersDir, slug));
  return out;
}

/** Findings that fail `--strict`: certain, and not excused by a companion source. */
export function strictFailures(findings: TierFinding[]): TierFinding[] {
  return findings.filter((f) => f.severity === 'error' && !f.hasCompanion);
}

function countBy<T>(items: T[], key: (t: T) => string): string {
  const m = new Map<string, number>();
  for (const i of items) m.set(key(i), (m.get(key(i)) ?? 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k}=${n}`).join(' ');
}

export function run(argv: string[], trackersDir = TRACKERS, log: (s: string) => void = console.log): number {
  if (argv.includes('--print-table')) {
    log(renderTierTableForPrompt());
    return 0;
  }
  const dirIdx = argv.indexOf('--dir');
  const dir = dirIdx >= 0 && argv[dirIdx + 1] ? resolve(argv[dirIdx + 1]) : trackersDir;
  if (!existsSync(dir)) {
    // A missing directory is a broken invocation, not a clean corpus.
    log(`[tiers] ERROR: trackers directory not found: ${dir}`);
    return 2;
  }
  const strict = argv.includes('--strict');
  const findings = scanAll(dir);
  const errors = strictFailures(findings);
  const warnings = findings.filter((f) => !errors.includes(f));

  if (argv.includes('--json')) {
    log(JSON.stringify({ total: findings.length, errors: errors.length, warnings: warnings.length, findings }, null, 2));
  } else {
    log(`[tiers] ${findings.length} sources claim a better tier than the table in src/lib/source-tiers.ts allows`);
    log(`[tiers] ${errors.length} certain (errors), ${warnings.length} allowlist gaps or excused (warnings)`);
    if (findings.length > 0) {
      log(`[tiers] by scope: ${countBy(findings, (f) => f.scope)}`);
      log(`[tiers] by kind:  ${countBy(findings, (f) => f.kind)}`);
      log(`[tiers] errors by tracker (top 10): ${countBy(errors, (f) => f.tracker).split(' ').slice(0, 10).join(' ')}`);
    }
    const shown = argv.includes('--warnings') ? findings : errors;
    for (const f of shown.slice(0, 20)) {
      log(`  ${f.tracker}/${f.file}  ${f.id}  tier=${f.tier}  [${f.severity}]`);
      log(`     ${f.source}`);
      log(`     ${f.rule}`);
    }
    if (shown.length > 20) log(`  ... and ${shown.length - 20} more (--json for all)`);
  }
  return strict && errors.length > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // exitCode, not exit(): exit() can cut off a large --json write to a pipe.
  process.exitCode = run(process.argv.slice(2));
}
