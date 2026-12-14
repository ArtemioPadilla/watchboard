/**
 * assign-topics.ts — give every built tracker 2–6 topics from the
 * vocabulary in ontology/topics.json (ontology plan ON-03).
 *
 *   npx tsx scripts/ontology/assign-topics.ts                 apply, write the audit
 *   npx tsx scripts/ontology/assign-topics.ts --dry-run       print what would change, write nothing
 *   npx tsx scripts/ontology/assign-topics.ts --only a,b      restrict to these slugs (the rest of the audit is kept)
 *   npx tsx scripts/ontology/assign-topics.ts --refresh       ask the model again even when the inputs are unchanged
 *   npx tsx scripts/ontology/assign-topics.ts --verbose       also print every candidate's probability
 *   npx tsx scripts/ontology/assign-topics.ts --revert        remove every `topics` the script wrote, and the audit
 *
 * For each non-draft tracker: shortlist candidate topics from its tags, text
 * and domain; ask the local decision model (Strands Decider, `noul` per
 * candidate; DECIDER_URL, default http://127.0.0.1:8011) how likely each is a
 * main subject; keep p ≥ 0.6, bounded to 2–6 (rules and the vocabulary's
 * derivation in scripts/lib/topics.ts). Curation is automatic (owner
 * decision O5): ontology/topics-audit.json records every probability,
 * signal and rule, plus where each of the free tags went. Only the top-level
 * `topics` of tracker.json is touched, by splicing (tags stay byte for byte),
 * and each changed config must pass TrackerConfigSchema before it is
 * written. The audit doubles as a cache: a tracker whose inputs hash the
 * same reuses its recorded probabilities, so a second run asks nothing and
 * changes nothing. A person's edit to `topics` is kept (`declared`).
 *
 * Without the model server, trackers that need a new decision are skipped
 * with an error (exit 1); nothing is guessed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { TrackerConfigSchema } from '../../src/lib/tracker-config';
import { MAX_TOPICS_PER_TRACKER, MIN_TOPICS_PER_TRACKER, TOPICS, TOPICS_FILE } from '../../src/lib/ontology/topics';
import {
  classifyTags,
  decisionState,
  desiredTopics,
  inputHash,
  MIN_PROBABILITY,
  QUESTION_INSTRUCTIONS,
  QUESTION_TEMPLATE,
  questionFor,
  revertTopics,
  selectTopics,
  shortlist,
  SHORTLIST_MAX,
  SHORTLIST_MIN,
  spliceTopics,
  summarizeTags,
  type TopicsAudit,
  type TrackerAudit,
  type TrackerInput,
} from '../lib/topics';

const ROOT = process.cwd();
const TRACKERS = path.join(ROOT, 'trackers');
const AUDIT_PATH = path.join(ROOT, 'ontology', 'topics-audit.json');
const DECIDER_URL = (process.env.DECIDER_URL || 'http://127.0.0.1:8011').replace(/\/+$/, '');
const BACKOFF_MS = [5_000, 10_000, 20_000, 40_000];
const REQUEST_TIMEOUT_MS = 180_000;

interface Loaded {
  inputs: TrackerInput[];
  texts: Map<string, string>;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function loadTrackers(trackersDir: string): Loaded {
  const inputs: TrackerInput[] = [];
  const texts = new Map<string, string>();
  for (const slug of fs.readdirSync(trackersDir).sort()) {
    const cfgPath = path.join(trackersDir, slug, 'tracker.json');
    if (!fs.existsSync(cfgPath)) continue;
    const text = fs.readFileSync(cfgPath, 'utf8');
    const cfg = JSON.parse(text) as Record<string, any>;
    if (cfg.status === 'draft') continue; // not built
    texts.set(slug, text);
    inputs.push({
      slug,
      name: String(cfg.name ?? slug),
      description: String(cfg.description ?? ''),
      status: String(cfg.status),
      domain: typeof cfg.domain === 'string' ? cfg.domain : undefined,
      region: typeof cfg.region === 'string' ? cfg.region : undefined,
      country: typeof cfg.country === 'string' ? cfg.country : undefined,
      tags: Array.isArray(cfg.tags) ? cfg.tags.map(String) : [],
      searchContext: typeof cfg.ai?.searchContext === 'string' ? cfg.ai.searchContext : undefined,
      topics: Array.isArray(cfg.topics) ? cfg.topics.map(String) : undefined,
    });
  }
  return { inputs, texts };
}

/** JSON with two-space indentation, but any object or array that fits in 140 characters on one line. */
export function compactJson(value: unknown, indent = ''): string {
  const flat = JSON.stringify(value);
  if (flat === undefined) return 'null';
  if (value === null || typeof value !== 'object' || flat.length + indent.length <= 140) return flat;
  const inner = indent + '  ';
  if (Array.isArray(value)) return `[\n${value.map((v) => inner + compactJson(v, inner)).join(',\n')}\n${indent}]`;
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${compactJson(v, inner)}`).join(',\n')}\n${indent}}`;
}

