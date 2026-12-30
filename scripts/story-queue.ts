#!/usr/bin/env tsx
/**
 * story-queue.ts — the missing-story queue's only writer (rules and rationale:
 * scripts/lib/story-queue.ts, docs/proposals/trackers-scout-raiz.md).
 *
 *   run [--no-publish]
 *       The daily pass (tracker-lifecycle.yml, job `queue`). Reads Scout's
 *       structured output (SCOUT_OUTPUT_FILE, optional), the heavy scan's
 *       `new_tracker` decisions (public/_hourly/triage-log.json and
 *       heavy-triage.json), every tracker.json and update-log.json and
 *       public/_metrics/quota.json; ingests, folds, ranks, expires; rewrites
 *       the board issue and scripts/state/story-queue.json.
 *   board [--no-publish]
 *       An edit of the board issue (issues: edited). BOARD_BODY_FILE holds the
 *       edited body, EVENT_ISSUE its number, SENDER who edited it. Applies the
 *       ticked boxes of an editor with write access, dispatches
 *       init-tracker.yml (draft, no seed) for each approved draft, rewrites the
 *       board and the state.
 *   import <migration.json>
 *       One-off: the loose Scout issues classified in
 *       docs/proposals/scout-migration.json. Idempotent.
 *
 * Environment: TRACKER_DRAFTS_PER_WEEK (repo variable, default 0),
 * GITHUB_REPOSITORY (board publishing), GH_TOKEN for `gh`.
 * Outputs (GITHUB_OUTPUT): shock=true|false, and SHOCK_FILE (default
 * /tmp/story-queue-shock.txt) holds the ops-chat note when shock=true.
 *
 * Exit 1 when the board could not be published or a dispatch failed: a board
 * nobody can see is the loose-issue backlog again, and silently.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { loadGraph } from '../src/lib/ontology/graph-node.js';
import { readTrackerEvents } from '../src/lib/ontology/entity-pages-node.js';
import { drawerStories, type DrawerEvent } from './lib/drawer-stories.js';
import { networkProposals, type Mention } from './lib/network-proposals.js';
import { lastNightlyRun, nightlyRunsBySlug } from './lib/nightly-clock.js';
import {
  BOARD_MARKER, BOARD_TITLE, applyBoardChecks, buildRouteContext, draftBudget, draftCandidates,
  emptyState, importMigration, ingest, isShock, parseBoardChecks, parsePerWeek, proposalsFromScout,
  proposalsFromTriage, rankScore, renderBoard, step,
  type Budget, type MigrationRow, type Proposal, type QueueState, type Story, type TrackerInfo,
} from './lib/story-queue.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STATE_PATH = join(ROOT, 'scripts', 'state', 'story-queue.json');

const readJson = <T>(path: string, fallback: T): T => {
  if (!path || !existsSync(path)) return fallback;
  try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; }
};

export function loadQueue(path = STATE_PATH, now = new Date()): QueueState {
  const s = readJson<QueueState | null>(path, null);
  return s && s.version === 1 && Array.isArray(s.stories) ? { ...s, drafts: Array.isArray(s.drafts) ? s.drafts : [] } : emptyState(now);
}

export function saveQueue(state: QueueState, path = STATE_PATH): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(state, null, 2) + '\n');
}

export function loadTrackers(root = ROOT): { trackers: TrackerInfo[]; lastRuns: Record<string, string | undefined> } {
  const dir = join(root, 'trackers');
  const trackers: TrackerInfo[] = [];
  const lastRuns: Record<string, string | undefined> = {};
  const nightlyRuns = nightlyRunsBySlug(join(root, 'public', '_metrics', 'runs'));
  for (const slug of readdirSync(dir)) {
    const c = readJson<Record<string, any> | null>(join(dir, slug, 'tracker.json'), null);
    if (!c) continue;
    trackers.push({
      slug: c.slug ?? slug, name: c.name ?? slug, status: c.status ?? 'active', country: c.country,
      temporal: c.temporal, endDate: c.endDate, tags: Array.isArray(c.tags) ? c.tags : [],
      searchContext: c.ai?.searchContext, ...(c.catchAll === true ? { catchAll: true } : {}),
    });
    // Fold hints reach the nightly's prompt only (generate-review-manifest),
    // so a run counts when the nightly ran (scripts/lib/nightly-clock.ts).
    const log = readJson<{ lastRun?: string; lastNightlyRun?: string }>(join(dir, slug, 'data', 'update-log.json'), {});
    lastRuns[slug] = lastNightlyRun(log, nightlyRuns.get(slug));
  }
  return { trackers, lastRuns };
}

/** The heavy scan's new_tracker decisions, from both of its audit files. */
export function heavyProposals(root = ROOT): Proposal[] {
  const entries = (p: string) => readJson<{ entries?: unknown[] }>(join(root, 'public', '_hourly', p), {}).entries ?? [];
  return proposalsFromTriage([...entries('triage-log.json'), ...entries('heavy-triage.json')]);
}

