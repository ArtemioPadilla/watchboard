#!/usr/bin/env tsx
/**
 * pulse-node.ts — the activity pulse and the adaptive cadence, wired to the
 * repository (rules in scripts/self-heal/pulse.ts).
 *
 *   decide  --scheduled "<slugs>" --out <decision.json> [--summary <file>] [--max N] [--now ISO] [--context-only]
 *       Nightly resolve (update-data.yml). Reads every tracker, the event
 *       partitions of the last PULSE_WINDOW_DAYS, the light-scan triage log
 *       (public/_hourly/, pulled read-only from the state branch), the
 *       digests, the entity anchors and the state catalog; writes the
 *       decision and prints the pulled-forward slugs, space-separated, on
 *       stdout (everything else goes to stderr). --max defaults to the env
 *       PULSE_MAX_PER_NIGHT, then PULSE_MAX_PER_NIGHT_DEFAULT. --context-only
 *       (manual runs) pulls nothing and marks the decision so the cadence
 *       ignores it; the prompts still get the headlines.
 *
 *   prompt  --decision <decision.json> --slug <slug> --out <file>
 *       Nightly update job: the present-day paragraph of a country tracker,
 *       why the run happened and, when its subject is in the news, the
 *       triggering events with their sources (never empty, so
 *       set-output-file.sh can take it).
 *
 *   alert   --decision <decision.json> [--final "<slugs after the quota guard>"]
 *       The private ops chat's line for the night (empty when nothing was pulled).
 *
 *   cadence [--decision <decision.json>] [--artifacts /tmp/artifacts] [--state public/_metrics/cadence.json]
 *           [--audit public/_metrics/pulse.json] [--summary <file>] [--now ISO]
 *       Nightly finalize, in place of the old inline "adaptive frequency"
 *       script: updates each visited tracker's `consecutiveQuietRuns` as
 *       before, moves every tracker's cadence step (pulse.ts nextStep), and
 *       writes cadence.json (state + change log) and pulse.json (the
 *       night's decisions). Both files have this one writer.
 *
 *   replay  --from YYYY-MM-DD --to YYYY-MM-DD [--triage-dir <dir>] [--hour 14] [--follow a,b,c]
 *           [--chain] [--no-fanout] [--max N] [--prompt-for <slug>]
 *       What the pulse would have decided each night, with lastRun and the
 *       step read from git history at that time. Without --chain each night
 *       is judged on the real history alone; with it, a tracker the replay
 *       pulled counts as visited on the following nights (the cooldown then
 *       applies). --follow simulates the cadence of a few trackers.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadEntityAnchors, type EntityAnchors } from '../lib/entity-anchors-node';
import { lastNightlyRun, nightlyRunsBySlug } from '../lib/nightly-clock';
import { countryFanout } from '../../src/lib/keyword-match';
import { buildCountryMatcher, countryTrackers, type StateEntity } from './country-trackers';
import { loadStates } from './states';
import {
  CADENCE_CHANGES_MAX,
  PULSE_CONTEXT_DAYS,
  PULSE_COOLDOWN_DAYS,
  PULSE_MAX_PER_NIGHT_DEFAULT,
  PULSE_WINDOW_DAYS,
  computeSignals,
  countryCoverageParagraph,
  currentStep,
  decidePulse,
  escalationOf,
  nextStep,
  promptLine,
  windowStart,
  type CadenceFile,
  type PulseDecision,
  type PulseDigest,
  type PulseEvent,
  type PulseTracker,
  type PulseTriageEntry,
} from './pulse';

/** The repository the CLI works on: the current directory, as for every workflow step. */
export const ROOT = process.cwd();
export const CADENCE_FILE = join('public', '_metrics', 'cadence.json');
export const PULSE_AUDIT_FILE = join('public', '_metrics', 'pulse.json');
/** Nights kept in pulse.json. */
export const PULSE_AUDIT_NIGHTS = 60;

function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

export interface LoadedTracker extends PulseTracker {
  quietRuns?: number;
}

export function loadTrackers(root: string = ROOT): LoadedTracker[] {
  const dir = join(root, 'trackers');
  const nightlyRuns = nightlyRunsBySlug(join(root, 'public', '_metrics', 'runs'));
  const out: LoadedTracker[] = [];
  for (const slug of existsSync(dir) ? readdirSync(dir).sort() : []) {
    const cfg = readJson<PulseTracker & { domain?: string }>(join(dir, slug, 'tracker.json'));
    if (!cfg) continue;
    const log = readJson<{ lastRun?: string; lastNightlyRun?: string; consecutiveQuietRuns?: number }>(join(dir, slug, 'data', 'update-log.json'));
    // The nightly clock, not update-log `lastRun`: the heavy scan stamps
    // lastRun on every breaking update, so the cooldown held exactly the
    // trackers in the news (taiwan-conflict: last nightly 2026-11-24, "last
    // run 0.9 d ago", held; round-3 data audit, finding 1).
    out.push({ ...cfg, slug, lastRun: lastNightlyRun(log, nightlyRuns.get(slug)), quietRuns: log?.consecutiveQuietRuns });
  }
  return out;
}

