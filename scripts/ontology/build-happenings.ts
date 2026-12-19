/**
 * build-happenings.ts — group the events that several trackers wrote about
 * one fact into happenings (ontology plan ON-06, §6.3; owner decisions O1
 * and O5).
 *
 *   npx tsx scripts/ontology/build-happenings.ts             apply: happenings, `happening` fields, audit, metric
 *   npx tsx scripts/ontology/build-happenings.ts --dry-run   print what would change, write nothing
 *   npx tsx scripts/ontology/build-happenings.ts --revert    remove every `happening` field and the generated files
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
 *  - ontology/happenings/{YYYY-MM}.json, one file per month;
 *  - `"happening": "hp_…"` on each member event, by splicing (json-splice):
 *    every other byte of the event files stays as it was, and a file whose
 *    splice cannot be proven equal to the intended JSON is not written;
 *  - ontology/happenings/audit.json and public/_metrics/happenings.json.
 * Running it twice on the same data changes nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HappeningFileSchema, HAPPENING_ID_RE } from '../../src/lib/ontology/schemas';
import { TimelineEventSchema } from '../../src/lib/schemas';
import { appendProp, parseLocated, prop, removeProp, replaceValue, spliceOrStringify, type JsonNode, type TextEdit } from '../lib/json-splice';
import { gitRefFromArgv, loadCorpus, type Corpus } from './lib/corpus';
import { buildMatcher, extractEntities, lowercaseDominant } from './lib/entity-extract';
import { CONFIRM_RULES, MAX_EVENTS_PER_ARTICLE, TITLE_ONLY_MAX_DAYS, WINDOW_DAYS, allPairs, cluster, crossTrackerDuplicates, keyOf, mutualRelatedPairs, type ClusterResult, type HpEvent } from './lib/happenings';
import { loadCatalog } from './extract-entities';
import { acceptedPairKeys } from './ingest-audit';

const ROOT = process.cwd();
export const HP_DIR = path.join(ROOT, 'ontology', 'happenings');
const AUDIT_PATH = path.join(HP_DIR, 'audit.json');
const OVERRIDES_PATH = path.join(HP_DIR, 'overrides.json');
/** The hand-checked sample (scripts/ontology/sample-happenings.ts): not generated, never removed. */
export const SAMPLE_FILE = 'sample-checked.json';
export const METRIC_PATH = path.join(ROOT, 'public', '_metrics', 'happenings.json');

interface Overrides {
  version: 1;
  reject: { a: string; b: string; reason: string }[];
}

function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

/** The event objects of a partition (array) or a timeline (array of eras). */
function eventNodes(root: JsonNode, origin: 'partition' | 'timeline'): JsonNode[] {
  if (root.kind !== 'array') return [];
  if (origin === 'partition') return root.items.filter((n) => n.kind === 'object');
  const out: JsonNode[] = [];
  for (const era of root.items) {
    const evs = prop(era, 'events')?.value;
    if (evs?.kind === 'array') out.push(...evs.items.filter((n) => n.kind === 'object'));
  }
  return out;
}

function eventObjects(json: unknown, origin: 'partition' | 'timeline'): Record<string, unknown>[] {
  if (!Array.isArray(json)) return [];
  if (origin === 'partition') return json.filter((x) => x && typeof x === 'object');
  return json.flatMap((era: any) => (Array.isArray(era?.events) ? era.events : []));
}

/**
 * Splice `happening` into one file: set it on events of `desired`, remove
 * it from events not in it. Returns the new text, or null when nothing
 * changes; throws when the splice cannot be proven.
 */
export function spliceFile(text: string, origin: 'partition' | 'timeline', tracker: string, desired: Map<string, string>): string | null {
  const root = parseLocated(text);
  const expected = JSON.parse(text);
  const objs = eventObjects(expected, origin);
  const nodes = eventNodes(root, origin);
  if (objs.length !== nodes.length) throw new Error('event count mismatch');
  const edits: TextEdit[] = [];
  nodes.forEach((node, i) => {
    const obj = objs[i];
    const id = typeof obj.id === 'string' ? obj.id : null;
    if (!id) return;
    const want = desired.get(`${tracker}/${id}`);
    const have = typeof obj.happening === 'string' ? obj.happening : undefined;
    if (want === have) return;
    if (want) {
      edits.push(have === undefined ? appendProp(text, node, 'happening', want) : replaceValue(node, 'happening', want)!);
      obj.happening = want;
    } else if (have && HAPPENING_ID_RE.test(have)) {
      const e = removeProp(text, node, 'happening');
      if (e) edits.push(e);
      delete obj.happening;
    }
  });
  if (!edits.length) return null;
  const out = spliceOrStringify(text, edits, expected);
  if (!out.spliced) throw new Error('splice could not be proven equal to the intended JSON');
  return out.text;
}

