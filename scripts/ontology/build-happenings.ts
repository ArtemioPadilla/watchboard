/**
 * build-happenings.ts — group the events that several trackers wrote about
 * one fact into happenings (ontology plan ON-06, §6.3; owner decisions O1
 * and O5).
 *
 *   npx tsx scripts/ontology/build-happenings.ts             apply: happenings, audit, metric
 *   npx tsx scripts/ontology/build-happenings.ts --dry-run   print what would change, write nothing
 *   npx tsx scripts/ontology/build-happenings.ts --revert    remove the generated files
 *   npx tsx scripts/ontology/build-happenings.ts --check     exit 1 when the stored happenings differ from a full rebuild
 *
 * Rules (scripts/ontology/lib/happenings.ts): two events of different
 * trackers that cite the same article within two days are a candidate; they
 * are grouped only when their titles agree too. A candidate with one
 * signal is not grouped and is listed in ontology/happenings/audit.json.
 * Curation is automatic (O5): ontology/happenings/overrides.json rejects a
 * pair for good, `--revert` undoes everything the script wrote. A link the
 * nightly or hourly agent proposed and scripts/ontology/ingest-accept.ts
 * accepted (ontology/ingest-audit/, ON-07) counts as the second signal of
 * its candidate pair. Two trackers that declare each other related may be
 * grouped on title agreement alone (rule 1, within one day; lib/happenings.ts
 * `titleOnlyPairs`).
 *
 * Writes:
 *  - ontology/happenings/{YYYY-MM}.json, one file per month (lib/happening-store.ts,
 *    the format ingest-graph.ts also writes at ingestion);
 *  - ontology/happenings/audit.json and public/_metrics/happenings.json.
 * Membership is never written into the event files any more (2026-12-20):
 * readers join it from the month files. A `happening` field still found in
 * an event file (the pre-migration corpus, or an agent proposal that
 * ingest-accept.ts did not get to) is removed by splicing, with its current
 * translations (lib/strip-happening.ts).
 * Running it twice on the same data changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { gitRefFromArgv, loadCorpus, type Corpus } from './lib/corpus';
import { readHappenings, serialiseMonth, writeMonthFiles } from './lib/happening-store';
import { filesWithField, stripFiles } from './lib/strip-happening';
import { buildMatcher, extractEntities, lowercaseDominant } from './lib/entity-extract';
import { CONFIRM_RULES, MAX_EVENTS_PER_ARTICLE, TITLE_ONLY_MAX_DAYS, WINDOW_DAYS, allPairs, cluster, crossTrackerDuplicates, decidedPairs, estimatedCoverage, keyOf, mutualRelatedPairs, parseReadPairs, type ClusterResult, type HpEvent, type ReadPairs } from './lib/happenings';
import { loadCatalog } from './extract-entities';
import { acceptedPairKeys } from './ingest-audit';

const ROOT = process.cwd();
export const HP_DIR = path.join(ROOT, 'ontology', 'happenings');
const AUDIT_PATH = path.join(HP_DIR, 'audit.json');
const OVERRIDES_PATH = path.join(HP_DIR, 'overrides.json');
/** The hand-checked sample (scripts/ontology/sample-happenings.ts): not generated, never removed. */
export const SAMPLE_FILE = 'sample-checked.json';
/** What a person decided about a pair after reading both events: not generated, never removed. */
export const READ_FILE = 'pairs-read.json';
export const METRIC_PATH = path.join(ROOT, 'public', '_metrics', 'happenings.json');

interface Overrides {
  version: 1;
  reject: { a: string; b: string; reason: string }[];
}

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

export interface Plan {
  result: ClusterResult;
  desired: Map<string, string>;
  duplicates: Set<string>;
  events: HpEvent[];
  read: ReadPairs;
}

const NONE_READ: ReadPairs = { verdicts: new Map(), unreadSameShare: 0 };

