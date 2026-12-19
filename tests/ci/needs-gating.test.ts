/**
 * A job's `if:` without a status function carries an implicit `success()`,
 * so when a job it `needs:` was skipped, it is skipped too: no error, no red
 * run, nothing published. That is how the daily progress brief went silent
 * on 2026-12-17 (#643): `video-progress` needed `video`, and since #628 the
 * `video` job is skipped unless VIDEO_FORMAT is legacy.
 *
 * Rule: a job that publishes or commits and needs a job that can be skipped
 * (it has an `if:`, or needs one that can) says what it wants:
 *   - its `if:` contains `!cancelled()` (a status function, so a skipped
 *     dependency does not skip it silently, and a cancelled run does not
 *     publish half its work), and
 *   - each such dependency's result is checked explicitly, as
 *     `needs.<dep>.result` in the job's `if:` or in a step's `if:`.
 * Failure notifiers (`if: failure()` / `cancelled()` without `always()` or
 * `!cancelled()`) are exempt: the status function already decides for them.
 *
 * PENDING lists jobs another change owns: warned, not failed, until fixed
 * there (the update-data / hourly-scan / kpi-refresh entries were, in wave 2).
 * PENDING lists jobs in update-data.yml / hourly-scan.yml / kpi-refresh.yml,
 * which this change does not edit: warned, not failed, until fixed there.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';

const WF = '.github/workflows';

/** What counts as publishing or committing. */
const PUBLISHES = new RegExp(
  [
    String.raw`\bgit push\b`,
    String.raw`\bgit commit\b`,
    String.raw`push-state\.sh`,
    String.raw`hourly-push\.sh`,
    String.raw`state-branch\.ts push`,
    String.raw`gh workflow run`,
    String.raw`gh release (create|upload|edit|delete)`,
    String.raw`gh (issue|pr) (create|comment|edit|close)`,
    String.raw`actions/deploy-pages`,
    String.raw`docker/build-push-action`,
    String.raw`wrangler deploy`,
    String.raw`publish-alerts\.ts`,
    String.raw`bluesky-post\.ts`,
    String.raw`post-social-queue\.ts`,
    String.raw`post-video-social\.ts`,
    String.raw`telegram-notify\.ts`,
    String.raw`api\.telegram\.org/bot[^/]*/send`,
  ].join('|'),
);

/** Known violations in files another change owns (job key → what to change). Empty: keep it so. */
const PENDING: Record<string, string> = {};
/** Known violations in files this change does not edit (job key → what to change). */
const PENDING: Record<string, string> = {
  'hourly-scan.yml#act': "if: ${{ !cancelled() && needs.scan.result == 'success' && needs.scan.outputs.has_actions == 'true' }}",
  'hourly-scan.yml#trigger-deploy': "always() → !cancelled(), so a cancelled heavy scan does not deploy",
  'hourly-scan.yml#metrics-index': "always() → !cancelled(), and name needs.trigger-deploy.result (or drop the ordering need)",
  'kpi-refresh.yml#finalize': "always() → !cancelled(), and check needs.refresh.result",
  'update-data.yml#finalize': "always() → !cancelled(), and check needs.update.result",
};

interface Step { if?: string; run?: string; uses?: string; with?: unknown }
interface Job { if?: string | boolean; needs?: string | string[]; steps?: Step[]; uses?: string }

interface Violation { key: string; reason: string }

const needsOf = (j: Job): string[] => (j.needs == null ? [] : Array.isArray(j.needs) ? j.needs : [j.needs]);

