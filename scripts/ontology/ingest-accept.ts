#!/usr/bin/env tsx
/**
 * ingest-accept.ts — accept or reject the happening links the nightly and
 * hourly agents proposed (ontology plan ON-07, owner decision O5: automatic,
 * audited, no human review queue). Deterministic, offline, no model call.
 *
 *   npx tsx scripts/ontology/ingest-accept.ts --pipeline nightly                    proposals vs HEAD, all trackers
 *   npx tsx scripts/ontology/ingest-accept.ts --pipeline hourly-scan --tracker <slug>
 *   options: --base <ref> (default HEAD), --dry-run, --now <ISO>
 *
 * A proposal is an event whose `happening` differs from the base ref: an
 * event the run added with the field, or an existing one it set the field
 * on. The id must be one the ingest context (ingest-context.ts) listed:
 * a happening of ontology/happenings/, an id other events already carry, or
 * the id the context gave a neighbour event that is in no happening yet
 * (`happeningId(date, tracker/id)` of ON-06, so the weekly rebuild keeps it).
 *
 * The rule (two signals, as in ON-06 §6.3): the model saying "same fact" is
 * one; the other is ON-06's candidate signal — the event and a member of the
 * target cite the same article (articleKey, roundups excluded) within
 * WINDOW_DAYS. Titles need not agree: that is the gap ON-06 could not close
 * on its own (single-signal pairs, plan §6.3). Without an article in common
 * the texts have to agree (`textAgreement` >= LINK_MIN_TEXT, 2026-12-22):
 * two newsrooms cover one fact, and the two links rejected for lacking an
 * article until then were right. Rejected as well: an id that
 * names nothing, a target that already has an event of this tracker, a span
 * over WINDOW_DAYS, a pair rejected in ontology/happenings/overrides.json.
 *
 * Every proposal then leaves the event file (spliced, lib/strip-happening.ts),
 * accepted or not: event files carry no derived ids since 2026-12-20. Every
 * decision goes to ontology/ingest-audit/{YYYY-MM}/{stamp}-{scope}.json
 * (ingest-audit.ts), the only record an accepted link needs: ingest-graph.ts
 * groups the pair into ontology/happenings/ before the data commit, and
 * build-happenings.ts at the weekly refresh.
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HAPPENING_ID_RE, type Happening } from '../../src/lib/ontology/schemas';
import { parseLocated, prop, removeProp, replaceValue, appendProp, spliceOrStringify, type JsonNode, type TextEdit } from '../lib/json-splice';
import { stripFiles } from './lib/strip-happening';
import { changedEventFiles, eventsOfFile, readAtRef, EVENT_FILE, GitError } from '../lib/new-events';
import { loadCorpus } from './lib/corpus';
import { candidatePairs, happeningId, keyOf, LINK_MIN_TEXT, MAX_EVENTS_PER_ARTICLE, textAgreement, WINDOW_DAYS, type HpEvent, type PairSignals } from './lib/happenings';
import { auditPath, formatAudit, type IngestDecision } from './ingest-audit';
import { loadHappenings } from './sample-happenings';

export interface Proposal {
  key: string;
  tracker: string;
  id: string;
  date: string | null;
  title: string;
  proposed: string;
  file: string;
  /** The field's value at the base ref, if the event had one. */
  base?: string;
}

export interface DecideInput {
  /** The whole corpus as it is now, proposals included. */
  events: HpEvent[];
  happenings: Happening[];
  /** Sorted "a|b" pair keys rejected in ontology/happenings/overrides.json. */
  rejected?: Set<string>;
  /** Draft trackers (not in the corpus, never in a happening). */
  drafts?: Set<string>;
}

export const METHOD =
  `A proposed happening id is accepted when it names a happening of ontology/happenings/, an id other events already carry, or the id the ingest context gave one event (happeningId of ON-06), ` +
  `and the event shares an article (articleKey; articles cited by more than ${MAX_EVENTS_PER_ARTICLE} events are roundups) with one of those events within ${WINDOW_DAYS} days: ` +
  `the model is one signal, the shared article the other (plan §6.3). Without a shared article, each title must be told by the other event's text (textAgreement >= ${LINK_MIN_TEXT}). ` +
  'Rejected otherwise, and when the target already has an event of the same tracker, the span exceeds the window or ontology/happenings/overrides.json rejects the pair. ' +
  'A rejected proposal loses the field. build-happenings.ts confirms the accepted pairs at the weekly refresh.';

