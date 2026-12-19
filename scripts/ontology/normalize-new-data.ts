#!/usr/bin/env tsx
/**
 * normalize-new-data.ts — keep the derived ontology files in step with what
 * the bots add, deterministically, before a data commit.
 *
 * Main went red four times in one week because bots added ordinary data the
 * curated files had not seen: a new event type ("disclosure", #627;
 * "archaeology", #652) and new trackers whose tags the topics audit had not
 * counted (#620, #627). Both curations need the local decision model
 * (map-event-types.ts, assign-topics.ts), which CI cannot reach. This script
 * does the part that needs no model, and records the rest for a person or the
 * next model run:
 *
 *   event types   every raw `type` with no alias gets a provisional one:
 *                 the alias of a spelling variant or of its words when they
 *                 agree, their group when they share one, else `other`. Each
 *                 is listed in ontology/event-types-provisional.json (rule,
 *                 count, first seen, examples); map-event-types.ts asks the
 *                 model about these again on its next run, and an entry
 *                 leaves the file once the audit has a decision for it or a
 *                 person changed its alias.
 *   topics audit  the `tags` section of ontology/topics-audit.json (where
 *                 each free tag went, and the counts) is recomputed from the
 *                 trackers with the same rules assign-topics.ts uses. Tracker
 *                 decisions (topics) are not touched.
 *   gate          trackers that are active or draft must carry tags (the
 *                 light scan routes by them, tests/tracker-routability.test.ts).
 *                 With --gate an untagged one fails the run, so a writer
 *                 refuses to commit it instead of main going red after.
 *
 *   npx tsx scripts/ontology/normalize-new-data.ts            # report what would change
 *   npx tsx scripts/ontology/normalize-new-data.ts --write    # apply it
 *   npx tsx scripts/ontology/normalize-new-data.ts --gate [--slug <s>]   # exit 1 on untagged trackers
 *
 * Writes only files whose content changes; idempotent. Appends a short
 * table to $GITHUB_STEP_SUMMARY when set. Reversible: the provisional file
 * lists every alias it added (delete those keys and the file to undo).
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { EventTypesFileSchema, normalizeRawType, OTHER_TYPE_ID, type EventTypesFile } from '../../src/lib/ontology/event-types';
import { TOPICS } from '../../src/lib/ontology/topics';
import { classifyTags, summarizeTags, type TopicsAudit } from '../lib/topics';
import { collectRawTypes, type RawTypeStats } from './map-event-types';
import { compactJson, loadTrackers } from './assign-topics';

export const PROVISIONAL_DESCRIPTION =
  'Event-type aliases added without the decision model by scripts/ontology/normalize-new-data.ts, so a new raw type a bot wrote resolves at once. ' +
  'rule: variant:<key> (a spelling of an existing alias), token:<word> (its words agree on one type), group (they agree on a group), other (nothing fits). ' +
  'scripts/ontology/map-event-types.ts asks the model about every key here on its next run; an entry leaves once the audit has a decision for it or its alias was changed by hand.';

export interface ProvisionalEntry {
  typeId: string;
  rule: string;
  count: number;
  firstSeen: string;
  examples: Array<{ tracker: string; title: string }>;
}
export interface ProvisionalFile {
  version: 1;
  description: string;
  entries: Record<string, ProvisionalEntry>;
}

const groupOf = (id: string) => (id.includes('.') ? id.split('.')[0] : id);

/** Spelling variants of a normalised raw type: hyphen/space swaps and a plural `s`. */
function variants(raw: string): string[] {
  const out = new Set<string>([raw.replace(/-/g, ' '), raw.replace(/ /g, '-')]);
  for (const v of [...out, raw]) if (v.length > 3 && v.endsWith('s')) out.add(v.slice(0, -1));
  out.delete(raw);
  return [...out];
}

/**
 * The alias a raw type gets without the model. Deterministic: the same raw
 * type and vocabulary always give the same answer.
 */