/** Events of every non-draft tracker filed between `from` and `to` (YYYY-MM-DD, inclusive). */
export function loadEvents(trackers: readonly PulseTracker[], from: string, to: string, root: string = ROOT): PulseEvent[] {
  const out: PulseEvent[] = [];
  for (const t of trackers) {
    if (t.status === 'draft') continue;
    const dir = join(root, 'trackers', t.slug, 'data', 'events');
    if (!existsSync(dir)) continue;
    for (const f of readdirSync(dir)) {
      const date = f.replace(/\.json$/, '');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
      const list = readJson<Array<{ id?: string; title?: string; type?: string; sources?: Array<{ name?: string; url?: string }> }>>(join(dir, f));
      if (!Array.isArray(list)) continue;
      for (const e of list) {
        if (!e?.title) continue;
        const src = Array.isArray(e.sources) ? e.sources.find((x) => typeof x?.url === 'string' && /^https?:\/\//.test(x.url)) : undefined;
        out.push({
          slug: t.slug,
          date,
          id: String(e.id ?? e.title),
          title: e.title,
          ...(typeof e.type === 'string' ? { type: e.type } : {}),
          ...(src?.url ? { url: src.url } : {}),
          ...(src?.name ? { source: src.name } : {}),
        });
      }
    }
  }
  return out;
}

export function loadDigests(trackers: readonly PulseTracker[], root: string = ROOT): PulseDigest[] {
  const out: PulseDigest[] = [];
  for (const t of trackers) {
    const list = readJson<Array<{ date?: string; title?: string; source?: string }>>(join(root, 'trackers', t.slug, 'data', 'digests.json'));
    if (!Array.isArray(list)) continue;
    for (const d of list) if (d?.date && d.source) out.push({ slug: t.slug, date: d.date, title: d.title ?? '', source: d.source });
  }
  return out;
}

/** Light-scan entries from triage-log.json and its weekly partitions in `dir`. */
export function loadTriage(dir: string, log: (m: string) => void = console.error): PulseTriageEntry[] {
  if (!existsSync(dir)) {
    log(`::warning::activity pulse: ${dir} not found — no light-scan signal tonight`);
    return [];
  }
  const files = readdirSync(dir).filter((f) => /^triage-log(-\d{4}-W\d{2})?\.json$/.test(f));
  if (!files.length) log(`::warning::activity pulse: no triage log in ${dir} — no light-scan signal tonight`);
  const out: PulseTriageEntry[] = [];
  for (const f of files) {
    const j = readJson<{ entries?: PulseTriageEntry[] } | PulseTriageEntry[]>(join(dir, f));
    const entries = Array.isArray(j) ? j : j?.entries;
    if (Array.isArray(entries)) for (const e of entries) if (e?.scanType === 'light') out.push(e);
  }
  return out;
}

export interface World {
  trackers: LoadedTracker[];
  states: StateEntity[];
  anchors: EntityAnchors;
  countryTrackerOf: Map<string, string>;
  countriesIn: (title: string) => string[];
}

export function loadWorld(root: string = ROOT, log: (m: string) => void = console.error): World {
  const trackers = loadTrackers(root);
  const states = loadStates(root, log);
  const countryTrackerOf = countryTrackers(trackers, states);
  const countriesIn = buildCountryMatcher(states, new Set(countryTrackerOf.keys()));
  const anchors = loadEntityAnchors(
    trackers.map((t) => ({ slug: t.slug, status: t.status, domain: (t as { domain?: string }).domain })),
    root,
    log,
  );
  return { trackers, states, anchors, countryTrackerOf, countriesIn };
}

export function decideFromWorld(
  world: World,
  opts: {
    now: Date;
    scheduled: Set<string>;
    cap: number;
    events: PulseEvent[];
    triage: PulseTriageEntry[];
    digests: PulseDigest[];
    trackers?: PulseTracker[];
    recentPulls?: ReadonlyMap<string, number>;
  },
): PulseDecision {
  const trackers = opts.trackers ?? world.trackers;
  const signals = computeSignals({
    trackers,
    events: opts.events,
    triage: opts.triage,
    digests: opts.digests,
    countryTrackerOf: world.countryTrackerOf,
    countriesIn: world.countriesIn,
    anchorTrackers: world.anchors.trackersOf,
    entitiesIn: (title) => world.anchors.mentions(title).map((m) => m.id),
    entityLabel: (id) => world.anchors.labels.get(id) ?? id,
    now: opts.now,
  });
  return decidePulse({ trackers, signals, scheduled: opts.scheduled, now: opts.now, cap: opts.cap, recentPulls: opts.recentPulls });
}

const SUMMARY_ROWS_MAX = 40;
const md = (s: string): string => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();

export function summaryMarkdown(d: PulseDecision): string {
  const lines = [
    '### Activity pulse',
    '',
    `Window ${d.windowDays} days · due at score ≥ ${d.thresholds.due} (cooldown ${d.thresholds.cooldownDays} d) · shrink at ≥ ${d.thresholds.shrink} · cap ${d.cap} · ${d.scheduled} tracker(s) already due by cadence`,
    '',
  ];
  if (!d.entries.length) return [...lines, 'No tracker outside tonight\'s cadence list had enough signal.', ''].join('\n');
  lines.push('| tracker | action | score | last run | why | first headline |', '|---|---|---:|---:|---|---|');
  for (const e of d.entries.slice(0, SUMMARY_ROWS_MAX)) {
    const h = e.headlines[0];
    lines.push(
      `| ${e.slug} | ${e.action} | ${e.score} | ${e.daysSinceRun === null ? 'never' : `${e.daysSinceRun} d`} | ${md(e.reason)} | ${h ? md(h.title.slice(0, 140)) + (h.from ? ` (${h.from})` : '') : ''} |`,
    );
  }
  if (d.entries.length > SUMMARY_ROWS_MAX) lines.push('', `… and ${d.entries.length - SUMMARY_ROWS_MAX} more (shrink only) in the decision artifact.`);
  return [...lines, ''].join('\n');
}

/**
 * The private ops chat's line for a night the pulse acted: what it pulled
 * forward, what the quota guard then dropped, and how many it held back.
 * Empty when it pulled nothing (nothing to say).
 */
export function alertText(d: PulseDecision | null, finalSlugs: readonly string[] | null): string {
  if (!d || !d.due.length) return '';
  const byslug = new Map(d.entries.map((e) => [e.slug, e]));
  const ran = finalSlugs ? d.due.filter((s) => finalSlugs.includes(s)) : d.due;
  const dropped = finalSlugs ? d.due.filter((s) => !finalSlugs.includes(s)) : [];
  const held = d.entries.filter((e) => e.action === 'held' && /over the nightly cap/.test(e.reason)).length;
  const lines = [`🫀 Activity pulse: ${d.due.length} tracker(s) pulled forward tonight (cap ${d.cap}).`];
  for (const slug of d.due) {
    const e = byslug.get(slug);
    const h = e?.headlines[0];
    lines.push(`• ${slug} (score ${e?.score ?? '?'}, last run ${e?.daysSinceRun ?? '?'} d ago)${h ? `: ${h.title.replace(/\s+/g, ' ').trim()}` : ''}`);
  }
  if (dropped.length) lines.push(`Dropped by the quota guard: ${dropped.join(', ')} (their cadence still shrinks).`);
  if (!ran.length && finalSlugs) lines.push('None of them runs tonight.');
  if (held) lines.push(`${held} more held back by the cap (cadence shrinks one step instead).`);
  return lines.join('\n');
}

function arg(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
}

export function capFrom(raw: string | undefined, log: (m: string) => void = console.error): number {
  if (raw === undefined || raw.trim() === '') return PULSE_MAX_PER_NIGHT_DEFAULT;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 50) {
    log(`::warning::PULSE_MAX_PER_NIGHT="${raw}" is not an integer between 0 and 50 — using ${PULSE_MAX_PER_NIGHT_DEFAULT}`);
    return PULSE_MAX_PER_NIGHT_DEFAULT;
  }
  return n;
}

