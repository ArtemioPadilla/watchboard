#!/usr/bin/env tsx
/**
 * weekly-retro.ts — CLI of the Monday retrospective (weekly-retro.yml). The
 * computation is pure, in retro.ts; this file only reads the repo and git.
 *
 *   npx tsx scripts/metrics/weekly-retro.ts [--week 2026-W51] [--now <iso>]
 *       [--out-dir public/_metrics/retro] [--message-out msg.txt]
 *       [--paths-out paths.txt] [--no-stubs] [--dry-run]
 *
 * Reads (all optional; a missing source is "n/d" in the output, never 0):
 *   - public/_metrics/self-heal.json, every version committed since a week
 *     before the previous week (git log), plus the working copy;
 *   - public/_hourly/triage-log.json and the weekly partitions of both weeks
 *     (the workflow pulls state/light-scan first, ADR-0005);
 *   - public/_social/history.json, public/_metrics/social-engagement.json;
 *   - hero-freshness.json, kpi-contradictions.json, happenings.json as
 *     committed before the end of each week (git rev-list --before);
 *   - public/_metrics/freshness.json, quota.json (series, working copy);
 *   - Spanish heroes current now (scripts/translate/coverage.ts);
 *   - last week's retro file.
 *
 * Writes public/_metrics/retro/<week>.json and <week>.md, a postmortem stub in
 * docs/incidents/ per incident first recorded that week (never overwriting
 * one), the ops-chat text to --message-out and the written paths, one per
 * line, to --paths-out. weekly-retro.yml is the only writer of all of them.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { readTriageLog, weeklyLogPath } from '../../src/lib/triage-log';
import { coverageFromDisk } from '../translate/coverage';
import {
  computeRetro,
  lastCompleteWeek,
  parseWeekId,
  postmortemPath,
  postmortemStub,
  previousWeek,
  retroMarkdown,
  retroMessage,
  type EngagementRow,
  type MonitorSnapshot,
  type RetroFile,
  type SelfHealSnapshot,
  type SocialPost,
  type TriageItem,
  type Week,
} from './retro';

const ROOT = resolve(import.meta.dirname ?? '.', '..', '..');
export const RETRO_DIR = 'public/_metrics/retro';
const SELF_HEAL = 'public/_metrics/self-heal.json';
const MONITORS = {
  heroFreshness: 'public/_metrics/hero-freshness.json',
  kpiContradictions: 'public/_metrics/kpi-contradictions.json',
  happenings: 'public/_metrics/happenings.json',
} as const;

function flag(args: string[], name: string): string | undefined {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
}

function readJson<T>(rel: string): T | null {
  const p = join(ROOT, rel);
  if (!existsSync(p)) return null;
  try {
    return JSON.parse(readFileSync(p, 'utf8')) as T;
  } catch {
    console.log(`::warning::weekly-retro: ${rel} is not valid JSON; treated as missing`);
    return null;
  }
}

function git(args: string[]): string | null {
  try {
    return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch {
    return null;
  }
}

function showAt<T>(sha: string, rel: string): T | null {
  const text = git(['show', `${sha}:${rel}`]);
  if (text === null) return null;
  try {
    return JSON.parse(text) as T;
  } catch {
    return null;
  }
}

/** The file as last committed before `iso`, or null (no commit in the history fetched). */
function committedBefore<T>(rel: string, iso: string): T | null {
  const sha = git(['rev-list', '-1', `--before=${iso}`, 'HEAD', '--', rel])?.trim();
  return sha ? showAt<T>(sha, rel) : null;
}

/** Every committed version of the watchdog state since `sinceIso`, plus the one before it and the working copy. */
function selfHealHistory(sinceIso: string): SelfHealSnapshot[] {
  const out: SelfHealSnapshot[] = [];
  const shas = (git(['log', `--since=${sinceIso}`, '--format=%H', 'HEAD', '--', SELF_HEAL]) ?? '').split('\n').filter(Boolean);
  const before = git(['rev-list', '-1', `--before=${sinceIso}`, 'HEAD', '--', SELF_HEAL])?.trim();
  for (const sha of [...(before ? [before] : []), ...shas]) {
    const s = showAt<SelfHealSnapshot>(sha, SELF_HEAL);
    if (s) out.push(s);
  }
  const now = readJson<SelfHealSnapshot>(SELF_HEAL);
  if (now) out.push(now);
  return out;
}

