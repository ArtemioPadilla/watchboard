/**
 * map-event-types.ts — fill `aliases` in ontology/event-types.json (ON-01).
 *
 * Walks every tracker's event partitions and timeline eras, collects the
 * distinct raw `type` values (normalised: lowercase, trimmed, single spaces)
 * and asks the shared decision model one `choice` question for each raw type
 * that has no alias yet: the state is the raw type plus three example event
 * titles from the corpus, the criteria are the vocabulary's types with their
 * definitions. Curation is fully automatic (decision O5), one bar (0.6) at
 * each level of the vocabulary:
 *
 *   choice confidence >= 0.6             → alias = the chosen type
 *   else the chosen type's group holds
 *   >= 0.6 of the probability mass        → alias = the group (`diplomatic`
 *                                          splits between talks, statement
 *                                          and agreement: it is `diplomacy`)
 *   else                                  → alias = `other`, listed under
 *                                          `lowConfidence` in
 *                                          ontology/event-types-audit.json
 *                                          with the model's top 2
 *
 * Every decision (accepted or not) is recorded in the audit file with the
 * model and its revision. Rerunnable and idempotent: only raw types with no
 * alias are asked, so a second run over the same corpus asks nothing and
 * writes nothing. An alias written by hand is never asked about or changed.
 *
 *   npx tsx scripts/ontology/map-event-types.ts              # ask what is unmapped
 *   npx tsx scripts/ontology/map-event-types.ts --dry-run    # list it, ask nothing
 *   npx tsx scripts/ontology/map-event-types.ts --retry-low  # also re-ask low-confidence ones
 *   npx tsx scripts/ontology/map-event-types.ts --limit 20   # at most 20 questions
 *
 * DECIDER_URL (default http://127.0.0.1:8011) points at a running
 * `strands-decider serve`. The server answers one request at a time and 503s
 * after 60 s in its queue, so requests are sequential and retried with
 * backoff (5, 10, 20, 40 s). Progress is written after every answer, so an
 * interrupted run loses nothing.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  EventTypesFileSchema,
  normalizeRawType,
  OTHER_TYPE_ID,
  type EventTypesFile,
} from '../../src/lib/ontology/event-types';

export const CONFIDENCE_THRESHOLD = 0.6;
export const EXAMPLES_PER_TYPE = 3;
const ROOT = process.cwd();
const VOCAB_PATH = path.join(ROOT, 'ontology', 'event-types.json');
const AUDIT_PATH = path.join(ROOT, 'ontology', 'event-types-audit.json');
const PROVISIONAL_PATH = path.join(ROOT, 'ontology', 'event-types-provisional.json');
const BACKOFF_MS = [5_000, 10_000, 20_000, 40_000];

export interface RawTypeStats {
  /** normalised key */
  key: string;
  /** the spelling seen first (sorted walk), for the prompt */
  sample: string;
  count: number;
  /** up to 3 example events, from as many different trackers as possible */
  examples: Array<{ tracker: string; title: string }>;
}

export type DecisionLevel = 'type' | 'group' | 'other';

export interface Decision {
  raw: string;
  count: number;
  examples: string[];
  choice: string;
  confidence: number;
  top2: Array<{ id: string; p: number }>;
  /** probability mass of the chosen type's group */
  groupP: number;
  /** what the alias points at: the chosen type, its group, or the catch-all */
  level: DecisionLevel;
  /** false for the low-confidence fallback to `other` (whatever the model chose) */
  accepted: boolean;
  typeId: string;
  /** the model's five most likely options, rounded (groupP is computed over all of them first) */
  probabilities: Record<string, number>;
  model: string;
  decidedAt: string;
}

export interface AuditFile {
  description: string;
  threshold: number;
  model: ModelInfo | null;
  summary: {
    rawTypes: number;
    accepted: number;
    acceptedAsType: number;
    acceptedAsGroup: number;
    lowConfidence: number;
    typeIds: number;
  };
  lowConfidence: string[];
  decisions: Decision[];
}

export interface ModelInfo {
  model: string;
  checkpoint?: string;
  baseModel?: string;
  baseRevision?: string;
}

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

