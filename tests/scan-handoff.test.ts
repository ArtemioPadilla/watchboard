/**
 * P-03 (#376): the light → heavy hand-off.
 *
 * The light scan queued candidates to scripts/state/pending-candidates.json,
 * which is gitignored, so the heavy scan's fresh checkout never had it: 0 of
 * 649 URLs the light scan marked update/defer ever became an event source.
 * These tests pin where the queue lives, that it is committed, that the heavy
 * scan has its own `seen`, and that each state file has one writer.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { relative, join } from 'node:path';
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
  it('lives in public/_hourly/, next to the other committed scan state', () => {
    expect(rel(PATHS.pendingCandidates)).toBe('public/_hourly/pending-candidates.json');
    expect(rel(PATHS.heavyState)).toBe('public/_hourly/heavy-state.json');
  });

  it('is not gitignored (a gitignored queue never reaches the heavy scan checkout)', () => {
    for (const p of [PATHS.pendingCandidates, PATHS.heavyState]) {
      const r = spawnSync('git', ['check-ignore', '-q', '--no-index', rel(p)], { cwd: ROOT });
      // check-ignore exits 0 when the path IS ignored, 1 when it is not.
      expect(r.status, `${rel(p)} must not be ignored`).toBe(1);
    }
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
  it('light-scan.yml stages the queue and fails when it is not tracked after a successful scan', () => {
    const commit = step(wf('light-scan.yml'), 'Commit pending-candidates');
    expect(commit, 'light-scan commit step').toBeDefined();
    expect(commit).toMatch(/for f in [^;]*public\/_hourly\/pending-candidates\.json[^;]*; do\n\s+\[ -f "\$f" \] && git add "\$f"/);
    expect(commit).toMatch(
      /steps\.scan\.outcome \}\}" = "success" \]; then\n\s+git ls-files --error-unmatch public\/_hourly\/pending-candidates\.json/,
    );
    expect(commit).not.toContain('scripts/state/pending-candidates.json');
  });

  it('hourly-scan.yml commits only its own files, never the light scan\'s state.json, queue or triage-log.json', () => {
    const commit = step(wf('hourly-scan.yml'), 'Commit state');
    expect(commit, 'hourly-scan "Commit state" step').toBeDefined();
    const adds = commit!.split('\n').filter((l) => /git add /.test(l)).map((l) => l.trim());
    expect(adds).toEqual([
      'git add public/_hourly/heavy-state.json',
      '[ -f public/_hourly/heavy-triage.json ] && git add public/_hourly/heavy-triage.json',
    ]);
    expect(commit).toMatch(/heavy-state\.json was not staged/);
    // P-09: decisions recorded but not staged fails the job, after the state lands.
    expect(commit).toMatch(/steps\.triage-log\.outputs\.recorded/);
    expect(commit).toMatch(/heavy-triage\.json was not staged/);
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