/**
 * The prompt's pulse section for one tracker: the present-day paragraph for
 * a country tracker, then why it runs and what triggered it. Never empty.
 */
export function promptContext(decision: PulseDecision | null, slug: string, root: string = ROOT): string {
  const parts: string[] = [];
  const trackers = loadTrackers(root);
  const states = loadStates(root, () => {});
  const iso = [...countryTrackers(trackers, states)].find(([, s]) => s === slug)?.[0];
  if (iso) {
    const st = states.find((x) => x.iso2 === iso);
    parts.push(countryCoverageParagraph(st?.labels.en ?? slug));
  }
  parts.push(promptLine(decision, slug));
  return parts.join('\n\n') + '\n';
}

// ── decide ────────────────────────────────────────────────────────────────

export function cmdDecide(argv: string[], root: string = ROOT): string[] {
  const now = arg(argv, '--now') ? new Date(arg(argv, '--now')!) : new Date();
  const scheduled = new Set((arg(argv, '--scheduled') ?? '').split(/[\s,]+/).filter(Boolean));
  const contextOnly = argv.includes('--context-only');
  const cap = contextOnly ? 0 : capFrom(arg(argv, '--max') ?? process.env.PULSE_MAX_PER_NIGHT);
  const out = arg(argv, '--out') ?? '/tmp/pulse/decision.json';
  const world = loadWorld(root);
  // The signal reads PULSE_WINDOW_DAYS; the prompt context looks back further.
  const from = windowStart(now, Math.max(PULSE_WINDOW_DAYS, PULSE_CONTEXT_DAYS));
  const to = now.toISOString().slice(0, 10);
  const decision = decideFromWorld(world, {
    now,
    scheduled,
    cap,
    events: loadEvents(world.trackers, from, to, root),
    triage: loadTriage(arg(argv, '--triage-dir') ?? join(root, 'public', '_hourly')),
    digests: loadDigests(world.trackers, root),
    recentPulls: recentPulls(readJson<PulseAuditFile>(join(root, PULSE_AUDIT_FILE)), now),
  });
  if (contextOnly) decision.contextOnly = true;
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(decision, null, 2) + '\n');
  const summary = arg(argv, '--summary');
  if (summary) appendFileSync(summary, summaryMarkdown(decision) + '\n');
  for (const e of decision.entries) console.error(`[pulse] ${e.action} ${e.slug} (score ${e.score}): ${e.reason}`);
  console.error(`[pulse] ${decision.due.length} pulled forward (cap ${cap}), ${decision.entries.filter((e) => e.action === 'held').length} held, ${decision.entries.filter((e) => e.action === 'shrink').length} shrink`);
  return decision.due;
}