const dayNum = (d: string): number => Math.round(Date.parse(`${d}T00:00:00Z`) / 864e5);
const idDate = (id: string): string => `${id.slice(3, 7)}-${id.slice(7, 9)}-${id.slice(9, 11)}`;

export function decideLinks(proposals: Proposal[], input: DecideInput): IngestDecision[] {
  const byKey = new Map(input.events.map((e) => [keyOf(e), e]));
  const pairs = new Map<string, PairSignals>(candidatePairs(input.events).map((p) => [`${p.a}|${p.b}`, p]));
  const files = new Map(input.happenings.map((h) => [h.id, h]));
  const carried = new Map<string, string[]>();
  for (const e of input.events) if (e.happening) carried.set(e.happening, [...(carried.get(e.happening) ?? []), keyOf(e)]);
  const minted = new Map<string, string>();
  for (const e of input.events) if (e.date && !e.happening) minted.set(happeningId(e.date, keyOf(e)), keyOf(e));
  const rejected = input.rejected ?? new Set<string>();

  return proposals.map((p): IngestDecision => {
    const base = { event: p.key, date: p.date, title: p.title, proposed: p.proposed };
    const reject = (rule: IngestDecision['rule'], reason: string, target: IngestDecision['target'] = null, withKeys: string[] = []): IngestDecision => ({
      ...base, outcome: 'rejected', rule, target, with: withKeys, articles: [], reason,
    });
    if (!HAPPENING_ID_RE.test(p.proposed)) return reject('malformed-id', 'not an id of the form hp_YYYYMMDD_hash6');
    if (input.drafts?.has(p.tracker)) return reject('unknown-happening', 'draft trackers are not part of happenings');
    if (!p.date) return reject('no-date', 'the event has no day-precise date, so no window can be checked');

    const fromFile = files.get(p.proposed)?.members.map((m) => `${m.tracker}/${m.event}`) ?? [];
    const fromCarried = carried.get(p.proposed) ?? [];
    const fromContext = minted.get(p.proposed);
    const members = [...new Set([...fromFile, ...fromCarried, ...(fromContext ? [fromContext] : [])])].filter((k) => k !== p.key).sort();
    const target: IngestDecision['target'] = fromFile.length ? 'happening' : fromCarried.some((k) => k !== p.key) ? 'carried' : fromContext ? 'context-id' : null;
    if (!members.length || !target) return reject('unknown-happening', 'no happening, carried id or context id matches; ids must be copied from the ingest context');

    const memberTrackers = members.map((k) => k.split('/')[0]);
    if (memberTrackers.includes(p.tracker)) return reject('tracker-already-member', `${members.find((k) => k.startsWith(`${p.tracker}/`))} already holds this happening for the tracker`, target, members);

    const memberDates = members.map((k) => byKey.get(k)?.date ?? files.get(p.proposed)?.members.find((m) => `${m.tracker}/${m.event}` === k)?.date ?? idDate(p.proposed));
    const days = [p.date, ...memberDates].map(dayNum);
    const span = Math.max(...days) - Math.min(...days);
    if (span > WINDOW_DAYS) return reject('outside-window', `the happening would span ${span} days (at most ${WINDOW_DAYS})`, target, members);

    const signals: PairSignals[] = [];
    let overridden = false;
    for (const m of members) {
      const k = [p.key, m].sort().join('|');
      const pair = pairs.get(k);
      if (!pair) continue;
      if (rejected.has(k)) { overridden = true; continue; }
      signals.push(pair);
    }
    if (!signals.length) {
      if (overridden || members.some((m) => rejected.has([p.key, m].sort().join('|')))) return reject('rejected-override', 'ontology/happenings/overrides.json rejects this pair', target, members);
      const self = byKey.get(p.key);
      const best = members
        .flatMap((m) => { const e = byKey.get(m); return self && e ? [{ key: m, text: textAgreement(self, e) }] : []; })
        .sort((x, y) => y.text - x.text || x.key.localeCompare(y.key))[0];
      if (best && best.text >= LINK_MIN_TEXT) {
        return { ...base, outcome: 'accepted', rule: 'texts-agree', target, with: [best.key], articles: [], reason: `no article in common; ${Math.round(best.text * 100)} % of the two titles is told by the other event (${best.key})` };
      }
      return reject('no-shared-article', `cites no article any member cites within ${WINDOW_DAYS} days (roundups excluded), and the texts do not agree${best ? ` (${Math.round(best.text * 100)} %)` : ''}`, target, members);
    }
    const articles = [...new Set(signals.flatMap((s) => s.articles))].sort();
    return {
      ...base,
      outcome: 'accepted',
      rule: 'candidate-pair',
      target,
      with: members,
      articles,
      reason: `same article as ${signals.map((s) => (s.a === p.key ? s.b : s.a)).join(', ')} within ${Math.max(...signals.map((s) => s.days))} days`,
    };
  });
}