function writeIfChanged(file: string, next: string): boolean {
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, next);
  return true;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function post(url: string, body: unknown): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (res.ok) return await res.json();
      if (res.status !== 503 && res.status < 500) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      if (attempt >= BACKOFF_MS.length) throw new Error(`HTTP ${res.status} after ${attempt + 1} attempts`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.startsWith('HTTP 4') || attempt >= BACKOFF_MS.length) throw err;
    }
    await sleep(BACKOFF_MS[attempt]);
  }
}

let modelName: string | undefined;
async function deciderModel(): Promise<string> {
  if (modelName) return modelName;
  const res = await fetch(`${DECIDER_URL}/health`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`decider /health answered ${res.status}`);
  const body = (await res.json()) as { model?: string; checkpoint?: string };
  modelName = String(body.model ?? body.checkpoint ?? 'unknown');
  return modelName;
}

/** One request per tracker: a `noul` question for each shortlisted topic. */
async function askDecider(state: Record<string, string>, topicIds: string[]): Promise<Map<string, number>> {
  const byId = new Map(TOPICS.map((t) => [t.id, t]));
  const questions: Record<string, unknown> = {};
  for (const id of topicIds) questions[id] = { type: 'noul', instructions: questionFor(byId.get(id)!) };
  const body = await post(`${DECIDER_URL}/v1/systemone`, { state, questions });
  const out = new Map<string, number>();
  for (const id of topicIds) {
    const p = body?.answers?.[id]?.noul;
    if (typeof p !== 'number' || !Number.isFinite(p)) throw new Error(`no noul answer for "${id}"`);
    out.set(id, Math.round(p * 10_000) / 10_000);
  }
  return out;
}

function parseArgs(argv: string[]) {
  const args = new Set(argv);
  const onlyIdx = argv.indexOf('--only');
  const only = onlyIdx >= 0 ? new Set((argv[onlyIdx + 1] ?? '').split(',').filter(Boolean)) : null;
  return { dryRun: args.has('--dry-run'), revert: args.has('--revert'), refresh: args.has('--refresh'), verbose: args.has('--verbose'), only };
}

function writeConfig(slug: string, text: string, next: string, dryRun: boolean, failures: string[]): 'unchanged' | 'written' | 'invalid' {
  if (next === text) return 'unchanged';
  const parsed = TrackerConfigSchema.safeParse(JSON.parse(next));
  if (!parsed.success) {
    failures.push(`${slug}: ${parsed.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; ')}`);
    return 'invalid';
  }
  if (!dryRun) fs.writeFileSync(path.join(TRACKERS, slug, 'tracker.json'), next);
  return 'written';
}