// ── cadence (finalize) ────────────────────────────────────────────────────

export interface PulseAuditFile {
  version: 1;
  nights: Array<Omit<PulseDecision, 'version'> & { ran?: string[] }>;
}

/** Nights in the last PULSE_COOLDOWN_DAYS on which the pulse pulled each tracker and it ran. */
export function recentPulls(audit: PulseAuditFile | null, now: Date): Map<string, number> {
  const out = new Map<string, number>();
  const from = now.getTime() - PULSE_COOLDOWN_DAYS * 86_400_000;
  for (const n of audit?.version === 1 && Array.isArray(audit.nights) ? audit.nights : []) {
    const at = Date.parse(n?.at ?? '');
    if (Number.isNaN(at) || at < from || at > now.getTime() || n.contextOnly) continue;
    for (const slug of Array.isArray(n.ran) ? n.ran : []) out.set(slug, (out.get(slug) ?? 0) + 1);
  }
  return out;
}

export function emptyCadence(now: Date): CadenceFile {
  return { version: 1, updatedAt: now.toISOString(), trackers: {}, changes: [] };
}

/**
 * Events another pipeline filed for a tracker: one ISO time per breaking
 * digest (the heavy scan's act job, local-hourly) that recorded events.
 * Pure; reads a parsed digests.json.
 */
export function otherPipelineEventTimes(digests: unknown): string[] {
  if (!Array.isArray(digests)) return [];
  const out: string[] = [];
  for (const d of digests as Array<Record<string, unknown>>) {
    if (!d || typeof d !== 'object') continue;
    const prov = (d.provenance ?? {}) as { pipeline?: unknown; generatedAt?: unknown };
    const breaking = d.source === 'breaking' || prov.pipeline === 'hourly-scan' || prov.pipeline === 'local-hourly';
    if (!breaking) continue;
    const ids = Array.isArray(d.eventIds) ? d.eventIds.length : 0;
    const sections = Array.isArray(d.sectionsUpdated) ? (d.sectionsUpdated as unknown[]) : [];
    if (ids === 0 && !sections.includes('events')) continue;
    const at = typeof prov.generatedAt === 'string' && !Number.isNaN(Date.parse(prov.generatedAt))
      ? prov.generatedAt
      : typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? `${d.date}T12:00:00.000Z` : null;
    if (at) out.push(new Date(at).toISOString());
  }
  return out;
}

/** How far back an unvisited tracker's events from other pipelines count each night (one cadence pass a day). */
export const OTHER_EVENTS_UNVISITED_HOURS = 24;

/**
 * Updates `consecutiveQuietRuns` of the visited trackers and moves every
 * tracker's cadence step. Returns the files' new contents; writes nothing.
 *
 * A visit is quiet only when the nightly changed no section beyond meta
 * (more than the policy's quietThreshold) AND no other pipeline filed an
 * event for the tracker since its previous nightly run (`otherEvents`,
 * `previousNightly`). Until 2026-12-20 the heavy scan filing the news first
 * made the nightly's visit look quiet: iran-conflict went to 7 days with 13
 * breaking updates in 14 days, taiwan-conflict and nato-airspace-incursions
 * to 30 (round-3 data audit #2). An unvisited tracker that got such events in
 * the last OTHER_EVENTS_UNVISITED_HOURS moves one step down.
 */