export function loadReadPairs(root: string): ReadPairs {
  const file = path.join(root, 'ontology', 'happenings', READ_FILE);
  // A broken file must fail the build, not quietly ungroup what was read.
  return fs.existsSync(file) ? parseReadPairs(JSON.parse(fs.readFileSync(file, 'utf8'))) : NONE_READ;
}

/**
 * `accepted`: pair keys of the happening links ingest-accept.ts accepted
 * (ontology/ingest-audit/, ON-07). Defaults to none so a caller that does
 * not pass them gets ON-06's rules alone.
 */
/** Trackers each tracker declares related (`related[].slug` and `ai.relatedTrackers`), read from tracker.json. */
export function declaredRelated(root: string, slugs: Iterable<string>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const slug of slugs) {
    const cfg = readJson<{ related?: { slug?: string }[]; ai?: { relatedTrackers?: string[] } }>(path.join(root, 'trackers', slug, 'tracker.json'), {});
    const list = [...(cfg.related ?? []).map((r) => r?.slug), ...(cfg.ai?.relatedTrackers ?? [])].filter((s): s is string => typeof s === 'string');
    out.set(slug, [...new Set(list)]);
  }
  return out;
}

export function plan(corpus: Corpus, overrides: Overrides, accepted: Set<string> = new Set(), related: Set<string> = new Set(), root?: string, read: ReadPairs = NONE_READ): Plan {
  const catalog = root ? loadCatalog(path.join(root, 'ontology', 'entities')) : loadCatalog();
  const m = buildMatcher({ entities: catalog.entities, terms: catalog.terms, commonWords: lowercaseDominant(corpus.events.map((e) => e.detail)), dropSurfaces: catalog.dropSurfaces });
  const kind = new Map(catalog.entities.map((e) => [e.id, e.kind]));
  const actor = (id: string) => ['person', 'organization', 'armed_group'].includes(kind.get(id) ?? '');
  const seen = new Set<string>();
  const events: HpEvent[] = [];
  for (const e of corpus.events) {
    const k = keyOf(e);
    if (seen.has(k)) continue;
    seen.add(k);
    events.push({
      tracker: e.tracker,
      id: e.id,
      date: e.date,
      title: e.title,
      sources: e.sources as HpEvent['sources'],
      titleEntities: extractEntities(m, { title: e.title, detail: '' }).entities.filter(actor),
      ...(e.happening ? { happening: e.happening } : {}),
    });
  }
  const rejected = new Set(overrides.reject.map((r) => [r.a, r.b].sort().join('|')));
  const pairs = allPairs(events, related);
  const same = [...read.verdicts].filter(([, v]) => v).map(([k]) => k);
  const result = cluster(events, [...pairs, ...decidedPairs(events, [...accepted, ...same], pairs)], rejected, accepted, read.verdicts);
  const desired = new Map<string, string>();
  for (const h of result.happenings) for (const mm of h.members) desired.set(`${mm.tracker}/${mm.event}`, h.id);
  return { result, desired, duplicates: crossTrackerDuplicates(events), events, read };
}

/** Days of `recent`: a fact told twice last month is a defect of today's pipeline; one of April is history. */
export const RECENT_DAYS = 30;