export function deterministicAlias(raw: string, vocab: EventTypesFile): { typeId: string; rule: string } {
  const typeIds = new Set(vocab.types.map((t) => t.id));
  const lookup = (k: string): string | undefined => (typeIds.has(k) ? k : Object.hasOwn(vocab.aliases, k) ? vocab.aliases[k] : undefined);
  for (const v of variants(raw)) {
    const hit = lookup(v);
    if (hit && hit !== OTHER_TYPE_ID) return { typeId: hit, rule: `variant:${v}` };
  }
  const hits = new Map<string, string>();
  for (const word of raw.split(/[\s\-_/&,+.]+/).filter((w) => w.length >= 3)) {
    const hit = lookup(word) ?? (word.length > 3 && word.endsWith('s') ? lookup(word.slice(0, -1)) : undefined);
    if (hit && hit !== OTHER_TYPE_ID && !hits.has(hit)) hits.set(hit, word);
  }
  const targets = [...hits.keys()];
  if (targets.length === 1) return { typeId: targets[0], rule: `token:${hits.get(targets[0])}` };
  if (targets.length > 1) {
    const groups = new Set(targets.map(groupOf));
    if (groups.size === 1) return { typeId: [...groups][0], rule: 'group' };
  }
  return { typeId: OTHER_TYPE_ID, rule: 'other' };
}