export function cadencePass(input: {
  trackers: readonly LoadedTracker[];
  /** slug → update-log.json content after tonight's artifacts were applied. */
  logs: Map<string, Record<string, unknown>>;
  visited: ReadonlySet<string>;
  decision: PulseDecision | null;
  cadence: CadenceFile | null;
  now: Date;
  /** slug → times of events other pipelines filed (otherPipelineEventTimes). */
  otherEvents?: ReadonlyMap<string, readonly string[]>;
  /** slug → the tracker's nightly run before tonight's. Unknown: now − its interval. */
  previousNightly?: ReadonlyMap<string, string>;
}): { cadence: CadenceFile; logs: Map<string, Record<string, unknown>>; lines: string[] } {
  const { now } = input;
  const othersSince = (slug: string, since: number): number =>
    (input.otherEvents?.get(slug) ?? []).filter((t) => {
      const ms = Date.parse(t);
      return ms > since && ms <= now.getTime();
    }).length;
  const cad: CadenceFile = input.cadence?.version === 1 ? structuredClone(input.cadence) : emptyCadence(now);
  // A manual run's decision only feeds prompts: it moves no cadence (a thaw
  // or catch-up dispatched several times a day must not shrink several steps).
  const pulseEntries = input.decision?.contextOnly ? [] : (input.decision?.entries ?? []);
  const action = new Map(pulseEntries.map((e) => [e.slug, e.action]));
  const reasonOf = new Map(pulseEntries.map((e) => [e.slug, e.reason]));
  const lines: string[] = [];
  const outLogs = new Map<string, Record<string, unknown>>();
  const changes: CadenceFile['changes'] = [];

  for (const t of input.trackers) {
    const esc = escalationOf(t);
    const log = input.logs.get(t.slug);
    const quietBefore = typeof log?.consecutiveQuietRuns === 'number' ? (log.consecutiveQuietRuns as number) : (t.quietRuns ?? 0);
    const prevStep = esc ? currentStep(esc, cad.trackers[t.slug], quietBefore) : 0;
    const visited = input.visited.has(t.slug);
    // Events other pipelines filed: since the previous nightly run for a
    // visit, in the last day for a tracker not visited tonight.
    const prevNightly = Date.parse(input.previousNightly?.get(t.slug) ?? '');
    const intervalDays = esc ? esc[prevStep] : (t.ai?.updateIntervalDays ?? 1);
    const since = visited
      ? (Number.isNaN(prevNightly) ? now.getTime() - intervalDays * 86_400_000 : prevNightly)
      : now.getTime() - OTHER_EVENTS_UNVISITED_HOURS * 3_600_000;
    const others = othersSince(t.slug, since);
    let productive: boolean | undefined;
    let ownNews = false;
    if (visited && log) {
      const threshold = t.ai?.updatePolicy?.quietThreshold ?? 0;
      const sections = (log.sections ?? {}) as Record<string, unknown>;
      const updated = Object.entries(sections).filter(([k, v]) => {
        if (k === 'meta') return false;
        const status = typeof v === 'string' ? v : (v as { status?: string } | null)?.status;
        return status === 'updated';
      }).length;
      ownNews = updated > threshold;
      productive = ownNews || others > 0;
      const next = { ...log, consecutiveQuietRuns: productive ? 0 : quietBefore + 1 };
      outLogs.set(t.slug, next);
      lines.push(`${t.slug}: updatedSections=${updated}, eventsFromOtherPipelines=${others}, quietRuns=${next.consecutiveQuietRuns}`);
    }
    if (!esc || t.status !== 'active' || t.frozen) continue;
    const prev = prevStep;
    const pulseAction = action.get(t.slug) ?? null;
    let res = nextStep(prev, esc, { visited, productive, pulse: pulseAction });
    if (visited && productive && !ownNews) {
      res = { step: 0, reason: `the nightly found nothing new, but other pipelines filed ${others} event update(s) since its previous run` };
    } else if (!visited && others > 0 && res.step >= prev) {
      res = { step: Math.max(prev - 1, 0), reason: `${others} event update(s) filed by other pipelines in the last ${OTHER_EVENTS_UNVISITED_HOURS} h` };
    }
    const entry = cad.trackers[t.slug];
    const changed = res.step !== prev || !entry;
    const reason = res.reason
      ? `${res.reason}${action.has(t.slug) && !input.visited.has(t.slug) ? ` — ${reasonOf.get(t.slug)}` : ''}`
      : entry?.reason ?? 'initial (from update-log consecutiveQuietRuns)';
    cad.trackers[t.slug] = {
      step: res.step,
      intervalDays: esc[res.step],
      floorDays: esc[0],
      ceilingDays: esc[esc.length - 1],
      since: changed && res.step !== prev ? now.toISOString() : entry?.since ?? now.toISOString(),
      reason: res.step !== prev ? reason : entry?.reason ?? reason,
    };
    if (res.step !== prev) {
      changes.push({ at: now.toISOString(), slug: t.slug, fromDays: esc[prev], toDays: esc[res.step], fromStep: prev, toStep: res.step, reason });
      lines.push(`${t.slug}: cadence ${esc[prev]}d → ${esc[res.step]}d (${reason})`);
    }
  }
  // Trackers that left (archived, deleted, policy removed) drop out of the state.
  const live = new Set(input.trackers.filter((t) => escalationOf(t) && t.status === 'active' && !t.frozen).map((t) => t.slug));
  for (const slug of Object.keys(cad.trackers)) if (!live.has(slug)) delete cad.trackers[slug];
  cad.trackers = Object.fromEntries(Object.entries(cad.trackers).sort(([a], [b]) => a.localeCompare(b)));
  cad.changes = [...changes, ...cad.changes].slice(0, CADENCE_CHANGES_MAX);
  cad.updatedAt = now.toISOString();
  return { cadence: cad, logs: outLogs, lines };
}