/** Names several topics tell pieces of and none is about (network-proposals.ts). */
export function fromNetwork(root = ROOT, now = new Date()): Proposal[] {
  const { input, graph } = loadGraph(root);
  const mentions: Mention[] = [...graph.trackers.keys()].flatMap((tracker) => {
    const events = readTrackerEvents(join(root, 'trackers', tracker));
    return Object.entries(input.eventEntities[tracker] ?? {}).flatMap(([id, { entities }]) => {
      const date = events.get(id)?.date;
      return date?.length === 10 ? entities.map((entity) => ({ entity, tracker, date })) : [];
    });
  });
  return networkProposals({ mentions, entities: input.entities, trackers: input.trackers, today: now.toISOString().slice(0, 10) });
}

/** Stories that go on in the drawer for news without a topic (drawer-stories.ts). */
export function fromDrawer(root = ROOT, now = new Date()): Proposal[] {
  const { input } = loadGraph(root);
  const drawer = input.trackers.find((t) => t.catchAll)?.slug;
  if (!drawer) return [];
  const events = [...readTrackerEvents(join(root, 'trackers', drawer))].map(([id, e]): DrawerEvent => ({ id, date: e.date ?? '', title: e.title, tier12: 1 }));
  const countries = new Set(input.entities.filter((e) => e.kind === 'state').flatMap((e) => Object.values(e.labels).flatMap((l) => (l ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().split(/\s+/))));
  return drawerStories(events, countries, now.toISOString().slice(0, 10));
}

function setOutput(pairs: Record<string, string>) {
  const out = process.env.GITHUB_OUTPUT;
  for (const [k, v] of Object.entries(pairs)) {
    if (out) appendFileSync(out, `${k}=${v}\n`);
    else console.log(`${k}=${v}`);
  }
}

export type Gh = (args: string[], input?: string) => string;
const realGh: Gh = (args, input) => execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });

/**
 * Creates the board issue the first time (or when it was closed), else edits
 * it. Returns the issue number. Throws when gh fails.
 */
export function publishBoard(state: QueueState, body: string, gh: Gh): number {
  const repo = process.env.GITHUB_REPOSITORY ?? '';
  if (state.boardIssue) {
    const st = gh(['api', `repos/${repo}/issues/${state.boardIssue}`, '--jq', '.state']).trim();
    if (st === 'open') {
      gh(['issue', 'edit', String(state.boardIssue), '--body-file', '-'], body);
      return state.boardIssue;
    }
  }
  const url = gh(['issue', 'create', '--title', BOARD_TITLE, '--body-file', '-'], body).trim();
  const n = Number(url.match(/\/issues\/(\d+)/)?.[1]);
  if (!Number.isInteger(n) || n <= 0) throw new Error(`gh issue create returned no issue URL: ${url}`);
  return n;
}

function budgetNow(state: QueueState, now: Date): Budget {
  const raw = process.env.TRACKER_DRAFTS_PER_WEEK;
  const perWeek = parsePerWeek(raw);
  if (raw && raw.trim() && String(perWeek) !== raw.trim()) {
    console.log(`::warning::TRACKER_DRAFTS_PER_WEEK=${JSON.stringify(raw)} is not a non-negative integer; using 0`);
  }
  const quota = readJson(join(ROOT, 'public', '_metrics', 'quota.json'), null);
  return draftBudget({ perWeek, quota, drafts: state.drafts, now });
}

function summary(lines: string[]) {
  const f = process.env.GITHUB_STEP_SUMMARY;
  if (f) appendFileSync(f, lines.join('\n') + '\n');
  console.log(lines.join('\n'));
}

