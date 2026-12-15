/**
 * P-03 (#376): the light → heavy hand-off.
 *
 * The light scan queued candidates to scripts/state/pending-candidates.json,
 * which is gitignored, so the heavy scan's fresh checkout never had it: 0 of
 * 649 URLs the light scan marked update/defer ever became an event source.
 * These tests pin where the queue lives, that it is committed (since ADR-0005
 * to state/light-scan, not main), that the heavy scan pulls it, that the heavy
 * scan has its own `seen`, and that each state file has one writer.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { relative, join } from 'node:path';
import { STATE_BRANCHES, ownerOf } from '../scripts/ci/state-branch.js';
import {
  PATHS,
  PRUNE_HOURS,
  PENDING_MAX_AGE_HOURS,
  splitPending,
  type PendingCandidate,
} from '../scripts/hourly-types.js';

const ROOT = join(__dirname, '..');
const rel = (p: string) => relative(ROOT, p);
const wf = (name: string) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8');
const step = (src: string, name: string) => src.split(/\n\s+- name: /).find((s) => s.startsWith(name));

describe('light → heavy queue location', () => {
  it('lives in public/_hourly/, next to the other scan state', () => {
    expect(rel(PATHS.pendingCandidates)).toBe('public/_hourly/pending-candidates.json');
    expect(rel(PATHS.heavyState)).toBe('public/_hourly/heavy-state.json');
  });

  // A gitignored queue never reached the heavy scan's checkout (#376). Since
  // ADR-0005 it is gitignored on purpose, and committed to state/light-scan
  // instead, which the heavy scan pulls before it polls.
  it('is committed to a state branch the heavy scan pulls before polling, not to main', () => {
    expect(ownerOf('pending-candidates.json')).toBe('light-scan');
    expect(ownerOf('heavy-state.json')).toBe('hourly-scan');
    for (const p of [PATHS.pendingCandidates, PATHS.heavyState]) {
      const r = spawnSync('git', ['check-ignore', '-q', '--no-index', rel(p)], { cwd: ROOT });
      // check-ignore exits 0 when the path IS ignored.
      expect(r.status, `${rel(p)} must be ignored on main`).toBe(0);
    }
    const heavy = wf('hourly-scan.yml');
    const pullAt = heavy.indexOf('npx tsx scripts/ci/state-branch.ts pull light-scan hourly-scan\n');
    expect(pullAt).toBeGreaterThan(0);
    expect(pullAt).toBeLessThan(heavy.indexOf('- name: Poll news sources'));
    expect(STATE_BRANCHES['light-scan'].workflow).toBe('light-scan.yml');
  });
});

describe('splitPending', () => {
  const now = new Date('2026-12-08T12:00:00Z');
  const e = (url: string, recordedAt: string): PendingCandidate => ({
    candidate: { title: url, url, source: 's', timestamp: recordedAt, matchedTracker: 't', feedOrigin: 'rss' },
    score: 0.5,
    recordedAt,
  });

  it('removes what the heavy scan triaged and what waited too long, keeps the rest', () => {
    const out = splitPending(
      [e('https://a', '2026-12-08T11:00:00Z'), e('https://b', '2026-12-08T11:00:00Z'), e('https://c', '2026-12-06T11:00:00Z')],
      new Set(['https://b']),
      now,
    );
    expect(out.waiting.map((x) => x.candidate.url)).toEqual(['https://a']);
    expect(out.consumed.map((x) => x.candidate.url)).toEqual(['https://b']);
    expect(out.expired.map((x) => x.candidate.url)).toEqual(['https://c']);
  });

  it('never keeps a queue entry longer than the heavy scan remembers triaging it', () => {
    // A consumed entry is recognised by its URL in the heavy `seen`; if the
    // queue outlived that memory the entry would be triaged a second time.
    expect(PENDING_MAX_AGE_HOURS).toBeLessThanOrEqual(PRUNE_HOURS);
  });
});

describe('workflow commit steps', () => {
  it('light-scan.yml pushes the queue to its state branch and fails when it is missing after a successful scan', () => {
    const commit = step(wf('light-scan.yml'), 'Commit pending-candidates');
    expect(commit, 'light-scan commit step').toBeDefined();
    expect(commit).toMatch(/if \[ "\$SCAN_OUTCOME" = "success" \]; then\n\s+checks=\(--require pending-candidates\.json --changed alerts\.json\)/);
    expect(commit).toMatch(/npx tsx scripts\/ci\/state-branch\.ts push light-scan "\$\{checks\[@\]\}"/);
    expect(commit).toContain('SCAN_OUTCOME: ${{ steps.scan.outcome }}');
    // The only thing it commits to main is a thawed tracker.json (#613); no
    // file of public/_hourly/ is ever staged there (ADR-0005).
    expect(commit!.split('\n').filter((l) => /\bgit (add|commit)\b/.test(l)).map((l) => l.trim())).toEqual([
      'trackers/*/tracker.json) git add -- "$f" && staged=1 ;;',
      expect.stringMatching(/^git commit -m "chore\(freezer\): thaw /),
    ]);
    expect(commit).not.toMatch(/git add[^\n]*_hourly/);
    expect(commit).not.toContain('scripts/state/pending-candidates.json');
  });

  it('hourly-scan.yml pushes only its own branch, never the light scan\'s state.json, queue or triage-log.json', () => {
    const commit = step(wf('hourly-scan.yml'), 'Commit state');
    expect(commit, 'hourly-scan "Commit state" step').toBeDefined();
    const pushes = commit!.split('\n').filter((l) => /state-branch\.ts push/.test(l)).map((l) => l.trim());
    expect(pushes).toEqual(['npx tsx scripts/ci/state-branch.ts push hourly-scan "${checks[@]}"']);
    expect(commit).not.toMatch(/\bgit (add|commit|push)\b/);
    // lastHeavyScan changes on every run: a poll that did not rewrite it fails the step.
    expect(commit).toMatch(/POLL_OUTCOME" = "success" \]; then\n\s+checks\+=\(--changed heavy-state\.json\)/);
    // P-09: decisions recorded but not written fails the job, after the state lands.
    expect(commit).toMatch(/steps\.triage-log\.outputs\.recorded/);
    // ...and so do the decision-model prefilter's discards.
    expect(commit).toMatch(/steps\.decider-prefilter\.outputs\.recorded/);
    expect(commit).toMatch(/TRIAGE_RECORDED:-0\}" -gt 0 \] \|\| \[ "\$\{PREFILTER_RECORDED:-0\}" -gt 0 \]; then\n\s+checks\+=\(--changed heavy-triage\.json\)/);
    expect(commit).not.toMatch(/triage-log\.json/);
  });

  // P-09: the heavy scan's decisions go to the audit trail; the old
  // public/_hourly/discarded/ log was never committed and judged a candidate
  // by whether its tracker got any update.
  it('hourly-scan.yml records triage decisions with record-heavy-triage.ts and no longer writes discarded/', () => {
    const src = wf('hourly-scan.yml');
    const rec = step(src, 'Record triage decisions');
    expect(rec, '"Record triage decisions" step').toBeDefined();
    expect(rec).toContain('id: triage-log');
    expect(rec).toContain('npx tsx scripts/record-heavy-triage.ts /tmp/hourly-candidates.json /tmp/hourly-action-plan.json');
    expect(rec).toContain('continue-on-error: true');
    expect(src).not.toMatch(/['"]public\/_hourly\/discarded['"]/);
    // It runs after the plan is parsed and before the commit.
    expect(src.indexOf('- name: Parse triage results')).toBeLessThan(src.indexOf('- name: Record triage decisions'));
    expect(src.indexOf('- name: Record triage decisions')).toBeLessThan(src.indexOf('- name: Commit state'));
  });

  it('the heavy scan script writes neither state.json nor the queue', () => {
    const src = readFileSync(join(ROOT, 'scripts/hourly-scan.ts'), 'utf8');
    expect(src).not.toMatch(/\bsaveState\(/);
    expect(src).not.toMatch(/\bsavePending\(/);
    expect(src).not.toMatch(/writeFileSync\(\s*pendingPath/);
  });
});