/** The gating violations of one parsed workflow. */
function needsViolations(file: string, jobs: Record<string, Job>): Violation[] {
  const memo = new Map<string, boolean>();
  const skippable = (id: string, seen = new Set<string>()): boolean => {
    if (memo.has(id)) return memo.get(id)!;
    const j = jobs[id];
    if (!j || seen.has(id)) return false;
    seen.add(id);
    const r = j.if != null || needsOf(j).some((d) => skippable(d, seen));
    memo.set(id, r);
    return r;
  };
  const out: Violation[] = [];
  for (const [id, job] of Object.entries(jobs)) {
    const optional = needsOf(job).filter((d) => skippable(d));
    if (!optional.length) continue;
    const body = JSON.stringify({ steps: job.steps ?? [], uses: job.uses ?? '' });
    if (!PUBLISHES.test(body) && !job.uses) continue;
    const cond = String(job.if ?? '');
    const notifier = /\bfailure\(\)|\bcancelled\(\)/.test(cond) && !/always\(\)|!\s*cancelled\(\)/.test(cond);
    if (notifier) continue;
    const key = `${file}#${id}`;
    if (!/!\s*cancelled\(\)/.test(cond)) {
      out.push({ key, reason: `needs ${optional.join(', ')} (can be skipped) but its if: has no !cancelled(): ${cond || '(none: implicit success())'}` });
      continue;
    }
    const conditions = [cond, ...(job.steps ?? []).map((s) => String(s.if ?? ''))].join('\n');
    const unchecked = optional.filter((d) => !conditions.includes(`needs.${d}.result`));
    if (unchecked.length) out.push({ key, reason: `does not check needs.<dep>.result for ${unchecked.join(', ')}` });
  }
  return out;
}

function allViolations(): Violation[] {
  return readdirSync(WF)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'))
    .sort()
    .flatMap((file) => needsViolations(file, ((parse(readFileSync(join(WF, file), 'utf8')) as { jobs?: Record<string, Job> })?.jobs ?? {})));
}

describe('needsViolations (the rule itself)', () => {
  const pub = [{ run: 'git push origin HEAD' }];
  it('flags a publisher that a skipped dependency would skip silently (#643)', () => {
    const v = needsViolations('x.yml', {
      video: { if: "vars.VIDEO_FORMAT == 'legacy'", steps: [] },
      progress: { needs: 'video', if: "github.event_name != 'push'", steps: pub },
    });
    expect(v.map((x) => x.key)).toEqual(['x.yml#progress']);
  });

  it('accepts !cancelled() with the result checked in the job or in a step', () => {
    expect(needsViolations('x.yml', {
      video: { if: 'false', steps: [] },
      progress: { needs: 'video', if: "${{ !cancelled() && needs.video.result != 'cancelled' }}", steps: pub },
    })).toEqual([]);
    expect(needsViolations('x.yml', {
      a: { if: 'false', steps: [] },
      commit: { needs: ['a'], if: '${{ !cancelled() }}', steps: [{ if: "needs.a.result != 'skipped'", run: 'echo' }, ...pub] },
    })).toEqual([]);
  });

  it('wants the result even under !cancelled(), and !cancelled() rather than always()', () => {
    const jobs = (cond: string) => ({ a: { if: 'false', steps: [] }, b: { needs: 'a', if: cond, steps: pub } });
    expect(needsViolations('x.yml', jobs('${{ !cancelled() }}'))[0].reason).toMatch(/needs.<dep>.result for a/);
    expect(needsViolations('x.yml', jobs("always() && needs.a.result == 'success'"))[0].reason).toMatch(/no !cancelled/);
  });

  it('ignores failure notifiers, non-publishers and dependencies that always run', () => {
    expect(needsViolations('x.yml', {
      a: { if: 'false', steps: [] },
      notify: { needs: 'a', if: 'failure() || cancelled()', steps: [{ run: 'bash scripts/ci/ops-alert.sh x' }] },
      build: { needs: 'a', steps: [{ run: 'npm test' }] },
      plain: { steps: [] },
      after: { needs: 'plain', steps: pub },
    })).toEqual([]);
  });

  it('treats a job that needs a skippable job as skippable itself', () => {
    const v = needsViolations('x.yml', {
      a: { if: 'false', steps: [] },
      b: { needs: 'a', steps: [] },
      c: { needs: 'b', steps: pub },
    });
    expect(v.map((x) => x.key)).toEqual(['x.yml#c']);
  });
});

describe('workflows: publishers do not depend on an optional job by accident', () => {
  const all = allViolations();

  it('every publisher that needs an optional job gates on !cancelled() and checks its result', () => {
    for (const v of all.filter((x) => PENDING[x.key])) console.warn(`[pending] ${v.key}: ${v.reason} — ${PENDING[v.key]}`);
    expect(all.filter((x) => !PENDING[x.key]).map((x) => `${x.key}: ${x.reason}`)).toEqual([]);
  });

  it('daily-video.yml video-progress keeps its explicit gate (#643)', () => {
    expect(all.find((v) => v.key === 'daily-video.yml#video-progress')).toBeUndefined();
  });
});
