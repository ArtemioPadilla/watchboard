/**
 * build-relations.ts — typed relations between events, `causes` and
 * `respondsTo` (ontology plan ON-12; owner decision O5: automatic, with an
 * audit and a one-command revert).
 *
 *   npx tsx scripts/ontology/build-relations.ts             apply: month files + audit
 *   npx tsx scripts/ontology/build-relations.ts --dry-run   print what would change, write nothing
 *   npx tsx scripts/ontology/build-relations.ts --revert    remove every generated file
 *   npx tsx scripts/ontology/build-relations.ts --dry-run --git origin/main   measure a ref
 *
 * Rules: src/lib/ontology/relations.ts (an event's own title or detail names
 * what it follows; the clause is matched to one earlier event). No model, no
 * network. Writes:
 *  - ontology/relations/{YYYY-MM}.json, by the month of the later event;
 *  - ontology/relations/audit.json: the method, counts, the cues skipped by
 *    reason and the near misses (a candidate that failed one threshold).
 * ontology/relations/overrides.json rejects a pair for good
 * (`{ later, earlier, reason }`, event keys `tracker/id`), and
 * sample-labelled.json holds the hand-labelled precision sample; neither is
 * generated or removed. Event files are never touched. Running it twice on
 * the same data changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { RelationFileSchema } from '../../src/lib/ontology/schemas';
import {
  DUPLICATE_OVERLAP,
  MAX_GAP_DAYS,
  MIN_MARGIN,
  RARE_GLOBAL_DF,
  RARE_MIN_DF,
  RARE_SHARE,
  RULES,
  laterOf,
  proposeRelations,
  type EventRelation,
  type ProposeResult,
} from '../../src/lib/ontology/relations';
import { gitRefFromArgv, loadCorpus, type Corpus } from './lib/corpus';

const ROOT = process.cwd();
export const RELATIONS_DIR = path.join(ROOT, 'ontology', 'relations');
const AUDIT_PATH = path.join(RELATIONS_DIR, 'audit.json');
const OVERRIDES_PATH = path.join(RELATIONS_DIR, 'overrides.json');
/** Not generated, never removed. */
export const KEEP_FILES = new Set(['overrides.json', 'sample-labelled.json']);
/** A skipped cue whose best candidate scored at least this is listed as a near miss. */
const NEAR_MISS_SCORE = 0.5;

export interface RelationOverrides {
  version: 1;
  reject: { later: string; earlier: string; reason: string }[];
}

function readJson<T>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return fallback;
  }
}

export function plan(corpus: Corpus, overrides: RelationOverrides): ProposeResult {
  const rejected = new Set(overrides.reject.map((r) => `${r.later}|${r.earlier}`));
  return proposeRelations(corpus.events, { rejected });
}

/** Month file text: one relation per line, so a weekly diff shows only what changed. */
export function monthFileText(month: string, relations: EventRelation[]): string {
  const file = { version: 1 as const, month, relations };
  RelationFileSchema.parse(file);
  const lines = relations.map((r) => `    ${JSON.stringify(r)}`);
  return `{\n  "version": 1,\n  "month": ${JSON.stringify(month)},\n  "relations": [\n${lines.join(',\n')}\n  ]\n}\n`;
}

export function byMonth(relations: EventRelation[]): Map<string, EventRelation[]> {
  const out = new Map<string, EventRelation[]>();
  for (const r of relations) {
    const m = laterOf(r).date.slice(0, 7);
    out.set(m, [...(out.get(m) ?? []), r]);
  }
  return out;
}