/** Every event of a tracker: daily partitions (sorted by file name), then timeline eras. */
export function trackerEvents(trackersDir: string, slug: string): unknown[] {
  const out: unknown[] = [];
  const evDir = path.join(trackersDir, slug, 'data', 'events');
  if (fs.existsSync(evDir)) {
    for (const f of fs.readdirSync(evDir).sort()) {
      if (!f.endsWith('.json')) continue;
      const list = readJson<unknown[]>(path.join(evDir, f));
      if (Array.isArray(list)) out.push(...list);
    }
  }
  const eras = readJson<Array<{ events?: unknown[] }>>(path.join(trackersDir, slug, 'data', 'timeline.json'));
  if (Array.isArray(eras)) for (const era of eras) if (Array.isArray(era?.events)) out.push(...era.events);
  return out;
}

/** Distinct raw types over every tracker (drafts included: their events carry types too). */
export function collectRawTypes(trackersDir: string): Map<string, RawTypeStats> {
  const acc = new Map<string, { sample: string; count: number; byTracker: Map<string, string[]> }>();
  for (const slug of fs.readdirSync(trackersDir).sort()) {
    if (!fs.existsSync(path.join(trackersDir, slug, 'tracker.json'))) continue;
    for (const ev of trackerEvents(trackersDir, slug)) {
      const e = ev as { type?: unknown; title?: unknown };
      if (typeof e?.type !== 'string') continue;
      const key = normalizeRawType(e.type);
      if (!key) continue;
      let a = acc.get(key);
      if (!a) acc.set(key, (a = { sample: e.type.trim(), count: 0, byTracker: new Map() }));
      a.count++;
      if (typeof e.title === 'string' && e.title.trim()) {
        const list = a.byTracker.get(slug) ?? [];
        list.push(e.title.trim());
        a.byTracker.set(slug, list);
      }
    }
  }
  const out = new Map<string, RawTypeStats>();
  for (const [key, a] of acc) out.set(key, { key, sample: a.sample, count: a.count, examples: pickExamples(a.byTracker) });
  return out;
}

/**
 * Up to three titles, one per tracker first (trackers that use the type most
 * come first, ties by slug), then more from the same trackers. Deterministic.
 */
export function pickExamples(byTracker: Map<string, string[]>, n = EXAMPLES_PER_TYPE): Array<{ tracker: string; title: string }> {
  const trackers = [...byTracker.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));
  const out: Array<{ tracker: string; title: string }> = [];
  for (let round = 0; out.length < n; round++) {
    let added = false;
    for (const [tracker, titles] of trackers) {
      if (out.length >= n) break;
      if (round < titles.length) {
        out.push({ tracker, title: titles[round] });
        added = true;
      }
    }
    if (!added) break;
  }
  return out;
}

/** Raw types a person mapped by hand (ontology/event-types-reviewed.json). */
export function reviewedRawTypes(file = path.join(process.cwd(), 'ontology', 'event-types-reviewed.json')): Set<string> {
  try {
    return new Set((JSON.parse(fs.readFileSync(file, 'utf8')) as { reviewed?: { raw: string }[] }).reviewed?.map((r) => r.raw) ?? []);
  } catch {
    return new Set();
  }
}

/**
 * Raw types the next run must ask about: no alias yet, low confidence with
 * --retry-low, or a provisional alias that scripts/ontology/normalize-new-data.ts
 * gave a new type without the model (ontology/event-types-provisional.json)
 * and the audit has not decided yet.
 */