export function metric(p: Plan, corpus: Pick<Corpus, 'events'>) {
  const grouped = p.desired.size;
  const groupedDuplicates = [...p.desired.keys()].filter((k) => p.duplicates.has(k)).length;
  const count = (d: string) => p.result.decisions.filter((x) => x.decision === d).length;
  const est = estimatedCoverage(p.result, p.read);
  const dates = corpus.events.map((e) => e.date).filter((d): d is string => !!d).sort();
  const newest = dates[dates.length - 1];
  const since = newest ? new Date(Date.parse(`${newest}T00:00:00Z`) - (RECENT_DAYS - 1) * 864e5).toISOString().slice(0, 10) : '9999';
  const recent = new Set(p.events.filter((e) => e.date && e.date >= since).map(keyOf));
  const recentUnlinked = estimatedCoverage(p.result, p.read, (k) => recent.has(k)).unlinkedEvents;
  return {
    version: 1,
    dataAsOf: dates[dates.length - 1] ?? null,
    events: p.events.length,
    crossTrackerDuplicateEvents: p.duplicates.size,
    duplicateShare: Math.round((p.duplicates.size / Math.max(p.events.length, 1)) * 10000) / 10000,
    happenings: p.result.happenings.length,
    groupedEvents: grouped,
    groupedDuplicateShare: Math.round((groupedDuplicates / Math.max(p.duplicates.size, 1)) * 10000) / 10000,
    candidatePairs: p.result.decisions.length,
    confirmedPairs: count('confirmed'),
    singleSignalPairs: count('single-signal'),
    conflictPairs: count('conflict'),
    rejectedPairs: count('rejected-override'),
    readDifferentPairs: count('read-different'),
    estimatedSameFactPairs: est.sameFactPairs,
    estimatedCoverage: est.coverage,
    unlinkedSameFactEvents: est.unlinkedEvents,
    recent: { days: RECENT_DAYS, events: recent.size, unlinkedSameFactEvents: recentUnlinked, unlinkedSameFactShare: Math.round((recentUnlinked / Math.max(recent.size, 1)) * 10000) / 10000 },
  };
}

function writeIfChanged(file: string, text: string, dryRun: boolean): boolean {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text) return false;
  if (!dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  return true;
}

/** The full plan for a corpus at `root`: overrides, accepted ingest links, mutually related trackers. */
export function fullPlan(root: string, corpus: Corpus): Plan {
  const overrides = readJson<Overrides>(path.join(root, 'ontology', 'happenings', 'overrides.json'), { version: 1, reject: [] });
  const related = mutualRelatedPairs(declaredRelated(root, new Set(corpus.events.map((e) => e.tracker))));
  return plan(corpus, overrides, acceptedPairKeys(root), related, root, loadReadPairs(root));
}

/** Stored happenings vs a full rebuild: the month texts that would differ. */
export function driftOf(dir: string, p: Plan): string[] {
  const want = new Map<string, Plan['result']['happenings']>();
  for (const h of p.result.happenings) want.set(h.date.slice(0, 7), [...(want.get(h.date.slice(0, 7)) ?? []), h]);
  const have = new Map<string, Plan['result']['happenings']>();
  for (const h of readHappenings(dir)) have.set(h.date.slice(0, 7), [...(have.get(h.date.slice(0, 7)) ?? []), h]);
  const out: string[] = [];
  for (const m of [...new Set([...want.keys(), ...have.keys()])].sort()) {
    if (serialiseMonth(m, want.get(m) ?? []) !== serialiseMonth(m, have.get(m) ?? [])) out.push(m);
  }
  return out;
}