function finish(state: QueueState, budget: Budget, proposed: Story[], now: Date, publish: boolean, gh: Gh): number {
  const body = renderBoard({ state, budget, proposed, now });
  const boardFile = process.env.BOARD_FILE ?? '/tmp/story-queue-board.md';
  writeFileSync(boardFile, body);
  let code = 0;
  if (publish) {
    try {
      state.boardIssue = publishBoard(state, body, gh);
      console.log(`Board: issue #${state.boardIssue}`);
    } catch (e) {
      console.log(`::error::story-queue: the board issue could not be published (${(e as Error).message})`);
      code = 1;
    }
  } else {
    console.log(`--no-publish: board written to ${boardFile}`);
  }
  saveQueue(state);
  return code;
}

export function cmdRun(argv: string[], now = new Date(), gh: Gh = realGh): number {
  let state = loadQueue(STATE_PATH, now);
  const { trackers, lastRuns } = loadTrackers();
  const proposals: Proposal[] = [...heavyProposals(), ...fromNetwork(ROOT, now), ...fromDrawer(ROOT, now)];
  const scoutFile = process.env.SCOUT_OUTPUT_FILE ?? '';
  if (scoutFile && existsSync(scoutFile)) {
    const runRef = `scout:${process.env.GITHUB_RUN_ID ?? now.toISOString().slice(0, 10)}`;
    const scout = proposalsFromScout(readJson(scoutFile, null), now.toISOString(), runRef);
    if (scout.length === 0) console.log(`::warning::Scout output ${scoutFile} held no valid candidate`);
    proposals.push(...scout);
  }
  const counts = (s: QueueState) => Object.fromEntries(
    ['queued', 'folded', 'drafted', 'expired', 'rejected'].map((k) => [k, s.stories.filter((x) => x.status === k).length]),
  );
  const before = counts(state);
  state = ingest(state, proposals, now);
  state = step(state, { ctx: buildRouteContext(trackers), lastRuns, now });

  // Shock fast lane: tell the private ops chat once per story.
  const shocks = state.stories.filter((s) => s.status === 'queued' && !s.shockAlertedAt && isShock(s));
  for (const s of shocks) s.shockAlertedAt = now.toISOString();
  if (shocks.length) {
    const text = ['Story queue: possible shock tracker (D-03), nothing created yet — tick the box on the board.',
      ...shocks.map((s) => `- ${s.name} (${s.slug}), ${s.sightingCount} sightings, score ${rankScore(s, now).toFixed(2)}`)].join('\n');
    writeFileSync(process.env.SHOCK_FILE ?? '/tmp/story-queue-shock.txt', text);
  }
  // And once for each story that goes on in Other News.
  const goingOn = state.stories.filter((s) => s.status === 'queued' && !s.shockAlertedAt && s.sightings.some((x) => x.source === 'drawer'));
  for (const s of goingOn) s.shockAlertedAt = now.toISOString();
  if (goingOn.length) {
    const board = state.boardIssue ? ` https://github.com/${process.env.GITHUB_REPOSITORY ?? ''}/issues/${state.boardIssue}` : '';
    const text = [`Other News: a story goes on and may deserve its own topic. Nothing is created until its box is ticked on the board.${board}`,
      ...goingOn.map((s) => `- ${s.name} (${s.slug}): ${s.topic.slice(0, 300)}`)].join('\n');
    appendFileSync(process.env.SHOCK_FILE ?? '/tmp/story-queue-shock.txt', `${shocks.length ? '\n\n' : ''}${text}`);
  }
  setOutput({ shock: shocks.length + goingOn.length ? 'true' : 'false' });

  const budget = budgetNow(state, now);
  const proposed = draftCandidates(state, budget, trackers, now);
  const after = counts(state);
  summary([
    '## Story queue', '',
    `Proposals read: ${proposals.length} (Scout ${proposals.filter((p) => p.sighting.source === 'scout').length}, heavy scan ${proposals.filter((p) => p.sighting.source === 'heavy').length})`,
    '', '| status | before | after |', '|---|---|---|',
    ...Object.keys(after).map((k) => `| ${k} | ${before[k]} | ${after[k]} |`),
    '', `Draft budget: ${budget.used}/${budget.perWeek} this week — ${budget.detail}`,
    `Proposed for a draft: ${proposed.map((s) => s.slug).join(', ') || 'none'}`,
  ]);
  return finish(state, budget, proposed, now, !argv.includes('--no-publish'), gh);
}