export function pendingTypes(
  stats: Map<string, RawTypeStats>,
  vocab: EventTypesFile,
  audit: AuditFile | null,
  retryLow = false,
  provisional: ReadonlySet<string> = new Set(),
  reviewed: ReadonlySet<string> = reviewedRawTypes(),
): RawTypeStats[] {
  const ids = new Set(vocab.types.map((t) => t.id));
  // A person's review (ontology/event-types-reviewed.json) is never re-asked.
  const low = new Set((retryLow && audit ? audit.lowConfidence : []).filter((k) => !reviewed.has(k)));
  const decided = new Set((audit?.decisions ?? []).map((d) => d.raw));
  return [...stats.values()]
    .filter((s) => !ids.has(s.key) && (!Object.hasOwn(vocab.aliases, s.key) || low.has(s.key) || (provisional.has(s.key) && !decided.has(s.key))))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** The /v1/systemone request for one raw type. */
export function buildRequest(stats: RawTypeStats, vocab: EventTypesFile): Record<string, unknown> {
  const criteria: Record<string, string> = {};
  for (const t of vocab.types) criteria[t.id] = `${t.label.en}. ${t.definition}`;
  return {
    state: {
      'raw event type': stats.sample,
      'example events of this type': stats.examples.map((e) => `${e.title} (tracker: ${e.tracker})`),
    },
    questions: {
      typeId: {
        type: 'choice',
        instructions:
          'News trackers label each event with a free-text type. Which type of this fixed vocabulary best describes the events labelled with this raw type?',
        criteria,
      },
    },
  };
}

/** Reads the model's answer into a decision; throws on a malformed response. */
export function decide(
  stats: RawTypeStats,
  resp: unknown,
  vocab: EventTypesFile,
  model: string,
  now: Date,
  threshold = CONFIDENCE_THRESHOLD,
): Decision {
  const a = (resp as any)?.answers?.typeId;
  if (!a || typeof a.choice !== 'string' || typeof a.confidence !== 'number') {
    throw new Error(`malformed decider answer for "${stats.key}": ${JSON.stringify(resp).slice(0, 300)}`);
  }
  const ids = new Set(vocab.types.map((t) => t.id));
  const groupOf = new Map(vocab.types.map((t) => [t.id, t.group]));
  const probs = (a.probabilities ?? {}) as Record<string, number>;
  const known = Object.entries(probs).filter(([id, p]) => ids.has(id) && typeof p === 'number');
  const round = (x: number) => Math.round(x * 10_000) / 10_000;
  const top2 = [...known]
    .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
    .slice(0, 2)
    .map(([id, p]) => ({ id, p: round(p) }));
  const group = groupOf.get(a.choice);
  const groupP = group ? known.filter(([id]) => groupOf.get(id) === group).reduce((n, [, p]) => n + p, 0) : 0;
  let level: DecisionLevel = 'other';
  let typeId = OTHER_TYPE_ID;
  if (ids.has(a.choice) && a.confidence >= threshold) {
    level = 'type';
    typeId = a.choice;
  } else if (group && group !== OTHER_TYPE_ID && groupP >= threshold) {
    level = 'group';
    typeId = group;
  }
  return {
    raw: stats.key,
    count: stats.count,
    examples: stats.examples.map((e) => `${e.title} (${e.tracker})`),
    choice: a.choice,
    confidence: round(a.confidence),
    top2,
    groupP: round(groupP),
    level,
    accepted: level !== 'other',
    typeId,
    probabilities: Object.fromEntries(
      known
        .sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0]))
        .slice(0, 5)
        .map(([id, p]) => [id, round(p)]),
    ),
    model,
    decidedAt: now.toISOString(),
  };
}

const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => a.localeCompare(b)));

/** Applies a decision to the vocabulary and the audit (pure; returns new objects). */
export function applyDecision(
  vocab: EventTypesFile,
  audit: AuditFile,
  d: Decision,
  threshold = CONFIDENCE_THRESHOLD,
): { vocab: EventTypesFile; audit: AuditFile } {
  const nextVocab = { ...vocab, aliases: sortKeys({ ...vocab.aliases, [d.raw]: d.typeId }) };
  const decisions = [...audit.decisions.filter((x) => x.raw !== d.raw), d].sort((a, b) => a.raw.localeCompare(b.raw));
  return { vocab: nextVocab, audit: summarize({ ...audit, decisions }, nextVocab, threshold) };
}

export function summarize(audit: AuditFile, vocab: EventTypesFile, threshold = CONFIDENCE_THRESHOLD): AuditFile {
  const lowConfidence = audit.decisions.filter((d) => !d.accepted).map((d) => d.raw);
  return {
    ...audit,
    threshold,
    lowConfidence,
    summary: {
      rawTypes: Object.keys(vocab.aliases).length,
      accepted: audit.decisions.filter((d) => d.accepted).length,
      acceptedAsType: audit.decisions.filter((d) => d.accepted && d.level === 'type').length,
      acceptedAsGroup: audit.decisions.filter((d) => d.level === 'group').length,
      lowConfidence: lowConfidence.length,
      typeIds: new Set(Object.values(vocab.aliases)).size,
    },
  };
}

export function emptyAudit(): AuditFile {
  return {
    description:
      'How each alias in ontology/event-types.json was decided (ON-01). One decision-model choice per raw type: confidence >= threshold maps to the chosen type (level "type"); otherwise, if the chosen type\'s group holds >= threshold of the probability mass, to the group (level "group"); otherwise to "other", listed in lowConfidence with the top 2. Written by scripts/ontology/map-event-types.ts.',
    threshold: CONFIDENCE_THRESHOLD,
    model: null,
    summary: { rawTypes: 0, accepted: 0, acceptedAsType: 0, acceptedAsGroup: 0, lowConfidence: 0, typeIds: 0 },
    lowConfidence: [],
    decisions: [],
  };
}