export interface Plan {
  result: ClusterResult;
  desired: Map<string, string>;
  duplicates: Set<string>;
  events: HpEvent[];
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

export function plan(corpus: Corpus, overrides: Overrides, accepted: Set<string> = new Set(), related: Set<string> = new Set()): Plan {
  const catalog = loadCatalog();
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
  const result = cluster(events, allPairs(events, related), rejected, accepted);
  const desired = new Map<string, string>();
  for (const h of result.happenings) for (const mm of h.members) desired.set(`${mm.tracker}/${mm.event}`, h.id);
  return { result, desired, duplicates: crossTrackerDuplicates(events), events };
}

function metric(p: Plan, corpus: Corpus) {
  const grouped = p.desired.size;
  const groupedDuplicates = [...p.desired.keys()].filter((k) => p.duplicates.has(k)).length;
  const count = (d: string) => p.result.decisions.filter((x) => x.decision === d).length;
  const dates = corpus.events.map((e) => e.date).filter((d): d is string => !!d).sort();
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

function applyFields(corpus: Corpus, desired: Map<string, string>, dryRun: boolean): { files: number; failures: string[] } {
  const byFile = new Map<string, { origin: 'partition' | 'timeline'; tracker: string }>();
  for (const e of corpus.events) {
    const want = desired.get(keyOf(e));
    if (want === e.happening) continue;
    byFile.set(e.file, { origin: e.origin, tracker: e.tracker });
  }
  let files = 0;
  const failures: string[] = [];
  for (const [file, { origin, tracker }] of [...byFile].sort(([a], [b]) => a.localeCompare(b))) {
    const text = corpus.texts.get(file);
    if (text == null) { failures.push(`${file}: not read`); continue; }
    try {
      const next = spliceFile(text, origin, tracker, desired);
      if (next == null) continue;
      for (const ev of eventObjects(JSON.parse(next), origin)) {
        const r = TimelineEventSchema.safeParse(ev);
        if (!r.success && typeof (ev as { happening?: unknown }).happening === 'string') throw new Error(`event ${(ev as { id?: string }).id} fails the schema`);
      }
      files++;
      if (!dryRun) fs.writeFileSync(path.join(ROOT, file), next);
    } catch (err) {
      failures.push(`${file}: ${(err as Error).message}`);
    }
  }
  return { files, failures };
}

function main(): void {
  const argv = process.argv.slice(2);
  const dryRun = argv.includes('--dry-run');
  const gitRef = gitRefFromArgv(argv);
  if (gitRef && !dryRun) throw new Error('--git reads a ref; it only works with --dry-run');
  const corpus = loadCorpus({ root: ROOT, gitRef, keepTexts: true });

  if (argv.includes('--revert')) {
    const { files, failures } = applyFields(corpus, new Map(), dryRun);
    let removed = 0;
    if (fs.existsSync(HP_DIR)) {
      for (const f of fs.readdirSync(HP_DIR)) {
        if (f === 'overrides.json' || f === SAMPLE_FILE || !f.endsWith('.json')) continue;
        removed++;
        if (!dryRun) fs.rmSync(path.join(HP_DIR, f));
      }
    }
    if (fs.existsSync(METRIC_PATH) && !dryRun) fs.rmSync(METRIC_PATH);
    console.log(`${dryRun ? 'Would remove' : 'Removed'} happening fields in ${files} files and ${removed} generated files.`);
    if (failures.length) { console.error(`::error::${failures.length} files not reverted:\n  ${failures.join('\n  ')}`); process.exitCode = 1; }
    return;
  }

  const overrides = readJson<Overrides>(OVERRIDES_PATH, { version: 1, reject: [] });
  const related = mutualRelatedPairs(declaredRelated(ROOT, new Set(corpus.events.map((e) => e.tracker))));
  const p = plan(corpus, overrides, acceptedPairKeys(ROOT), related);
  const met = metric(p, corpus);
  console.log(
    `Events ${met.events}; sharing an article with another tracker ${met.crossTrackerDuplicateEvents} (${(met.duplicateShare * 100).toFixed(1)} %); ` +
      `candidate pairs ${met.candidatePairs}: confirmed ${met.confirmedPairs}, single-signal ${met.singleSignalPairs}, conflicts ${met.conflictPairs}, rejected ${met.rejectedPairs}; ` +
      `happenings ${met.happenings} with ${met.groupedEvents} events (${(met.groupedDuplicateShare * 100).toFixed(1)} % of the duplicates)`,
  );

  // Happening files, one per month.
  const byMonth = new Map<string, ClusterResult['happenings']>();
  for (const h of p.result.happenings) byMonth.set(h.date.slice(0, 7), [...(byMonth.get(h.date.slice(0, 7)) ?? []), h]);
  const keep = new Set(['overrides.json', 'audit.json', SAMPLE_FILE]);
  let written = 0;
  for (const [month, list] of [...byMonth].sort(([a], [b]) => a.localeCompare(b))) {
    const file = { version: 1 as const, month, happenings: list.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)) };
    HappeningFileSchema.parse(file);
    keep.add(`${month}.json`);
    const lines = file.happenings.map((h) => `    ${JSON.stringify(h)}`);
    const text = `{\n  "version": 1,\n  "month": ${JSON.stringify(month)},\n  "happenings": [\n${lines.join(',\n')}\n  ]\n}\n`;
    if (writeIfChanged(path.join(HP_DIR, `${month}.json`), text, dryRun)) written++;
  }
  if (fs.existsSync(HP_DIR)) for (const f of fs.readdirSync(HP_DIR)) if (f.endsWith('.json') && !keep.has(f) && !dryRun) fs.rmSync(path.join(HP_DIR, f));

