/**
 * claude-code-action fails a session that finished normally but used more
 * turns than `--max-turns`, and then drops its `structured_output`. It bit
 * three times in one week: the KPI rotation (15 → 36 turns, 22 KPIs lost,
 * #642), the translation sessions (12 → 15, #647) and the heavy scan's
 * triage (10 → 11, raised to 20 in #652). Two guards:
 *
 * 1. Every claude-code-action step is classified below and its `--max-turns`
 *    is at least the floor of its kind, so a later edit cannot lower it under
 *    what already failed. A new step fails here until someone classifies it.
 * 2. Every step that reads `steps.<id>.outputs.structured_output` also gets
 *    the report when the action dropped it: it passes that step's
 *    `execution_file` to a script that reads it (scripts/ci/structured-output.ts
 *    or `structuredOutputFromExecution`), and the action step carries
 *    `continue-on-error` (or the consumer runs `if: !cancelled()`), so an
 *    overrun does not skip the consumer.
 *
 * PENDING lists gaps in files another change owns: printed as warnings, not
 * failures, until the wiring lands. Delete an entry once it is fixed (the
 * update-data / hourly-scan entries were, in wave 2).
 * PENDING lists what lives in update-data.yml / hourly-scan.yml, which this
 * change does not edit: printed as warnings, not failures, until the wiring
 * lands (the PR body names the line to add). Delete an entry once it is fixed.
 */
import { describe, it, expect } from 'vitest';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';

/** Floors per kind of session. */
const FLOORS = {
  /** a 3-turn liveness/quota probe that only reads `rate_limit_event` */
  probe: 3,
  /** writes one output file from a prompt; no web, no other edits (10 → 11 seen on a Read,Write agent) */
  writer: 12,
  /** searches the web or edits several files (15 → 36 and 12 → 15 seen) */
  agent: 20,
  /** heavy-scan triage and act */
  triage: 20,
  /** a whole tracker: nightly update, seed, init, new tracker */
  tracker: 40,
} as const;
type Kind = keyof typeof FLOORS;

/** `file#job#step id (or name)` → kind. Every claude-code-action step must be here. */
const STEP_KINDS: Record<string, Kind> = {
  'batch-init-trackers.yml#init-all#Initialize trackers sequentially': 'tracker',
  'credential-canary.yml#canary#claude': 'probe',
  'hourly-scan.yml#scan#triage-agent': 'triage',
  'hourly-scan.yml#act#update': 'triage',
  'hourly-scan.yml#act#Create new tracker': 'tracker',
  'init-tracker.yml#init#Initialize tracker with Claude Code': 'tracker',
  'init-tracker.yml#seed#Seed tracker with Claude Code': 'tracker',
  'kpi-refresh.yml#resolve#quota_probe': 'probe',
  'kpi-refresh.yml#refresh#refresh': 'agent',
  'seed-tracker.yml#seed#Seed tracker with Claude Code': 'tracker',
  'self-heal.yml#repair#quota_probe': 'probe',
  'self-heal.yml#repair#session': 'agent',
  'self-review.yml#review#analyse': 'agent',
  'tracker-lifecycle.yml#scout#scout': 'agent',
  'translate-data.yml#translate#quota_probe': 'probe',
  'translate-data.yml#translate#translate1': 'agent',
  'translate-data.yml#translate#translate2': 'agent',
  'translate-data.yml#translate#translate3': 'agent',
  'update-data.yml#resolve#quota_probe': 'probe',
  'update-data.yml#update#update': 'tracker',
  'update-data.yml#finalize#fix_agent': 'agent',
  'update-data.yml#finalize#social': 'writer',
  'video-formats.yml#video#script': 'writer',
};

/** Known gaps in files another change owns; warned, not failed. Empty: keep it so. */
const PENDING: Record<string, string> = {};
/** Known gaps in files this change does not edit; warned, not failed. */
const PENDING: Record<string, string> = {
  'update-data.yml#finalize#fix_agent': '--max-turns 15 → 20: the fix agent edits every invalid file of the night',
  'hourly-scan.yml#act#Write digest entry': 'add `EXECUTION_FILE: ${{ steps.update.outputs.execution_file }}` (write-breaking-digest.ts reads it)',
};

/**
 * Consumers whose fallback is not the execution file but the disk: they
 * derive what they need from the files the agent changed when the report is
 * missing. Allowed by name, with the reason.
 */
const DISK_FALLBACK: Record<string, string> = {
  'hourly-scan.yml#act#Update update-log': 'falls back to AGENT_SECTIONS (changed files) and FALLBACK_SECTIONS',
};

interface Step {
  id?: string;
  name?: string;
  uses?: string;
  run?: string;
  if?: string;
  env?: Record<string, unknown>;
  with?: Record<string, unknown>;
  'continue-on-error'?: boolean | string;
}
interface Job { steps?: Step[]; if?: string }

function workflows(): Array<{ file: string; jobs: Record<string, Job> }> {
  return readdirSync(WF)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort()
    .map((file) => ({ file, jobs: ((parse(readFileSync(join(WF, file), 'utf8')) as { jobs?: Record<string, Job> })?.jobs ?? {}) }));
}

const isClaude = (s: Step) => String(s.uses ?? '').startsWith('anthropics/claude-code-action');
const keyOf = (file: string, job: string, s: Step) => `${file}#${job}#${s.id ?? s.name ?? '(unnamed)'}`;

