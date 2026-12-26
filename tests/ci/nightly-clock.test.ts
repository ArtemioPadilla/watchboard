// The nightly's own clock (data audit 2026-12-19, round 2, finding 1): the
// heavy scan's act job stamps update-log `lastRun` on every breaking update,
// and the nightly resolve skipped any tracker whose lastRun was under a day
// old, so iran-conflict had no nightly from 2026-11-24 to 2026-12-19 (no KPI
// pass, no hero step). `lastNightlyRun` is written by update-data.yml alone
// and the resolve reads it, falling back to lastRun for a log written before
// the field existed.
import { describe, it, expect } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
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

  it('the resolve caps the cadence list (whole intervals overdue, then activity) and defers the rest', { timeout: 120_000 }, () => {
    const s = step(nightly, 'Resolve eligible trackers');
    expect(s).toContain('NIGHTLY_MAX_TRACKERS: ${{ vars.NIGHTLY_MAX_TRACKERS || steps.savings.outputs.nightly_max }}');
    // The default leaves room for the 61 due on the first night of lastNightlyRun.
    expect(s).toContain('MAX_NIGHTLY="${NIGHTLY_MAX_TRACKERS:-45}"');
    expect(s).toContain('|| MAX_NIGHTLY=45');
    // Runs the cap block exactly as the workflow has it, in a repository
    // where `a` is quiet and `b`, `c`, `d` filed events this week.
    const root = mkdtempSync(join(tmpdir(), 'nightly-cap-'));
    for (const d of ['scripts', 'src', 'node_modules']) symlinkSync(join(ROOT, d), join(root, d));
    for (const f of ['package.json', 'tsconfig.json']) symlinkSync(join(ROOT, f), join(root, f));
    const today = new Date().toISOString().slice(0, 10);
    for (const [slug, n] of [['a', 0], ['b', 1], ['c', 3], ['d', 2]] as const) {
      mkdirSync(join(root, 'trackers', slug, 'data', 'events'), { recursive: true });
      writeFileSync(join(root, 'trackers', slug, 'tracker.json'), JSON.stringify({ slug, status: 'active' }));
      writeFileSync(join(root, 'trackers', slug, 'data', 'events', `${today}.json`), JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: `${slug}-${i}` }))));
    }
    const block = s.slice(s.indexOf('MAX_NIGHTLY="${NIGHTLY_MAX_TRACKERS'), s.indexOf('# ── Activity pulse'));
    const script = (list: string, max = '') =>
      `set -eo pipefail\nGITHUB_STEP_SUMMARY=${join(root, 'summary.md')}\nNIGHTLY_MAX_TRACKERS='${max}'\nDUE_LIST=$'${list}'\n${block.replace(/^ {10}/gm, '')}\necho "SLUGS=[$SLUGS] DEFERRED=[$DEFERRED]"`;
    const run = (list: string, max?: string) => {
      const r = spawnSync('bash', ['-c', script(list, max)], { encoding: 'utf8', cwd: root });
      expect(r.status, r.stderr).toBe(0);
      const m = r.stdout.match(/SLUGS=\[(.*)\] DEFERRED=\[(.*)\]/)!;
      return { slugs: m[1], deferred: m[2], out: r.stdout };
    };
    try {
      expect(run('').slugs).toBe('');
      // Under the cap everything runs (no ordering decision, no tsx).
      expect(run('1200 a\\n999999 b\\n').slugs).toBe('b a');
      expect(run('1000 a\\n3000 b\\n', 'junk').slugs).toBe('b a');
      // Over the cap: `b` missed three visits and goes first; among the
      // merely due, `c` (3 events) and `d` (2) run and quiet `a` waits,
      // although `a` is first by slug and has the highest exact ratio.
      const over = run('1040 a\\n3000 b\\n1010 c\\n1000 d\\n', '3');
      expect(over.slugs).toBe('b c d');
      expect(over.deferred).toBe('a');
      expect(readFileSync(join(root, 'summary.md'), 'utf8')).toContain('4 trackers due by cadence, cap 3. Deferred to the next night: a');
      // nightly-order.ts unavailable: the night is still capped, by ratio alone.
      rmSync(join(root, 'scripts'));
      mkdirSync(join(root, 'scripts'));
      const failed = run('1040 a\\n3000 b\\n1010 c\\n1000 d\\n', '3');
      expect(failed.out).toContain('::warning::nightly-order.ts failed');
      expect(failed.slugs).toBe('b a c');
      expect(failed.deferred).toBe('d');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