  const { files, failures } = applyFields(corpus, p.desired, dryRun);

  const notGrouped = p.result.decisions.filter((d) => d.decision !== 'confirmed');
  const audit = {
    version: 1,
    method:
      `Candidates: events of two trackers citing one article (scripts/lib/related-trackers.ts articleKey; articles cited by more than ${MAX_EVENTS_PER_ARTICLE} events are roundups and ignored) within ${WINDOW_DAYS} days. ` +
      `Grouped only when the titles agree as well (titleOverlap of scripts/lib/self-review.ts): ${CONFIRM_RULES.map((r, i) => `rule ${i + 1} overlap >= ${r.overlap} and >= ${r.common} common words${r.entity ? ' and a shared title actor' : ''}${r.sameDay ? ' on the same day' : ''}`).join('; ')}. ` +
      `Two trackers that declare each other related may be grouped on rule 1 alone, without a shared article, within ${TITLE_ONLY_MAX_DAYS} day. ` +
      'Single-signal pairs are not grouped and are listed here; ontology/happenings/overrides.json rejects a pair for good.',
    metric: met,
    notGrouped: notGrouped.map((d) => ({ a: d.a, b: d.b, decision: d.decision, overlap: d.overlap, common: d.common, days: d.days, article: d.articles[0], reason: d.reason })),
  };
  const auditText = `{\n  "version": 1,\n  "method": ${JSON.stringify(audit.method)},\n  "metric": ${JSON.stringify(met)},\n  "notGrouped": [\n${audit.notGrouped.map((x) => `    ${JSON.stringify(x)}`).join(',\n')}\n  ]\n}\n`;
  writeIfChanged(AUDIT_PATH, auditText, dryRun);
  writeIfChanged(METRIC_PATH, JSON.stringify(met, null, 2) + '\n', dryRun);
  console.log(`${dryRun ? 'Would write' : 'Wrote'} ${written} month files; ${dryRun ? 'would splice' : 'spliced'} happening fields into ${files} event files.`);
  if (failures.length) { console.error(`::error::${failures.length} event files not written:\n  ${failures.join('\n  ')}`); process.exitCode = 1; }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