async function main(): Promise<void> {
  const { dryRun, revert, refresh, verbose, only } = parseArgs(process.argv.slice(2));
  const loaded = loadTrackers(TRACKERS);
  const previous = readJson<TopicsAudit>(AUDIT_PATH);
  const failures: string[] = [];

  if (revert) {
    const changed: string[] = [];
    for (const t of loaded.inputs) {
      const next = revertTopics(t.topics, previous?.trackers[t.slug]);
      const text = loaded.texts.get(t.slug)!;
      if (next !== t.topics && writeConfig(t.slug, text, spliceTopics(text, next ?? []), dryRun, failures) === 'written') changed.push(t.slug);
    }
    if (!dryRun && fs.existsSync(AUDIT_PATH)) fs.rmSync(AUDIT_PATH);
    console.log(`${dryRun ? 'Would revert' : 'Reverted'} topics in ${changed.length} trackers${dryRun ? '' : '; audit removed'}.`);
    if (failures.length) {
      console.error(`::error::${failures.length} tracker.json not written:\n  ${failures.join('\n  ')}`);
      process.exitCode = 1;
    }
    return;
  }

  const trackers: Record<string, TrackerAudit> = {};
  const pending: Array<[string, string]> = [];
  let asked = 0;
  for (const t of loaded.inputs) {
    const prev = previous?.trackers[t.slug];
    if (only && !only.has(t.slug)) {
      if (prev) trackers[t.slug] = prev;
      continue;
    }
    const candidates = shortlist(t, TOPICS);
    if (candidates.length < MIN_TOPICS_PER_TRACKER) {
      failures.push(`${t.slug}: only ${candidates.length} candidate topic(s); add tags or aliases`);
      if (prev) trackers[t.slug] = prev;
      continue;
    }
    const state = decisionState(t);
    const hash = inputHash(state, candidates, TOPICS);
    let probs: Map<string, number>;
    let model: string;
    if (prev && prev.inputHash === hash && !refresh) {
      probs = new Map(prev.candidates.map((c) => [c.topic, c.p]));
      model = prev.model;
    } else {
      try {
        model = await deciderModel();
        probs = await askDecider(state, candidates.map((c) => c.topic));
        asked++;
      } catch (err) {
        failures.push(`${t.slug}: decision model unavailable (${err instanceof Error ? err.message : String(err)})`);
        if (prev) trackers[t.slug] = prev;
        continue;
      }
    }
    const scored = candidates.map((c) => ({ topic: c.topic, p: probs.get(c.topic) ?? 0 }));
    const { topics: selected, rule } = selectTopics(scored);
    const desired = desiredTopics(t.topics, prev, selected);
    const text = loaded.texts.get(t.slug)!;
    const entry: TrackerAudit = {
      decision: desired.decision,
      inputHash: hash,
      model,
      candidates: candidates.map((c) => ({ topic: c.topic, p: probs.get(c.topic) ?? 0, signals: c.signals })),
      selected,
      rule,
      ...(desired.decision === 'applied' ? { written: desired.topics } : { declared: desired.topics }),
    };
    if (desired.decision === 'applied') {
      // Validate now, write after the audit: a run that dies half-way must
      // not leave topics on disk that no audit says the script owns.
      const next = spliceTopics(text, desired.topics);
      const result = writeConfig(t.slug, text, next, true, failures);
      if (result === 'invalid') {
        if (prev) trackers[t.slug] = prev;
        continue;
      }
      if (result === 'written') pending.push([t.slug, next]);
    }
    trackers[t.slug] = entry;
    const mark = desired.decision === 'declared' ? ' [declared, kept]' : '';
    console.log(`  ${t.slug}: ${desired.topics.join(', ')} (${rule})${mark}`);
    if (verbose) console.log(`      ${scored.map((c) => `${c.topic} ${c.p.toFixed(2)}`).join(' · ')}`);
  }

  const tags = classifyTags(loaded.inputs, TOPICS);
  const audit: TopicsAudit = {
    version: 1,
    vocabulary: { version: TOPICS_FILE.version, topics: TOPICS.length },
    threshold: {
      minProbability: MIN_PROBABILITY,
      min: MIN_TOPICS_PER_TRACKER,
      max: MAX_TOPICS_PER_TRACKER,
      shortlistMin: SHORTLIST_MIN,
      shortlistMax: SHORTLIST_MAX,
    },
    question: `${QUESTION_INSTRUCTIONS} ${QUESTION_TEMPLATE}`,
    trackers: Object.fromEntries(Object.entries(trackers).sort(([a], [b]) => (a < b ? -1 : 1))),
    tags: {
      summary: summarizeTags(tags),
      mapping: Object.fromEntries(tags.map(({ tag, ...rest }) => [tag, rest])),
    },
  };
  const summary = audit.tags.summary;
  console.log(
    `Trackers: ${Object.keys(trackers).length} decided (${asked} asked the model), ${pending.length} tracker.json ${dryRun ? 'would change' : 'changed'}. ` +
      `Tags: ${summary.spellings} spellings → ${summary.distinct} forms; mapped ${summary.mapped}, geography ${summary.geography}, entity ${summary.entity}, catch-all ${summary['catch-all']}, singleton ${summary.singleton}, unmapped ${summary.unmapped}.`,
  );
  if (!dryRun) {
    const auditChanged = writeIfChanged(AUDIT_PATH, compactJson(audit) + '\n');
    for (const [slug, next] of pending) fs.writeFileSync(path.join(TRACKERS, slug, 'tracker.json'), next);
    console.log(`Audit ${auditChanged ? 'updated' : 'unchanged'}.`);
  }
  if (failures.length) {
    console.error(`::error::${failures.length} tracker(s) not decided or not written:\n  ${failures.join('\n  ')}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