function main(): void {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const gitRef = gitRefFromArgv(argv);
  if (gitRef && !dryRun) throw new Error('--git reads a ref; it only works with --dry-run');
  const corpus = loadCorpus({ root: ROOT, gitRef });

  if (argv.includes('--revert')) {
    let removed = 0;
    if (fs.existsSync(HP_DIR)) {
      for (const f of fs.readdirSync(HP_DIR)) {
        if (f === 'overrides.json' || f === SAMPLE_FILE || f === READ_FILE || !f.endsWith('.json')) continue;
        removed++;
        if (!dryRun) fs.rmSync(path.join(HP_DIR, f));
      }
    }
    if (fs.existsSync(METRIC_PATH) && !dryRun) fs.rmSync(METRIC_PATH);
    console.log(`${dryRun ? 'Would remove' : 'Removed'} ${removed} generated files.`);
    return;
  }

  const p = fullPlan(ROOT, corpus);
  const met = metric(p, corpus);
  console.log(
    `Events ${met.events}; sharing an article with another tracker ${met.crossTrackerDuplicateEvents} (${(met.duplicateShare * 100).toFixed(1)} %); ` +
      `candidate pairs ${met.candidatePairs}: confirmed ${met.confirmedPairs}, single-signal ${met.singleSignalPairs}, conflicts ${met.conflictPairs}, rejected ${met.rejectedPairs}; ` +
      `happenings ${met.happenings} with ${met.groupedEvents} events (${(met.groupedDuplicateShare * 100).toFixed(1)} % of the events sharing an article); ` +
      `estimated ${met.estimatedSameFactPairs} same-fact pairs, ${(met.estimatedCoverage * 100).toFixed(1)} % grouped; ${met.unlinkedSameFactEvents} events tell a fact of another tracker unlinked (${(met.recent.unlinkedSameFactShare * 100).toFixed(1)} % of the last ${RECENT_DAYS} days)`,
  );

  if (argv.includes('--check')) {
    // What the incremental path (ingest-graph.ts) left behind vs this rebuild.
    const drift = driftOf(HP_DIR, p);
    console.log(drift.length ? `Months that differ from a full rebuild: ${drift.join(', ')}` : 'Stored happenings equal a full rebuild.');
    if (drift.length) process.exitCode = 1;
    return;
  }

  const written = writeMonthFiles(HP_DIR, p.result.happenings, { prune: true, dryRun }).length;
  // Legacy fields (pre-2026-12-20 corpus, or a proposal ingest-accept missed).
  const strip = gitRef ? { english: [], locale: [], hashes: [], failures: [] } : stripFiles(ROOT, filesWithField(ROOT), { dryRun });

  const notGrouped = p.result.decisions.filter((d) => d.decision !== 'confirmed');
  const audit = {
    version: 1,
    method:
      `Candidates: events of two trackers citing one article (scripts/lib/related-trackers.ts articleKey; articles cited by more than ${MAX_EVENTS_PER_ARTICLE} events are roundups and ignored) within ${WINDOW_DAYS} days. ` +
      `Grouped only when the titles agree as well (titleOverlap of scripts/lib/self-review.ts): ${CONFIRM_RULES.map((r, i) => `rule ${i + 1} overlap >= ${r.overlap} and >= ${r.common} common words${r.entity ? ' and a shared title actor' : ''}${r.sameDay ? ' on the same day' : ''}`).join('; ')}. ` +
      `Two trackers that declare each other related may be grouped on rule 1 alone, without a shared article, within ${TITLE_ONLY_MAX_DAYS} day. ` +
      'ontology/happenings/pairs-read.json holds the pairs a person read: it wins over the rules. Single-signal pairs are not grouped and are listed here; ontology/happenings/overrides.json rejects a pair for good.',
    metric: met,
    notGrouped: notGrouped.map((d) => ({ a: d.a, b: d.b, decision: d.decision, overlap: d.overlap, common: d.common, days: d.days, article: d.articles[0], reason: d.reason })),
  };
  const auditText = `{\n  "version": 1,\n  "method": ${JSON.stringify(audit.method)},\n  "metric": ${JSON.stringify(met)},\n  "notGrouped": [\n${audit.notGrouped.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]\n}\n`;
  writeIfChanged(AUDIT_PATH, auditText, dryRun);
  writeIfChanged(METRIC_PATH, JSON.stringify(met, null, 2) + '\n', dryRun);
  console.log(
    `${dryRun ? 'Would write' : 'Wrote'} ${written} month files; ${dryRun ? 'would remove' : 'removed'} legacy happening fields from ${strip.english.length} event files ` +
      `(${strip.locale.length} translated copies, ${strip.hashes.length} hash files).`,
  );
  if (strip.failures.length) { console.error(`::error::${strip.failures.length} event files not stripped:\n  ${strip.failures.join('\n  ')}`); process.exitCode = 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