export function appendAudit(prev: PulseAuditFile | null, decision: PulseDecision | null, ran: string[]): PulseAuditFile {
  const nights = prev?.version === 1 && Array.isArray(prev.nights) ? [...prev.nights] : [];
  if (decision) {
    const { version: _v, ...rest } = decision;
    nights.unshift({ ...rest, ran: decision.due.filter((s) => ran.includes(s)) });
  }
  return { version: 1, nights: nights.slice(0, PULSE_AUDIT_NIGHTS) };
}

export function cmdCadence(argv: string[], root: string = ROOT): void {
  const now = arg(argv, '--now') ? new Date(arg(argv, '--now')!) : new Date();
  const artifacts = arg(argv, '--artifacts') ?? '/tmp/artifacts';
  const decisionFile = arg(argv, '--decision');
  const decision = decisionFile ? readJson<PulseDecision>(decisionFile) : null;
  if (decisionFile && !decision) console.error(`::warning::activity pulse: ${decisionFile} missing or unreadable — cadence moves on tonight's visits only`);
  const visited = new Set(
    existsSync(artifacts)
      ? readdirSync(artifacts).filter((d) => d.startsWith('tracker-')).map((d) => d.slice('tracker-'.length))
      : [],
  );
  const trackers = loadTrackers(root);
  const logs = new Map<string, Record<string, unknown>>();
  for (const slug of visited) {
    const l = readJson<Record<string, unknown>>(join(root, 'trackers', slug, 'data', 'update-log.json'));
    if (l) logs.set(slug, l);
  }
  const statePath = join(root, arg(argv, '--state') ?? CADENCE_FILE);
  const auditPath = join(root, arg(argv, '--audit') ?? PULSE_AUDIT_FILE);
  // Events the heavy scan (and local-hourly) filed, from each tracker's
  // breaking digests; the previous nightly from the metrics run files (this
  // run's own file is written after this step).
  const otherEvents = new Map<string, string[]>();
  for (const t of trackers) {
    if (t.status !== 'active') continue;
    const times = otherPipelineEventTimes(readJson<unknown>(join(root, 'trackers', t.slug, 'data', 'digests.json')));
    if (times.length) otherEvents.set(t.slug, times);
  }
  const previousNightly = nightlyRunsBySlug(join(root, 'public', '_metrics', 'runs'));
  const res = cadencePass({ trackers, logs, visited, decision, cadence: readJson<CadenceFile>(statePath), now, otherEvents, previousNightly });
  for (const [slug, l] of res.logs) writeFileSync(join(root, 'trackers', slug, 'data', 'update-log.json'), JSON.stringify(l, null, 2) + '\n');
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(res.cadence, null, 2) + '\n');
  writeFileSync(auditPath, JSON.stringify(appendAudit(readJson<PulseAuditFile>(auditPath), decision, [...visited]), null, 2) + '\n');
  for (const l of res.lines) console.log(l);
  const summary = arg(argv, '--summary');
  if (summary) {
    const tonight = res.cadence.changes.filter((c) => c.at === now.toISOString());
    const body = tonight.length
      ? ['| tracker | cadence | why |', '|---|---|---|', ...tonight.map((c) => `| ${c.slug} | ${c.fromDays} d → ${c.toDays} d | ${md(c.reason)} |`)].join('\n')
      : 'No cadence changed tonight.';
    appendFileSync(summary, `### Adaptive cadence\n\n${body}\n\n`);
  }
}

// ── replay ────────────────────────────────────────────────────────────────

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
}