function auditText(p: ProposeResult, corpus: Corpus): string {
  const count = (pred: (r: EventRelation) => boolean) => p.relations.filter(pred).length;
  const reasons = new Map<string, number>();
  for (const s of p.skipped) {
    const k = s.reason.replace(/\d+(\.\d+)?/g, 'N');
    reasons.set(k, (reasons.get(k) ?? 0) + 1);
  }
  const dates = corpus.events.map((e) => e.date).filter((d): d is string => !!d).sort();
  const metric = {
    dataAsOf: dates[dates.length - 1] ?? null,
    events: corpus.events.length,
    relations: p.relations.length,
    causes: count((r) => r.type === 'causes'),
    respondsTo: count((r) => r.type === 'respondsTo'),
    bySource: Object.fromEntries((['title', 'title-cross', 'detail'] as const).map((s) => [s, count((r) => r.source === s)])),
    cuesSkipped: p.skipped.length,
  };
  const method =
    `A cue in the later event's text names what it follows: in the title "after", "following", "in the wake of", "triggered/prompted/sparked by", "in response to", "in retaliation for", "responding to", "<deliberate act> over X" and "condemns X"; in the detail only the explicit response cues. ` +
    `The clause after the cue is matched against the titles of events at most ${MAX_GAP_DAYS} days earlier (the part of each title before its own cue, most of the match in its first part): ` +
    `same tracker for a title cue (weighted overlap >= ${RULES.title.minScore}, >= ${RULES.title.minCommon} words) or a detail cue (>= ${RULES.detail.minScore}, >= ${RULES.detail.minCommon}); other trackers for a title cue only (>= ${RULES['title-cross'].minScore}, >= ${RULES['title-cross'].minCommon}). ` +
    `Weights are inverse document frequency of the title words; at least one shared word must be rare (in the tracker: <= max(${RARE_MIN_DF}, ${RARE_SHARE * 100} % of its titles); across trackers: <= ${RARE_GLOBAL_DF} titles); the best match must beat the next different one by ${MIN_MARGIN}; titles overlapping >= ${DUPLICATE_OVERLAP} are one fact told twice. ` +
    'respondsTo for a response cue or when the later title opens with a deliberate act; causes otherwise. ontology/relations/overrides.json rejects a pair for good; precision on the hand-labelled sample is in sample-labelled.json.';
  const nearMisses = p.skipped
    .filter((s) => s.best && s.best.score >= NEAR_MISS_SCORE)
    .map((s) => ({ event: s.event, date: s.date, cue: s.cue, clause: s.clause, source: s.source, best: s.best, secondScore: s.secondScore, reason: s.reason }));
  return (
    `{\n  "version": 1,\n  "method": ${JSON.stringify(method)},\n  "metric": ${JSON.stringify(metric)},\n` +
    `  "skippedByReason": ${JSON.stringify(Object.fromEntries([...reasons].sort((a, b) => b[1] - a[1])))},\n` +
    `  "nearMisses": [\n${nearMisses.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]\n}\n`
  );
}

function writeIfChanged(file: string, text: string, dryRun: boolean): boolean {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return true;
}

function generatedFiles(): string[] {
  if (!fs.existsSync(RELATIONS_DIR)) return [];
  return fs.readdirSync(RELATIONS_DIR).filter((f) => f.endsWith('.json') && !KEEP_FILES.has(f));
}

function main(): void {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const gitRef = gitRefFromArgv(argv);
  if (gitRef && !dryRun) throw new Error('--git reads a ref; it only works with --dry-run');

  if (argv.includes('--revert')) {
    const files = generatedFiles();
    if (!dryRun) for (const f of files) fs.rmSync(path.join(RELATIONS_DIR, f));
    console.log(`${dryRun ? 'Would remove' : 'Removed'} ${files.length} generated files from ontology/relations/.`);
    return;
  }

  const corpus = loadCorpus({ root: ROOT, gitRef });
  const overrides = readJson<RelationOverrides>(OVERRIDES_PATH, { version: 1, reject: [] });
  const p = plan(corpus, overrides);
  const months = byMonth(p.relations);
  const keep = new Set([...KEEP_FILES, 'audit.json']);
  let written = 0;
  for (const [month, list] of [...months].sort(([a], [b]) => a.localeCompare(b))) {
    keep.add(`${month}.json`);
    if (writeIfChanged(path.join(RELATIONS_DIR, `${month}.json`), monthFileText(month, list), dryRun)) written++;
  }
  const stale = generatedFiles().filter((f) => !keep.has(f));
  if (!dryRun) for (const f of stale) fs.rmSync(path.join(RELATIONS_DIR, f));
  writeIfChanged(AUDIT_PATH, auditText(p, corpus), dryRun);
  const bySource = (s: string) => p.relations.filter((r) => r.source === s).length;
  console.log(
    `Relations ${p.relations.length} (causes ${p.relations.filter((r) => r.type === 'causes').length}, respondsTo ${p.relations.filter((r) => r.type === 'respondsTo').length}; ` +
      `title ${bySource('title')}, title-cross ${bySource('title-cross')}, detail ${bySource('detail')}); cues skipped ${p.skipped.length}. ` +
      `${dryRun ? 'Would write' : 'Wrote'} ${written} month files${stale.length ? `, ${dryRun ? 'would remove' : 'removed'} ${stale.length} stale` : ''}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