function writeJsonIfChanged(file: string, value: unknown): boolean {
  const next = JSON.stringify(value, null, 2) + '\n';
  if (fs.existsSync(file) && fs.readFileSync(file, 'utf8') === next) return false;
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, next);
  fs.renameSync(tmp, file);
  return true;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function fetchModelInfo(base: string): Promise<ModelInfo> {
  const res = await fetch(`${base}/health`, { signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`decider /health answered ${res.status}`);
  const h = (await res.json()) as Record<string, unknown>;
  return {
    model: String(h.model ?? 'unknown'),
    checkpoint: typeof h.checkpoint === 'string' ? h.checkpoint : undefined,
    baseModel: typeof h.base_model === 'string' ? h.base_model : undefined,
    baseRevision: typeof h.base_revision === 'string' ? h.base_revision : undefined,
  };
}

/** POST with the shared server's retry policy: 503, 5xx, timeouts and network errors back off 5/10/20/40 s. */
async function ask(base: string, body: unknown): Promise<unknown> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt++) {
    try {
      const res = await fetch(`${base}/v1/systemone`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(300_000),
      });
      if (res.ok) return await res.json();
      lastErr = new Error(`decider answered ${res.status}: ${(await res.text()).slice(0, 200)}`);
      if (res.status < 500) throw lastErr;
    } catch (err) {
      lastErr = err;
      if (err instanceof Error && /answered 4\d\d/.test(err.message)) throw err;
    }
    if (attempt < BACKOFF_MS.length) await sleep(BACKOFF_MS[attempt]);
  }
  throw lastErr;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const retryLow = args.includes('--retry-low');
  const limitArg = args.indexOf('--limit');
  const limit = limitArg >= 0 ? Number(args[limitArg + 1]) : Infinity;
  const base = (process.env.DECIDER_URL || 'http://127.0.0.1:8011').replace(/\/$/, '');

  let vocab = EventTypesFileSchema.parse(readJson(VOCAB_PATH));
  let audit = readJson<AuditFile>(AUDIT_PATH) ?? emptyAudit();
  const stats = collectRawTypes(path.join(ROOT, 'trackers'));
  const provisional = new Set(Object.keys(readJson<{ entries?: Record<string, unknown> }>(PROVISIONAL_PATH)?.entries ?? {}));
  const pending = pendingTypes(stats, vocab, audit, retryLow, provisional).slice(0, limit);
  const events = [...stats.values()].reduce((n, s) => n + s.count, 0);
  console.log(`Raw types: ${stats.size} over ${events} events; aliases: ${Object.keys(vocab.aliases).length}; to ask: ${pending.length}`);
  if (dryRun) {
    for (const s of pending) console.log(`  ${String(s.count).padStart(5)}  ${s.key}`);
    return;
  }
  if (pending.length === 0) {
    const changed = writeJsonIfChanged(AUDIT_PATH, summarize(audit, vocab));
    console.log(`Nothing to ask; audit ${changed ? 'updated' : 'unchanged'}.`);
    return;
  }

  const info = await fetchModelInfo(base);
  audit = { ...audit, model: info };
  const modelTag = `${info.model}${info.baseRevision ? `@${info.baseRevision.slice(0, 12)}` : ''}`;
  let i = 0;
  for (const s of pending) {
    i++;
    const t0 = Date.now();
    const resp = await ask(base, buildRequest(s, vocab));
    const d = decide(s, resp, vocab, modelTag, new Date());
    ({ vocab, audit } = applyDecision(vocab, audit, d));
    writeJsonIfChanged(VOCAB_PATH, vocab);
    writeJsonIfChanged(AUDIT_PATH, audit);
    console.log(
      `[${i}/${pending.length}] ${s.key} (${s.count}) → ${d.typeId} [${d.level}] choice=${d.choice} conf=${d.confidence} groupP=${d.groupP} ${Date.now() - t0} ms`,
    );
  }
  const sm = audit.summary;
  console.log(
    `Done: ${sm.rawTypes} raw types → ${sm.typeIds} type ids; as type ${sm.acceptedAsType}, as group ${sm.acceptedAsGroup}, low confidence (→ other) ${sm.lowConfidence}.`,
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
