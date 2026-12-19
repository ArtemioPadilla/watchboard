// The nightly's own clock (data audit 2026-12-19, round 2, finding 1): the
// heavy scan's act job stamps update-log `lastRun` on every breaking update,
// and the nightly resolve skipped any tracker whose lastRun was under a day
// old, so iran-conflict had no nightly from 2026-11-24 to 2026-12-19 (no KPI
// pass, no hero step). `lastNightlyRun` is written by update-data.yml alone
// and the resolve reads it, falling back to lastRun for a log written before
// the field existed.
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const ROOT = resolve(__dirname, '../..');
const WF = join(ROOT, '.github/workflows');
const read = (f: string) => readFileSync(f, 'utf8');
const step = (src: string, name: string) => {
  const s = src.split(/\n\s+- name: /).find((x) => x.startsWith(`${name}\n`));
  expect(s, name).toBeDefined();
  return s as string;
};

describe('lastNightlyRun', () => {
  const nightly = read(join(WF, 'update-data.yml'));

  it('the nightly resolve reads the nightly clock, falling back to lastNightlyRun, then lastRun', () => {
    const s = step(nightly, 'Resolve eligible trackers');
    expect(s).toContain("npx tsx scripts/nightly-clock.ts > /tmp/nightly-clock.json 2>/dev/null || echo '{}' > /tmp/nightly-clock.json");
    expect(s).toContain("console.log(clock['$SLUG'] || log.lastNightlyRun || log.lastRun || '');");
    expect(s).not.toMatch(/console\.log\(log\.lastRun \|\| ''\)/);
  });

  it('"Stamp update-log" writes it with lastRun, after a successful update only', () => {
    const s = step(nightly, 'Stamp update-log');
    expect(s).toMatch(/if: success\(\)/);
    expect(s).toContain("log.lastRun = '$NOW';");
    expect(s).toContain("log.lastNightlyRun = '$NOW';");
  });

  it('no other workflow writes it (the heavy scan stamps lastRun only)', () => {
    for (const f of readdirSync(WF).filter((x) => /\.ya?ml$/.test(x) && x !== 'update-data.yml')) {
      expect(read(join(WF, f)), f).not.toMatch(/lastNightlyRun\s*=/);
    }
    expect(read(join(WF, 'hourly-scan.yml'))).toMatch(/log\.lastRun = new Date\(\)\.toISOString\(\);/);
  });

  it('no script assigns it either (draft approval only deletes it)', () => {
    const hits = spawnSync('git', ['grep', '-n', '-E', 'lastNightlyRun\\s*=[^=]', '--', 'scripts', 'src', 'mcp', 'worker'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
    expect(hits).toBe('');
  });

  it('readers that mean "the last nightly" use it: review window, story-queue hints', () => {
    expect(read(join(ROOT, 'scripts/generate-review-manifest.ts'))).toContain('lastNightlyRun(log, nightlyRuns.get(slug))');
    expect(read(join(ROOT, 'scripts/story-queue.ts'))).toContain('lastNightlyRun(log, nightlyRuns.get(slug))');
    expect(read(join(ROOT, 'scripts/ci/draft-tracker.ts'))).toContain('delete log.lastNightlyRun;');
  });

  it('the resolve caps the cadence list, most overdue first, and defers the rest', () => {
    const s = step(nightly, 'Resolve eligible trackers');
    expect(s).toContain('NIGHTLY_MAX_TRACKERS: ${{ vars.NIGHTLY_MAX_TRACKERS }}');
    // Runs the cap block exactly as the workflow has it, with bash -e -o pipefail.
    const block = s.slice(s.indexOf('MAX_NIGHTLY="${NIGHTLY_MAX_TRACKERS'), s.indexOf('# ── Activity pulse'));
    const script = (list: string, max = '') =>
      `set -eo pipefail\nGITHUB_STEP_SUMMARY=/dev/null\nNIGHTLY_MAX_TRACKERS='${max}'\nDUE_LIST=$'${list}'\n${block.replace(/^ {10}/gm, '')}\necho "SLUGS=[$SLUGS]"`;
    const run = (list: string, max?: string) => {
      const r = spawnSync('bash', ['-c', script(list, max)], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(0);
      return r.stdout.match(/SLUGS=\[(.*)\]/)![1];
    };
    expect(run('')).toBe('');
    expect(run('1200 a\\n999999 b\\n')).toBe('b a');
    expect(run('1000 a\\n3000 b\\n2000 c\\n', '2')).toBe('b c');
    expect(run('1000 a\\n3000 b\\n', 'junk')).toBe('b a');
  });
});