/** update-log.json of every tracker at the last commit before `at` (one `git ls-tree` + `cat-file --batch`). */
export function logsAt(root: string, at: string): Map<string, { lastRun?: string; consecutiveQuietRuns?: number }> {
  const sha = git(root, ['rev-list', '-1', `--before=${at}`, 'HEAD']).trim();
  const out = new Map<string, { lastRun?: string; consecutiveQuietRuns?: number }>();
  if (!sha) return out;
  const tree = git(root, ['ls-tree', '-r', sha, '--', 'trackers']).split('\n');
  const paths = tree.map((l) => l.split('\t')[1]).filter((p) => p && /^trackers\/[^/]+\/data\/update-log\.json$/.test(p));
  const batch = execFileSync('git', ['cat-file', '--batch'], { cwd: root, input: paths.map((p) => `${sha}:${p}`).join('\n') + '\n', maxBuffer: 256 * 1024 * 1024 });
  let i = 0;
  for (const p of paths) {
    const nl = batch.indexOf(0x0a, i);
    const size = Number(batch.subarray(i, nl).toString('utf8').split(' ')[2]);
    const body = batch.subarray(nl + 1, nl + 1 + size).toString('utf8');
    i = nl + 1 + size + 1;
    try {
      out.set(p.split('/')[1], JSON.parse(body));
    } catch {
      /* skip */
    }
  }
  return out;
}

export function cmdReplay(argv: string[], root: string = ROOT): void {
  const from = arg(argv, '--from')!;
  const to = arg(argv, '--to')!;
  const hour = Number(arg(argv, '--hour') ?? 14);
  const follow = (arg(argv, '--follow') ?? '').split(',').filter(Boolean);
  const cap = capFrom(arg(argv, '--max'));
  const world = loadWorld(root);
  const chain = argv.includes('--chain');
  const rawTriage = loadTriage(arg(argv, '--triage-dir') ?? join(root, 'public', '_hourly'));
  // The light scan's country fan-out (keyword-match countryFanout) did not
  // exist when these entries were written: apply it, so the replay sees the
  // alsoTrackers the scan writes from now on. --no-fanout replays the log as written.
  let fannedOut = 0;
  const triage = argv.includes('--no-fanout')
    ? rawTriage
    : rawTriage.map((e) => {
        if (e.decision !== 'update' || !e.candidate?.matchedTracker) return e;
        const also = e.candidate.alsoTrackers ?? [];
        const extra = countryFanout(
          'alert',
          e.candidate.matchedTracker,
          also,
          world.countriesIn(e.candidate.title).map((iso) => world.countryTrackerOf.get(iso)!).filter(Boolean),
        );
        if (!extra.length) return e;
        fannedOut += extra.length;
        return { ...e, candidate: { ...e.candidate, alsoTrackers: [...also, ...extra] } };
      });
  if (!argv.includes('--no-fanout')) console.log(`country fan-out applied to the log: ${fannedOut} extra tracker entries`);
  const digests = loadDigests(world.trackers, root);
  const events = loadEvents(world.trackers, '0000-00-00', '9999-99-99', root);
  // Simulated cadence for the followed trackers: step and last visit move
  // with the pulse and the cadence rule; a visit counts as productive when
  // the tracker really has events filed in the 3 days before it, or when it
  // was a pulse (its headlines are there to record).
  const sim = new Map<string, { step: number; lastRun?: string }>();
  // A tracker the replay pulled forward counts as visited from then on, so
  // the cooldown applies as it would have (git history does not have it).
  const pulledAt = new Map<string, string>();
  let pulledTotal = 0;
  let nights = 0;
  for (let d = new Date(`${from}T${String(hour).padStart(2, '0')}:00:00Z`); d.toISOString().slice(0, 10) <= to; d = new Date(d.getTime() + 86_400_000)) {
    const at = d.toISOString();
    const day = at.slice(0, 10);
    const logs = logsAt(root, at);
    const trackers = world.trackers.map((t) => {
      const real = logs.get(t.slug)?.lastRun || undefined;
      const pulled = pulledAt.get(t.slug);
      return { ...t, lastRun: pulled && (!real || pulled > real) ? pulled : real, quietRuns: logs.get(t.slug)?.consecutiveQuietRuns };
    });
    const scheduled = new Set<string>();
    for (const t of trackers) {
      if (t.status !== 'active' || t.frozen) continue;
      const esc = escalationOf(t);
      const interval = esc ? esc[currentStep(esc, undefined, t.quietRuns)] : (t.ai?.updateIntervalDays ?? 1);
      const last = t.lastRun ? Date.parse(t.lastRun) : NaN;
      if (Number.isNaN(last) || (d.getTime() - last) / 3_600_000 >= interval * 24 - 12) scheduled.add(t.slug);
    }
    const pastTriage = triage.filter((e) => e.timestamp <= at);
    const pastDigests = digests.filter((x) => x.date <= day);
    const dec = decideFromWorld(world, { now: d, scheduled, cap, events, triage: pastTriage, digests: pastDigests, trackers });
    if (chain) for (const slug of dec.due) pulledAt.set(slug, at);
    pulledTotal += dec.due.length;
    nights++;
    const held = dec.entries.filter((e) => e.action === 'held');
    const shrink = dec.entries.filter((e) => e.action === 'shrink');
    console.log(`\n## ${day} — scheduled ${scheduled.size}, pulled forward ${dec.due.length}, held ${held.length}, shrink ${shrink.length}`);
    for (const e of dec.entries.filter((x) => x.action === 'due')) {
      console.log(`  due  ${e.slug.padEnd(28)} score ${String(e.score).padStart(2)} last ${e.daysSinceRun ?? 'never'} d — ${e.reason}`);
      for (const h of e.headlines.slice(0, 2)) console.log(`         · ${h.title.slice(0, 110)}${h.from ? ` (${h.from})` : ''}`);
    }
    for (const e of held) console.log(`  held ${e.slug.padEnd(28)} score ${String(e.score).padStart(2)} — ${e.reason.replace(/^.* — /, '')}`);
    if (shrink.length) console.log(`  shrink: ${shrink.map((e) => `${e.slug} (${e.score})`).join(', ')}`);
    const promptFor = arg(argv, '--prompt-for');
    if (promptFor) console.log(`\n--- prompt context for ${promptFor} ---\n${promptContext(dec, promptFor, root)}---`);
    for (const slug of follow) {
      const t = trackers.find((x) => x.slug === slug);
      if (!t) continue;
      const esc = escalationOf(t);
      const s = sim.get(slug) ?? { step: esc ? currentStep(esc, undefined, t.quietRuns) : 0, lastRun: t.lastRun };
      const interval = esc ? esc[s.step] : (t.ai?.updateIntervalDays ?? 1);
      const last = s.lastRun ? Date.parse(s.lastRun) : NaN;
      const due = Number.isNaN(last) || (d.getTime() - last) / 3_600_000 >= interval * 24 - 12;
      const entry = dec.entries.find((e) => e.slug === slug);
      // Re-decide this tracker's pulse against the simulated last visit.
      let pulse = entry?.action ?? null;
      if (!due && entry && entry.score >= dec.thresholds.due) {
        const since = Number.isNaN(last) ? Infinity : (d.getTime() - last) / 86_400_000;
        pulse = since >= dec.thresholds.cooldownDays ? 'due' : 'held';
      }
      if (due) pulse = null;
      const visited = due || pulse === 'due';
      const own = events.some((e) => e.slug === slug && e.date <= day && e.date >= windowStart(d, 3));
      const res = esc ? nextStep(s.step, esc, { visited, productive: visited && (own || pulse === 'due'), pulse }) : { step: 0, reason: 'fixed interval' };
      console.log(
        `  follow ${slug.padEnd(24)} score ${String(entry?.score ?? 0).padStart(2)} ${visited ? (pulse === 'due' ? 'PULSE VISIT' : 'cadence visit') : 'no visit'}; ` +
          `cadence ${esc ? `${esc[s.step]}d → ${esc[res.step]}d` : `${interval}d (fixed)`}${res.reason ? ` (${res.reason})` : ''}`,
      );
      sim.set(slug, { step: res.step, lastRun: visited ? at : s.lastRun });
    }
  }
  console.log(`\n${pulledTotal} pull(s) over ${nights} night(s): ${(pulledTotal / Math.max(1, nights)).toFixed(1)} extra nightly session(s) a night, before follow-up visits`);
}