/** The event objects of a partition (array) or a timeline (eras), as nodes and as values. */
function eventNodes(root: JsonNode, parsed: unknown, partition: boolean): { node: JsonNode; obj: Record<string, unknown> }[] {
  const out: { node: JsonNode; obj: Record<string, unknown> }[] = [];
  if (root.kind !== 'array' || !Array.isArray(parsed)) return out;
  if (partition) {
    root.items.forEach((n, i) => { if (n.kind === 'object') out.push({ node: n, obj: parsed[i] as Record<string, unknown> }); });
    return out;
  }
  root.items.forEach((era, i) => {
    const evs = prop(era, 'events')?.value;
    const vals = (parsed[i] as { events?: unknown[] })?.events;
    if (evs?.kind === 'array' && Array.isArray(vals)) evs.items.forEach((n, j) => { if (n.kind === 'object') out.push({ node: n, obj: vals[j] as Record<string, unknown> }); });
  });
  return out;
}

/** Set or remove `happening` on the named events of one file (id → value, undefined = remove). */
export function setHappeningFields(text: string, partition: boolean, changes: Map<string, string | undefined>): string {
  const root = parseLocated(text);
  const expected = JSON.parse(text);
  const edits: TextEdit[] = [];
  for (const { node, obj } of eventNodes(root, expected, partition)) {
    const id = typeof obj?.id === 'string' ? obj.id : null;
    if (!id || !changes.has(id)) continue;
    const want = changes.get(id);
    const have = obj.happening;
    if (want === have) continue;
    if (want === undefined) {
      const e = removeProp(text, node, 'happening');
      if (e) edits.push(e);
      delete obj.happening;
    } else {
      edits.push(have === undefined ? appendProp(text, node, 'happening', want) : replaceValue(node, 'happening', want)!);
      obj.happening = want;
    }
  }
  return edits.length ? spliceOrStringify(text, edits, expected).text : text;
}

/** Proposals: events of changed files whose `happening` differs from the base ref. */
export function findProposals(root: string, base: string, tracker?: string): Proposal[] {
  const out: Proposal[] = [];
  for (const file of changedEventFiles(root, base)) {
    const m = file.match(EVENT_FILE)!;
    if (tracker && m[1] !== tracker) continue;
    let current;
    try { current = eventsOfFile(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), file); } catch { continue; } // the JSON gate reports it
    const before = new Map<string, unknown>();
    const baseText = readAtRef(root, base, file);
    if (baseText) {
      try { for (const r of eventsOfFile(JSON.parse(baseText), file)) before.set(String(r.event.id), r.event.happening); } catch { /* unparseable base: everything is new */ }
    }
    for (const r of current) {
      const v = r.event.happening;
      if (v === undefined || v === before.get(String(r.event.id))) continue;
      const prev = before.get(String(r.event.id));
      out.push({
        key: `${m[1]}/${String(r.event.id)}`,
        tracker: m[1],
        id: String(r.event.id),
        date: null,
        title: typeof r.event.title === 'string' ? r.event.title : '',
        proposed: typeof v === 'string' ? v : JSON.stringify(v),
        file,
        ...(typeof prev === 'string' ? { base: prev } : {}),
      });
    }
  }
  return out;
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

