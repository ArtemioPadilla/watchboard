// Guards for every claude-code-action step in .github/workflows (AI-02,
// AI-08, AI-09 in docs/reviews/2026-12).
//
// - One model, one switch (AI-09 / R8): every agent step passes
//   `--model ${{ vars.CLAUDE_MODEL || '<default>' }}` with the same default
//   as scripts/lib/model.ts. Before, two workflows named a model and seven
//   used the action's default, so changing or rolling back the model meant
//   editing nine files and missing some.
// - No background agents (AI-08 / R10): a claude-code-action job is a single
//   turn. An agent that delegates to sub-agents and stops to "wait" for them
//   ends the run with nothing written, reported green (seed-tracker twice on
//   2026-08-16; 5 of 13 translation runs).
// - The nightly prompt carries the rules the audit found missing or
//   contradicted (AI-02, audits/prompts-ia.md §4.1 N1-N11).
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_CLAUDE_MODEL } from '../../scripts/lib/model';
import { expandAliases } from '../helpers/workflow-text';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const WF_DIR = join(ROOT, '.github/workflows');

interface AgentStep {
  file: string;
  line: number;
  name: string;
  claudeArgs: string;
  prompt: string;
  allowedBots: string;
}

/** Lines of the block-or-inline value of `key:` inside a step's text. */
function valueOf(step: string[], key: string): string {
  const re = new RegExp(`^(\\s*)${key}:(?:\\s+(.*))?$`);
  for (let i = 0; i < step.length; i++) {
    const m = step[i].match(re);
    if (!m) continue;
    const indent = m[1].length;
    const out: string[] = [];
    const inline = (m[2] ?? '').trim();
    if (inline && !/^[|>][-+]?\d*(\s+#.*)?$/.test(inline)) out.push(inline);
    for (let j = i + 1; j < step.length; j++) {
      const l = step[j];
      if (l.trim() && l.length - l.trimStart().length <= indent) break;
      out.push(l.trim());
    }
    return out.join('\n').trim();
  }
  return '';
}

/** Every step whose `uses:` is claude-code-action, with its inputs. */
export function agentSteps(file: string, src: string): AgentStep[] {
  const lines = src.split('\n');
  const steps: AgentStep[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*(-\s+)?uses:\s*anthropics\/claude-code-action@/.test(lines[i])) continue;
    // Step start: the nearest `- ` line above at a shallower indent.
    const usesIndent = lines[i].length - lines[i].trimStart().length;
    let start = i;
    while (start > 0 && !(/^\s*-\s/.test(lines[start]) && lines[start].length - lines[start].trimStart().length <= usesIndent)) start--;
    const stepIndent = lines[start].length - lines[start].trimStart().length;
    let end = i + 1;
    while (end < lines.length) {
      const l = lines[end];
      const ind = l.length - l.trimStart().length;
      if (l.trim() && (ind < stepIndent || (ind === stepIndent && /^\s*-\s/.test(l)))) break;
      end++;
    }
    const block = lines.slice(start, end);
    steps.push({
      file,
      line: i + 1,
      name: (block[0].match(/name:\s*(.*)$/)?.[1] ?? valueOf(block, 'name')).trim(),
      claudeArgs: valueOf(block, 'claude_args'),
      prompt: valueOf(block, 'prompt'),
      allowedBots: valueOf(block, 'allowed_bots'),
    });
  }
  return steps;
}

const steps = readdirSync(WF_DIR)
  .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
  .flatMap((f) => agentSteps(f, expandAliases(readFileSync(join(WF_DIR, f), 'utf8'))));

/**
 * Steps another change owns, listed so the gap is explicit rather than
 * silently passing. Remove an entry once its step carries the flag (not
 * asserted, so the owning change can land in either order).
 */
const MODEL_PENDING = new Set([
  // Social queue step of the nightly: owned by the social-queue rework (AI-10).
  'update-data.yml:Generate social queue via Claude',
]);
const NO_BACKGROUND_EXEMPT = new Set([
  // One-word probes: nothing to delegate.
  'credential-canary.yml',
  'update-data.yml:Quota probe',
  'translate-data.yml:Quota probe',
  'kpi-refresh.yml:Quota probe',
  'sections-refresh.yml:Quota probe',
  // Runs with --allowedTools "Read,Write,Edit": no Task tool to call.
  'update-data.yml:Generate social queue via Claude',
]);
// Empty since 2026-12-20: the hourly (AI-01/AI-03) and init/seed (AI-01)
// prompts it listed forbid sub-agents now. Kept so a prompt another change
// owns can be listed with a reason instead of being silently skipped.
const NO_BACKGROUND_PENDING = new Set<string>([]);

const key = (s: AgentStep) => `${s.file}:${s.name}`;
const inSet = (set: Set<string>, s: AgentStep) => set.has(key(s)) || set.has(s.file);

describe('claude-code-action steps', () => {
  it('are found (an extractor that finds nothing passes everything)', () => {
    expect(steps.length).toBeGreaterThanOrEqual(14);
    for (const f of ['update-data.yml', 'hourly-scan.yml', 'seed-tracker.yml', 'init-tracker.yml', 'translate-data.yml', 'credential-canary.yml']) {
      expect(steps.some((s) => s.file === f), f).toBe(true);
    }
    expect(steps.every((s) => s.name)).toBe(true);
  });

  it('all take the model from vars.CLAUDE_MODEL with the shared default (AI-09)', () => {
    const want = `--model \${{ vars.CLAUDE_MODEL || '${DEFAULT_CLAUDE_MODEL}' }}`;
    const offenders = steps
      .filter((s) => !inSet(MODEL_PENDING, s))
      .filter((s) => !s.claudeArgs.includes(want))
      .map((s) => `${s.file}:${s.line} ${s.name}: ${s.claudeArgs.slice(0, 80)}`);
    expect(offenders).toEqual([]);
  });

  // A workflow that another workflow dispatches with GITHUB_TOKEN runs as
  // github-actions[bot], and claude-code-action refuses non-human actors
  // unless allowed_bots names them. The heavy scan's triage step lacked it,
  // so every light-scan dispatch (#547) failed at "AI triage" (runs
  // 48114871537 and 48216053348, 2026-12-08/09).
  it('allow github-actions[bot] in every workflow a bot dispatches', () => {
    const BOT_DISPATCHED = ['hourly-scan.yml', 'seed-tracker.yml'];
    const allows = (v: string) =>
      v.replace(/^["']|["']$/g, '').split(',').map((b) => b.trim().toLowerCase().replace(/\[bot\]$/, '')).some((b) => b === 'github-actions' || b === '*');
    const offenders = steps
      .filter((s) => BOT_DISPATCHED.includes(s.file))
      .filter((s) => !allows(s.allowedBots))
      .map((s) => `${s.file}:${s.line} ${s.name}`);
    expect(steps.filter((s) => BOT_DISPATCHED.includes(s.file)).length).toBeGreaterThanOrEqual(4);
    expect(offenders).toEqual([]);
  });

  it('never name a model any other way', () => {
    const other = steps.filter((s) => /--model\s+(?!\$\{\{ vars\.CLAUDE_MODEL)/.test(s.claudeArgs)).map(key);
    expect(other).toEqual([]);
  });

  it('forbid sub-agents and background tasks in every agent prompt (AI-08)', () => {
    const offenders = steps
      .filter((s) => !inSet(NO_BACKGROUND_EXEMPT, s) && !inSet(NO_BACKGROUND_PENDING, s))
      .filter((s) => !/no sub-agents|sub-agents or\s+background|background tasks/i.test(s.prompt))
      .map((s) => `${s.file}:${s.line} ${s.name}`);
    expect(offenders).toEqual([]);
  });
});

describe('nightly update prompt (AI-02)', () => {
  const nightly = steps.find((s) => s.file === 'update-data.yml' && s.name === 'Update data with Claude Code');
  const p = nightly?.prompt ?? '';

  it('exists', () => {
    expect(nightly).toBeDefined();
    expect(p.length).toBeGreaterThan(3000);
  });

  it('sets a research floor with dated queries and fetched articles (N1, N11)', () => {
    expect(p).toMatch(/at least 6 WebSearch queries/);
    expect(p).toMatch(/MUST contain a date or a month/);
    expect(p).toMatch(/WebFetch at least 3 candidate articles/);
  });

  it('records an event with one source instead of an all-or-nothing two-source bar (N1)', () => {
    expect(p).toMatch(/Record a real event even with one source/);
    expect(p).not.toMatch(/only if you find real events with 2\+ sources/);
  });

  it('makes KPI re-verification mandatory on live trackers and caps the value (N3, E4-02)', () => {
    expect(p).toMatch(/STEP 4 — KPIs/);
    expect(p).toMatch(/MANDATORY every run/);
    expect(p).toMatch(/kpisUnverified/);
    expect(p).toMatch(/at most 80 characters/);
  });

  it('never tells the model to use the article URL as thumbnail (N2, #417)', () => {
    expect(p).not.toMatch(/use the article URL as thumbnail/i);
    expect(p).toMatch(/OMIT `media`/);
    expect(p).toMatch(/thumbnail is the article URL is wrong/);
  });

  it('gives a full-date `year` example, not "2026" (N6)', () => {
    expect(p).toMatch(/"Mon D, YYYY" \(e\.g\. "Dec 5, 2026"\)/);
    expect(p).not.toMatch(/\(e\.g\. "2026", NOT 2026\)/);
  });

  it('embeds the fixed tier table through a step output (N7, #419)', () => {
    expect(p).toContain('${{ steps.ctx.outputs.tiers }}');
    const src = readFileSync(join(WF_DIR, 'update-data.yml'), 'utf8');
    expect(src).toMatch(/check-source-tiers\.ts --print-table > \/tmp\/tier-table\.txt/);
    expect(src).toMatch(/set-output-file\.sh tiers \/tmp\/tier-table\.txt/);
  });

  it('states the sourcing bar for high-impact events and marks the rest unverified (E4-09)', () => {
    // One rule (2026-12-20): the text comes from src/lib/event-verification.ts
    // through scripts/prompts/source-reading.ts, not from the workflow.
    expect(p).toMatch(/follow UNVERIFIED below/);
    expect(p).toContain('${{ steps.ctx.outputs.sources }}');
    const src = readFileSync(join(WF_DIR, 'update-data.yml'), 'utf8');
    expect(src).toMatch(/scripts\/prompts\/source-reading\.ts nightly --slug "\$SLUG"/);
    expect(src).toMatch(/set-output-file\.sh sources \/tmp\/source-rules\.txt/);
    const mark = src.indexOf('npx tsx scripts/mark-unverified-events.ts');
    expect(mark).toBeGreaterThan(0);
    // Guarded until the script is on main, and run before Zod and the commit.
    expect(src).toMatch(/if \[ ! -f scripts\/mark-unverified-events\.ts \]; then/);
    expect(mark).toBeLessThan(src.indexOf('- name: Validate Zod schemas'));
    // Stale marks (2026-12-19 audit, round 2) are cleared every night.
    expect(src).toMatch(/npx tsx scripts\/mark-unverified-events\.ts --clear --list/);
  });

  it('marks web content as untrusted (N9)', () => {
    expect(p).toMatch(/UNTRUSTED CONTENT/);
  });

  it('drops the dead hourly-dedup input and leaves lastUpdated/dayCount/dateline alone (N5, N8, #405)', () => {
    expect(p).not.toMatch(/HOURLY DEDUP/);
    expect(p).not.toMatch(/hourly_updates/);
    expect(p).toMatch(/Do NOT touch lastUpdated, dayCount or dateline/);
    expect(p).toMatch(/Do NOT write update-log\.json/);
  });

  it('asks for a structured report and the workflow checks it (N10, R6)', () => {
    expect(nightly!.claudeArgs).toMatch(/--json-schema '\{.*"searches".*"eventIds".*"kpisUpdated".*\}'/);
    const schema = JSON.parse(nightly!.claudeArgs.split("--json-schema '")[1].replace(/'$/, ''));
    expect(schema.required).toEqual(expect.arrayContaining(['searches', 'fetches', 'eventIds', 'kpisUpdated', 'kpisUnverified', 'sections']));
    const src = readFileSync(join(WF_DIR, 'update-data.yml'), 'utf8');
    expect(src).toMatch(/nightly-run-report\.ts build --slug/);
    expect(src).toMatch(/NIGHTLY_STRUCTURED_OUTPUT: \$\{\{ steps\.update\.outputs\.structured_output \}\}/);
    expect(src).toMatch(/nightly-run-report\.ts summarize --dir \/tmp\/run-reports/);
    expect(src).toMatch(/pattern: run-report-\*/);
  });

  it('normalises enums in timeline.json too, before Zod, and the fix agent no longer rewrites "drone" (AI-08 / R5)', () => {
    const src = readFileSync(join(WF_DIR, 'update-data.yml'), 'utf8');
    const norm = src.indexOf('run: npx tsx scripts/normalize-event-enums.ts');
    expect(norm).toBeGreaterThan(0);
    expect(norm).toBeLessThan(src.indexOf('- name: Validate Zod schemas'));
    expect(src).not.toContain('"drone"→"drone_loitering"');
  });
});