// ── CLI ───────────────────────────────────────────────────────────────────

// realpath: the CLI may be reached through a symlinked scripts/ (tests).
if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, ...argv] = process.argv.slice(2);
  try {
    if (cmd === 'decide') {
      console.log(cmdDecide(argv).join(' '));
    } else if (cmd === 'prompt') {
      const decision = readJson<PulseDecision>(arg(argv, '--decision') ?? '/tmp/pulse/decision.json');
      const out = arg(argv, '--out') ?? '/tmp/pulse-line.txt';
      writeFileSync(out, promptContext(decision, arg(argv, '--slug') ?? ''));
    } else if (cmd === 'alert') {
      const final = arg(argv, '--final');
      console.log(alertText(readJson<PulseDecision>(arg(argv, '--decision') ?? '/tmp/pulse/decision.json'), final === undefined ? null : final.split(/[\s,]+/).filter(Boolean)));
    } else if (cmd === 'cadence') {
      cmdCadence(argv);
    } else if (cmd === 'replay') {
      cmdReplay(argv);
    } else {
      console.error('usage: pulse-node.ts decide|prompt|cadence|replay [options]');
      process.exit(2);
    }
  } catch (err) {
    console.error(`::error::activity pulse ${cmd} failed: ${(err as Error).stack ?? err}`);
    process.exit(1);
  }
}