function triageFor(weeks: Week[]): TriageItem[] {
  const main = join(ROOT, 'public/_hourly/triage-log.json');
  const entries = [...readTriageLog(main).entries];
  for (const w of weeks) entries.push(...readTriageLog(weeklyLogPath(main, w.id)).entries);
  const seen = new Set<string>();
  return (entries as unknown as TriageItem[]).filter((e) => {
    const k = `${e.timestamp}|${e.scanType}|${e.candidate?.url}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return Boolean(e.candidate?.url);
  });
}

function monitorsAt(iso: string): MonitorSnapshot {
  return {
    heroFreshness: committedBefore(MONITORS.heroFreshness, iso),
    kpiContradictions: committedBefore(MONITORS.kpiContradictions, iso),
    happenings: committedBefore(MONITORS.happenings, iso),
  };
}

function nonDraftSlugs(): string[] {
  const dir = join(ROOT, 'trackers');
  return readdirSync(dir)
    .filter((s) => existsSync(join(dir, s, 'tracker.json')))
    .filter((s) => {
      try {
        return JSON.parse(readFileSync(join(dir, s, 'tracker.json'), 'utf8')).status !== 'draft';
      } catch {
        return false;
      }
    })
    .sort();
}

function esHeroesNow(now: number): { done: number; total: number } | null {
  try {
    const c = coverageFromDisk(join(ROOT, 'trackers'), nonDraftSlugs(), 'es', now);
    return { done: c.meta.done, total: c.meta.total };
  } catch (e) {
    console.log(`::warning::weekly-retro: Spanish coverage not measured (${e instanceof Error ? e.message : String(e)})`);
    return null;
  }
}

function write(rel: string, text: string, written: string[]): void {
  const p = join(ROOT, rel);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
  written.push(rel);
}

export function main(argv: string[]): number {
  const now = flag(argv, 'now') ? Date.parse(flag(argv, 'now')!) : Date.now();
  const week = flag(argv, 'week') ? parseWeekId(flag(argv, 'week')!) : lastCompleteWeek(now);
  const prev = previousWeek(week);
  const outDir = flag(argv, 'out-dir') ?? RETRO_DIR;
  const dryRun = argv.includes('--dry-run');
  const stubs = !argv.includes('--no-stubs') && !dryRun;

  const historySince = new Date(Date.parse(prev.start) - 7 * 86_400_000).toISOString();
  const engagement = readJson<{ rows?: EngagementRow[] }>('public/_metrics/social-engagement.json');
  const history = readJson<SocialPost[]>('public/_social/history.json');
  const retro: RetroFile = computeRetro(
    {
      week,
      selfHeal: selfHealHistory(historySince),
      triage: triageFor([week, prev]),
      social: Array.isArray(history) ? history : [],
      engagement: engagement?.rows ?? [],
      monitors: { current: monitorsAt(week.end), previous: monitorsAt(prev.end) },
      freshness: readJson('public/_metrics/freshness.json'),
      quota: readJson('public/_metrics/quota.json'),
      esHeroes: esHeroesNow(now),
      previousRetro: readJson<RetroFile>(join(outDir, `${prev.id}.json`)),
    },
    new Date(now).toISOString(),
  );

  const md = retroMarkdown(retro);
  const message = retroMessage(retro);
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + '\n');
  const messageOut = flag(argv, 'message-out');
  if (messageOut) writeFileSync(messageOut, message + '\n');
  if (dryRun) return 0;

  const written: string[] = [];
  write(join(outDir, `${week.id}.json`), JSON.stringify(retro, null, 2) + '\n', written);
  write(join(outDir, `${week.id}.md`), md, written);
  if (stubs) {
    for (const x of retro.incidents.filter((i) => i.since >= week.start && i.since < week.end)) {
      const rel = postmortemPath(x);
      if (existsSync(join(ROOT, rel))) continue;
      write(rel, postmortemStub(x, week.id), written);
    }
  }
  const pathsOut = flag(argv, 'paths-out');
  if (pathsOut) writeFileSync(pathsOut, written.map((p) => p + '\n').join(''));
  console.log(`weekly-retro: ${week.id} — wrote ${written.length} file(s): ${written.join(', ')}`);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `week=${week.id}\nwritten=${written.length}\n`);
  return 0;
}

const invokedDirectly = process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename ?? '');
if (invokedDirectly) process.exit(main(process.argv.slice(2)));