/** Lowest value a `--max-turns ${{ steps.pick.outputs.max_turns }}` can take, for self-review. */
function selfReviewMinTurns(): number {
  const reg = JSON.parse(readFileSync('self-review/dimensions.json', 'utf8')) as {
    defaults?: { maxTurns?: number };
    dimensions: Array<{ maxTurns?: number }>;
  };
  return Math.min(...reg.dimensions.map((d) => d.maxTurns ?? reg.defaults?.maxTurns ?? 30));
}

/** The step's `--max-turns`, resolving the one dynamic value the repo uses. */
function maxTurnsOf(claudeArgs: string): number | null {
  const m = claudeArgs.match(/--max-turns\s+(\$\{\{[^}]*\}\}|\S+)/);
  if (!m) return null;
  if (/^\d+$/.test(m[1])) return Number(m[1]);
  if (/steps\.pick\.outputs\.max_turns/.test(m[1])) return selfReviewMinTurns();
  return NaN;
}

const claudeSteps = workflows().flatMap(({ file, jobs }) =>
  Object.entries(jobs).flatMap(([job, j]) => (j.steps ?? []).filter(isClaude).map((s) => ({ key: keyOf(file, job, s), step: s }))),
);

describe('--max-turns floors', () => {
  it('finds the known claude-code-action steps, so it cannot pass vacuously', () => {
    expect(claudeSteps.length).toBeGreaterThanOrEqual(20);
  });

  it('every claude-code-action step is classified (add new ones to STEP_KINDS)', () => {
    expect(claudeSteps.map((s) => s.key).filter((k) => !(k in STEP_KINDS))).toEqual([]);
  });

  it('every classified step still exists (a renamed step must be renamed here)', () => {
    const live = new Set(claudeSteps.map((s) => s.key));
    expect(Object.keys(STEP_KINDS).filter((k) => !live.has(k))).toEqual([]);
  });

  it('every step sets --max-turns at or above the floor of its kind', () => {
    const below: string[] = [];
    for (const { key, step } of claudeSteps) {
      const kind = STEP_KINDS[key];
      if (!kind) continue;
      const turns = maxTurnsOf(String(step.with?.claude_args ?? ''));
      if (turns !== null && turns >= FLOORS[kind]) continue;
      const msg = `${key}: --max-turns ${turns ?? 'missing'} < ${FLOORS[kind]} (${kind})`;
      if (PENDING[key]) console.warn(`[pending] ${msg} — ${PENDING[key]}`);
      else below.push(msg);
    }
    expect(below).toEqual([]);
  });

  it('maxTurnsOf reads literals and the self-review dimension value', () => {
    expect(maxTurnsOf('--max-turns 40 --model x')).toBe(40);
    expect(maxTurnsOf('--model x')).toBeNull();
    expect(maxTurnsOf('--max-turns ${{ steps.pick.outputs.max_turns }} --x')).toBe(selfReviewMinTurns());
    expect(maxTurnsOf('--max-turns ${{ inputs.turns }}')).toBeNaN();
  });
});

const STRUCTURED = /steps\.([A-Za-z0-9_-]+)\.outputs\.structured_output/;

/** Does the step run a script that recovers the report from the execution file? */
function runsRecoveringScript(run: string): boolean {
  if (/scripts\/ci\/structured-output\.ts/.test(run)) return true;
  for (const m of run.matchAll(/scripts\/[A-Za-z0-9_./-]+\.ts/g)) {
    const file = m[0];
    if (!existsSync(file)) continue;
    const src = readFileSync(file, 'utf8');
    if (/structuredOutputFromExecution|resolveStructuredOutput/.test(src)) return true;
  }
  return false;
}

describe('structured_output consumers survive a dropped report', () => {
  const consumers: Array<{ key: string; producer: string; problems: string[] }> = [];
  for (const { file, jobs } of workflows()) {
    for (const [job, j] of Object.entries(jobs)) {
      const steps = j.steps ?? [];
      for (const s of steps) {
        if (isClaude(s)) continue;
        const text = JSON.stringify({ env: s.env, with: s.with, run: s.run });
        const m = text.match(STRUCTURED);
        if (!m) continue;
        const producerId = m[1];
        const producer = steps.find((p) => p.id === producerId);
        const problems: string[] = [];
        const key = keyOf(file, job, s);
        if (!DISK_FALLBACK[key]) {
          if (!text.includes(`steps.${producerId}.outputs.execution_file`)) problems.push(`does not pass steps.${producerId}.outputs.execution_file`);
          if (!runsRecoveringScript(s.run ?? '')) problems.push('runs no script that reads the report from the execution file');
        }
        const coe = producer?.['continue-on-error'] === true || producer?.['continue-on-error'] === 'true';
        if (!coe && !/!cancelled\(\)|always\(\)/.test(String(s.if ?? ''))) {
          problems.push(`step ${producerId} has no continue-on-error and this step no if: !cancelled(): an overrun skips it`);
        }
        consumers.push({ key, producer: producerId, problems });
      }
    }
  }

  it('finds the consumers, so it cannot pass vacuously', () => {
    expect(consumers.map((c) => c.key)).toEqual(expect.arrayContaining([
      'hourly-scan.yml#act#Write digest entry',
      'kpi-refresh.yml#refresh#Collect the result',
      'self-review.yml#review#File findings',
      'tracker-lifecycle.yml#scout#Hand the candidates to the story queue',
      'update-data.yml#update#Record run report',
    ]));
  });

  it('each one reads the execution file when the action dropped the report', () => {
    const bad: string[] = [];
    for (const c of consumers) {
      if (!c.problems.length) continue;
      const msg = `${c.key}: ${c.problems.join('; ')}`;
      if (PENDING[c.key]) console.warn(`[pending] ${msg} — ${PENDING[c.key]}`);
      else bad.push(msg);
    }
    expect(bad).toEqual([]);
  });
});