export function sortKeys<T>(o: Record<string, T>): Record<string, T> {
  return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export interface EventTypePlan {
  vocab: EventTypesFile;
  provisional: ProvisionalFile;
  added: Array<{ raw: string; typeId: string; rule: string; count: number }>;
  released: string[];
}

/**
 * New aliases for every raw type in `stats` that has none, and the
 * provisional file after it: entries the audit now decides, or whose alias a
 * person changed, are released.
 */
export function planEventTypes(
  stats: Map<string, RawTypeStats>,
  vocab: EventTypesFile,
  decided: Set<string>,
  previous: ProvisionalFile | null,
  today: string,
): EventTypePlan {
  const typeIds = new Set(vocab.types.map((t) => t.id));
  const entries: Record<string, ProvisionalEntry> = {};
  const released: string[] = [];
  for (const [raw, e] of Object.entries(previous?.entries ?? {})) {
    if (decided.has(raw) || vocab.aliases[raw] !== e.typeId) released.push(raw);
    else entries[raw] = { ...e, count: stats.get(raw)?.count ?? e.count };
  }
  const aliases = { ...vocab.aliases };
  const added: EventTypePlan['added'] = [];
  for (const s of [...stats.values()].sort((a, b) => (a.key < b.key ? -1 : 1))) {
    if (typeIds.has(s.key) || Object.hasOwn(aliases, s.key)) continue;
    const { typeId, rule } = deterministicAlias(s.key, vocab);
    aliases[s.key] = typeId;
    entries[s.key] = { typeId, rule, count: s.count, firstSeen: today, examples: s.examples };
    added.push({ raw: s.key, typeId, rule, count: s.count });
  }
  return {
    vocab: EventTypesFileSchema.parse({ ...vocab, aliases: sortKeys(aliases) }),
    provisional: { version: 1, description: PROVISIONAL_DESCRIPTION, entries: sortKeys(entries) },
    added,
    released,
  };
}

/** The topics audit with its `tags` section recomputed from the trackers. */
export function recountTopicTags(audit: TopicsAudit, trackersDir: string): TopicsAudit {
  const tags = classifyTags(loadTrackers(trackersDir).inputs, TOPICS);
  return { ...audit, tags: { summary: summarizeTags(tags), mapping: Object.fromEntries(tags.map(({ tag, ...rest }) => [tag, rest])) } };
}

/** Active or draft trackers with no tags (the light scan cannot route to them). */
export function untaggedTrackers(trackersDir: string, only?: string): string[] {
  const out: string[] = [];
  for (const slug of fs.readdirSync(trackersDir).sort()) {
    if (only && slug !== only) continue;
    const file = path.join(trackersDir, slug, 'tracker.json');
    if (!fs.existsSync(file)) continue;
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8')) as { status?: string; tags?: unknown };
    if (cfg.status !== 'active' && cfg.status !== 'draft') continue;
    if (!Array.isArray(cfg.tags) || !cfg.tags.some((t) => typeof t === 'string' && t.trim())) out.push(slug);
  }
  return out;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

function writeIfChanged(file: string, next: string, write: boolean): boolean {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false;
  if (write) fs.writeFileSync(file, next);
  return true;
}

export function run(root: string, argv: string[], today = new Date().toISOString().slice(0, 10)): number {
  const write = argv.includes('--write');
  const gate = argv.includes('--gate');
  const slugAt = argv.indexOf('--slug');
  const only = slugAt >= 0 ? argv[slugAt + 1] : undefined;
  if (only !== undefined && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(only)) {
    console.error(`::error::normalize-new-data: invalid --slug "${only}"`);
    return 2;
  }
  const trackersDir = path.join(root, 'trackers');
  const summary: string[] = [];

  if (gate) {
    const untagged = untaggedTrackers(trackersDir, only);
    if (untagged.length) {
      console.log(`::error::trackers without tags (the light scan cannot route news to them; add tags before committing): ${untagged.join(', ')}`);
      return 1;
    }
    console.log(`normalize-new-data: gate ok (${only ?? 'every active or draft tracker'} has tags)`);
    if (!write) return 0;
  }

  // Event types.
  const vocabPath = path.join(root, 'ontology', 'event-types.json');
  const provPath = path.join(root, 'ontology', 'event-types-provisional.json');
  const auditPath = path.join(root, 'ontology', 'event-types-audit.json');
  const vocab = EventTypesFileSchema.parse(readJson(vocabPath));
  const audit = readJson<{ decisions?: Array<{ raw: string }> }>(auditPath);
  const decided = new Set((audit?.decisions ?? []).map((d) => d.raw));
  const plan = planEventTypes(collectRawTypes(trackersDir), vocab, decided, readJson<ProvisionalFile>(provPath), today);
  const vocabChanged = writeIfChanged(vocabPath, JSON.stringify(plan.vocab, null, 2) + '\n', write);
  let provChanged: boolean;
  if (Object.keys(plan.provisional.entries).length) {
    provChanged = writeIfChanged(provPath, JSON.stringify(plan.provisional, null, 2) + '\n', write);
  } else {
    // Nothing provisional left: the file goes, as it never existed.
    provChanged = fs.existsSync(provPath);
    if (provChanged && write) fs.rmSync(provPath);
  }
  for (const a of plan.added) {
    console.log(`::notice::new event type "${a.raw}" (${a.count} event${a.count === 1 ? '' : 's'}) → ${a.typeId} [${a.rule}], provisional until map-event-types.ts decides it`);
  }
  if (plan.released.length) console.log(`provisional aliases now decided or edited by hand: ${plan.released.join(', ')}`);
  summary.push(`| event types | ${plan.added.length} provisional alias(es) added, ${plan.released.length} released | ${vocabChanged || provChanged ? (write ? 'written' : 'would change') : 'unchanged'} |`);

  // Topics audit, tags section.
  const topicsAuditPath = path.join(root, 'ontology', 'topics-audit.json');
  const topicsAudit = readJson<TopicsAudit>(topicsAuditPath);
  if (topicsAudit) {
    const next = recountTopicTags(topicsAudit, trackersDir);
    const before = topicsAudit.tags?.summary;
    const changed = writeIfChanged(topicsAuditPath, compactJson(next) + '\n', write);
    const s = next.tags.summary;
    if (changed) console.log(`topics audit tags: uses ${before?.uses ?? '?'} → ${s.uses}, distinct ${before?.distinct ?? '?'} → ${s.distinct}, unmapped ${s.unmapped}`);
    if (s.unmapped) console.log(`::notice::${s.unmapped} tag(s) shared by two or more trackers map to no topic yet; run scripts/ontology/assign-topics.ts with the decision model, or add aliases to ontology/topics.json`);
    summary.push(`| topics audit (tags) | uses ${s.uses}, distinct ${s.distinct}, unmapped ${s.unmapped} | ${changed ? (write ? 'written' : 'would change') : 'unchanged'} |`);
  } else {
    console.log('::warning::ontology/topics-audit.json missing or unreadable; tags not recounted');
  }

  const out = process.env.GITHUB_STEP_SUMMARY;
  if (out) fs.appendFileSync(out, ['### Ontology normalisation', '', '| File | Change | State |', '|---|---|---|', ...summary, ''].join('\n') + '\n');
  else console.log(summary.join('\n'));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = run(process.cwd(), process.argv.slice(2));
}