/** Editors whose ticks count: write access or more. */
export function canDecide(sender: string, gh: Gh): boolean {
  if (!/^[A-Za-z0-9-]{1,39}$/.test(sender)) return false;
  try {
    const p = gh(['api', `repos/${process.env.GITHUB_REPOSITORY ?? ''}/collaborators/${sender}/permission`, '--jq', '.permission']).trim();
    return ['admin', 'maintain', 'write'].includes(p);
  } catch {
    return false;
  }
}

/** init-tracker.yml for an approved draft: status draft, no seed until approval. */
export function dispatchDraft(s: Story, gh: Gh, today: string): void {
  const args = ['workflow', 'run', 'init-tracker.yml', '--ref', 'main',
    '-f', `slug=${s.slug}`,
    '-f', `topic=${s.name}: ${s.topic}`.slice(0, 900),
    '-f', `start_date=${s.startDate ?? today}`,
    '-f', `region=${s.region ?? s.country ?? 'global'}`,
    '-f', 'auto_seed=false',
    '-f', 'draft=true'];
  if (s.domain) args.push('-f', `domain=${s.domain}`);
  if (s.country) args.push('-f', `country=${s.country}`);
  gh(args);
}

export function cmdBoard(argv: string[], now = new Date(), gh: Gh = realGh): number {
  let state = loadQueue(STATE_PATH, now);
  const body = readFileSync(process.env.BOARD_BODY_FILE ?? '/dev/null', 'utf8');
  const issue = Number(process.env.EVENT_ISSUE);
  if (!body.includes(BOARD_MARKER) || !state.boardIssue || issue !== state.boardIssue) {
    console.log(`Issue #${issue || '?'} is not the story-queue board (#${state.boardIssue ?? 'none yet'}); nothing to do`);
    return 0;
  }
  const checks = parseBoardChecks(body);
  if (checks.length === 0) { console.log('No ticked box on the board'); return 0; }
  const sender = process.env.SENDER ?? '';
  if (!canDecide(sender, gh)) {
    console.log(`::warning::${sender || 'unknown'} ticked ${checks.length} box(es) without write access; ignored, board restored`);
    const budget = budgetNow(state, now);
    return finish(state, budget, draftCandidates(state, budget, loadTrackers().trackers, now), now, !argv.includes('--no-publish'), gh);
  }
  const { trackers } = loadTrackers();
  const budget = budgetNow(state, now);
  const applied = applyBoardChecks(state, checks, draftCandidates(state, budget, trackers, now), now);
  state = applied.state;
  let code = 0;
  for (const s of applied.drafts) {
    try {
      dispatchDraft(s, gh, now.toISOString().slice(0, 10));
      console.log(`Dispatched init-tracker.yml for ${s.slug} (draft, no seed)`);
    } catch (e) {
      console.log(`::error::init-tracker.yml dispatch failed for ${s.slug}: ${(e as Error).message}; back to the queue`);
      const st = state.stories.find((x) => x.id === s.id)!;
      Object.assign(st, { status: 'queued', reason: 'draft dispatch failed; still queued' });
      state.drafts = state.drafts.filter((d) => !(d.slug === s.slug && d.at === now.toISOString()));
      code = 1;
    }
  }
  for (const i of applied.ignored) console.log(`Ignored: ${i}`);
  summary(['## Story queue board edit', '', `By ${sender}: ${checks.map((c) => `${c.action} ${c.id}`).join(', ')}`,
    `Drafts dispatched: ${applied.drafts.map((s) => s.slug).join(', ') || 'none'}`]);
  const after = budgetNow(state, now);
  const published = finish(state, after, draftCandidates(state, after, trackers, now), now, !argv.includes('--no-publish'), gh);
  return code || published;
}

export function cmdImport(file: string, now = new Date()): number {
  const m = readJson<{ issues?: MigrationRow[]; manual?: MigrationRow[] }>(file, {});
  const rows = [...(m.issues ?? []), ...(m.manual ?? [])];
  if (rows.length === 0) { console.error(`No rows in ${file}`); return 1; }
  const before = loadQueue(STATE_PATH, now);
  const state = importMigration(before, rows, now);
  saveQueue(state);
  console.log(`Imported ${state.stories.length - before.stories.length} new stories from ${rows.length} rows`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  const code = cmd === 'run' ? cmdRun(rest)
    : cmd === 'board' ? cmdBoard(rest)
    : cmd === 'import' && rest[0] ? cmdImport(rest[0])
    : (console.error('usage: story-queue.ts run|board [--no-publish] | import <migration.json>'), 2);
  process.exit(code);
}