export interface AcceptRun {
  decisions: IngestDecision[];
  auditFile: string | null;
  filesChanged: string[];
}

export function runAccept(opts: { root: string; base: string; tracker?: string; pipeline: string; now: Date; dryRun?: boolean }): AcceptRun {
  const { root } = opts;
  const proposals = findProposals(root, opts.base, opts.tracker);
  if (!proposals.length) return { decisions: [], auditFile: null, filesChanged: [] };

  const corpus = loadCorpus({ root });
  const events: HpEvent[] = [];
  const seen = new Set<string>();
  for (const e of corpus.events) {
    const k = keyOf(e);
    if (seen.has(k)) continue;
    seen.add(k);
    events.push({ tracker: e.tracker, id: e.id, date: e.date, title: e.title, detail: e.detail, sources: e.sources as HpEvent['sources'], ...(e.happening ? { happening: e.happening } : {}) });
  }
  const dates = new Map(events.map((e) => [keyOf(e), e.date]));
  for (const p of proposals) p.date = dates.get(p.key) ?? null;
  const drafts = new Set(proposals.map((p) => p.tracker).filter((t) => !corpus.trackers.has(t)));
  const hpDir = path.join(root, 'ontology', 'happenings');
  const happenings = fs.existsSync(hpDir) ? loadHappenings(hpDir) : [];
  let rejected = new Set<string>();
  try {
    const o = JSON.parse(fs.readFileSync(path.join(hpDir, 'overrides.json'), 'utf8')) as { reject?: { a: string; b: string }[] };
    rejected = new Set((o.reject ?? []).map((r) => [r.a, r.b].sort().join('|')));
  } catch { /* no overrides */ }

  const decisions = decideLinks(proposals, { events, happenings, rejected, drafts });

  // Every proposal leaves the event file, accepted or not: membership is
  // derived data and lives in ontology/happenings/ only. An accepted link
  // is kept by its audit record (below): ingest-graph.ts groups the pair at
  // write time and build-happenings.ts at the weekly rebuild.
  const only = new Map<string, Set<string>>();
  for (const p of proposals) only.set(p.file, new Set([...(only.get(p.file) ?? []), p.id]));
  const strip = stripFiles(root, [...only.keys()], { dryRun: opts.dryRun, only });
  const filesChanged = strip.english;

  const scope = opts.tracker ?? opts.pipeline;
  const file = auditPath(root, opts.now, scope.replace(/[^a-z0-9-]/g, '-'));
  if (!opts.dryRun) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, formatAudit({ version: 1, pipeline: opts.pipeline, at: opts.now.toISOString(), scope, method: METHOD, decisions }));
  }
  return { decisions, auditFile: path.relative(root, file), filesChanged };
}

export function main(argv: string[], log: (s: string) => void = console.log, root = process.cwd()): number {
  const now = argValue(argv, '--now') ? new Date(argValue(argv, '--now')!) : new Date();
  let run: AcceptRun;
  try {
    run = runAccept({
      root,
      base: argValue(argv, '--base') ?? 'HEAD',
      tracker: argValue(argv, '--tracker'),
      pipeline: argValue(argv, '--pipeline') ?? 'manual',
      now,
      dryRun: argv.includes('--dry-run'),
    });
  } catch (e) {
    if (e instanceof GitError) { log(`[ingest-accept] ERROR: ${e.message}`); return 2; }
    throw e;
  }
  const dry = argv.includes('--dry-run');
  const acc = run.decisions.filter((d) => d.outcome === 'accepted').length;
  log(`[ingest-accept] ${run.decisions.length} happening links proposed: ${acc} accepted, ${run.decisions.length - acc} rejected${run.auditFile ? `; audit ${dry ? '(not written) ' : ''}${run.auditFile}` : ''}`);
  for (const d of run.decisions) log(`  ${d.outcome === 'accepted' ? 'accept' : 'reject'}  ${d.event} -> ${d.proposed}  [${d.rule}] ${d.reason}`);
  if (run.filesChanged.length) log(`[ingest-accept] ${dry ? 'would remove' : 'removed'} the proposed ids from ${run.filesChanged.length} event files (decisions kept in the audit): ${run.filesChanged.join(', ')}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
