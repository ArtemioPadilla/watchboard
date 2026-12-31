/**
 * suggest-related.ts — keep `related` in tracker.json in step with the
 * articles trackers actually share (ontology plan ON-02).
 *
 *   npx tsx scripts/ontology/suggest-related.ts            apply, write the audit
 *   npx tsx scripts/ontology/suggest-related.ts --dry-run  print what would change, write nothing
 *   npx tsx scripts/ontology/suggest-related.ts --revert   remove every entry the script owns
 *
 * Reads every non-draft tracker's event partitions and timeline eras, counts
 * the articles each pair cites in common, and for pairs at or above
 * MIN_SHARED_ARTICLES writes a typed `related` entry on both sides (rules in
 * scripts/lib/related-trackers.ts). Curation is automatic (owner decision
 * O5): the audit, ontology/related-audit.json, records every pair with its
 * count, examples, relation and reason; ontology/related-overrides.json
 * rejects a pair for good. Only the top-level `related` array of a
 * tracker.json is touched, by splicing, and each changed config must pass
 * TrackerConfigSchema before it is written. Running it twice on the same
 * data changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TrackerConfigSchema, type RelatedTracker } from '../../src/lib/tracker-config';
import {
  articlesOf,
  countSharedArticles,
  planRelated,
  revertPlan,
  spliceRelated,
  type Overrides,
  type RelatedAudit,
  type TrackerFacts,
} from '../lib/related-trackers';

const ROOT = process.cwd();
const TRACKERS = path.join(ROOT, 'trackers');
const AUDIT_PATH = path.join(ROOT, 'ontology', 'related-audit.json');
const OVERRIDES_PATH = path.join(ROOT, 'ontology', 'related-overrides.json');

interface Loaded {
  facts: Map<string, TrackerFacts>;
  articles: Map<string, Set<string>>;
  current: Map<string, RelatedTracker[]>;
  texts: Map<string, string>;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function loadCorpus(trackersDir: string): Loaded {
  const facts = new Map<string, TrackerFacts>();
  const articles = new Map<string, Set<string>>();
  const current = new Map<string, RelatedTracker[]>();
  const texts = new Map<string, string>();
  for (const slug of fs.readdirSync(trackersDir).sort()) {
    const cfgPath = path.join(trackersDir, slug, 'tracker.json');
    if (!fs.existsSync(cfgPath)) continue;
    const text = fs.readFileSync(cfgPath, 'utf8');
    const cfg = JSON.parse(text) as Record<string, any>;
    if (cfg.status === 'draft' || cfg.catchAll) continue; // not built: nothing may link to it
    texts.set(slug, text);
    current.set(slug, Array.isArray(cfg.related) ? cfg.related : []);
    facts.set(slug, {
      slug,
      startDate: String(cfg.startDate ?? ''),
      endDate: typeof cfg.endDate === 'string' ? cfg.endDate : undefined,
      domain: typeof cfg.domain === 'string' ? cfg.domain : undefined,
      series: cfg.series && typeof cfg.series.id === 'string' ? cfg.series : undefined,
    });
    const events: unknown[] = [];
    const evDir = path.join(trackersDir, slug, 'data', 'events');
    if (fs.existsSync(evDir)) {
      for (const f of fs.readdirSync(evDir)) {
        if (!f.endsWith('.json')) continue;
        const list = readJson<unknown[]>(path.join(evDir, f));
        if (Array.isArray(list)) events.push(...list);
      }
    }
    const eras = readJson<Array<{ events?: unknown[] }>>(path.join(trackersDir, slug, 'data', 'timeline.json'));
    if (Array.isArray(eras)) for (const era of eras) if (Array.isArray(era?.events)) events.push(...era.events);
    articles.set(slug, articlesOf(events));
  }
  return { facts, articles, current, texts };
}

function writeJsonIfChanged(file: string, value: unknown): boolean {
  const next = JSON.stringify(value, null, 2) + '\n';
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  return true;
}

/** Splice each tracker's desired `related`, validate, and write. Returns the slugs written. */
function applyDesired(loaded: Loaded, desired: Map<string, RelatedTracker[]>, dryRun: boolean): string[] {
  const changed: string[] = [];
  const failures: string[] = [];
  for (const [slug, related] of desired) {
    const text = loaded.texts.get(slug)!;
    const next = spliceRelated(text, related);
    if (next === text) continue;
    const parsed = TrackerConfigSchema.safeParse(JSON.parse(next));
    if (!parsed.success) {
      failures.push(`${slug}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
      continue;
    }
    const dangling = related.filter((r) => r.slug === slug || !loaded.facts.has(r.slug));
    if (dangling.length) {
      failures.push(`${slug}: related ${dangling.map((r) => r.slug).join(', ')} is itself or not a built tracker`);
      continue;
    }
    changed.push(slug);
    if (!dryRun) fs.writeFileSync(path.join(TRACKERS, slug, 'tracker.json'), next);
  }
  if (failures.length) {
    console.error(`::error::${failures.length} tracker.json not written or invalid:\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
  }
  return changed;
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has('--dry-run');
  const loaded = loadCorpus(TRACKERS);
  const previous = readJson<RelatedAudit>(AUDIT_PATH);

  if (args.has('--revert')) {
    const desired = revertPlan(loaded.current, previous);
    const changed = applyDesired(loaded, desired, dryRun);
    if (!dryRun && fs.existsSync(AUDIT_PATH)) fs.rmSync(AUDIT_PATH);
    console.log(`${dryRun ? 'Would revert' : 'Reverted'} owned related entries in ${changed.length} trackers${dryRun ? '' : '; audit removed'}.`);
    return;
  }

  const overrides = readJson<Overrides>(OVERRIDES_PATH) ?? { version: 1, reject: [] };
  const pairs = countSharedArticles(loaded.articles);
  const { audit, desired } = planRelated({
    pairs,
    facts: loaded.facts,
    current: loaded.current,
    previous,
    overrides,
    today: new Date().toISOString().slice(0, 10),
  });
  const changed = applyDesired(loaded, desired, dryRun);

  const count = (d: string) => audit.pairs.filter((p) => p.decision === d).length;
  console.log(`Pairs with >= ${audit.threshold.minSharedArticles} shared articles: ${audit.pairs.length} (applied ${count('applied')}, declared ${count('declared')}, rejected ${count('rejected')}); near misses: ${audit.nearMisses.length}`);
  for (const p of audit.pairs) {
    const w = p.writes.map((x) => `${x.tracker}→${x.slug}:${x.relation}`).join(', ');
    console.log(`  ${String(p.shared).padStart(4)}  ${p.a} ↔ ${p.b}  [${p.decision}] ${w || p.reason}`);
  }
  if (dryRun) {
    console.log(`Dry run: would change ${changed.length} tracker.json: ${changed.join(', ') || '—'}`);
    return;
  }
  const auditChanged = writeJsonIfChanged(AUDIT_PATH, audit);
  console.log(`Changed ${changed.length} tracker.json${changed.length ? `: ${changed.join(', ')}` : ''}; audit ${auditChanged ? 'updated' : 'unchanged'}.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
