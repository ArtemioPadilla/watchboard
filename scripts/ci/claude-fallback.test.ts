import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { fallbackSlugs, limitFrom } from '../lib/claude-fallback-limits';
import { decideFallback } from './claude-fallback';

describe('claude-fallback', () => {
  it('switches accounts only after the plan limit cut the session off, and only with a token', () => {
    expect(decideFallback({ rejected: false, hasToken: true }).fallback).toBe(false);
    expect(decideFallback({ rejected: true, hasToken: false }).fallback).toBe(false);
    expect(decideFallback({ rejected: true, hasToken: true }).fallback).toBe(true);
  });
  it('stays inside what the caller allows', () => {
    expect(decideFallback({ rejected: true, hasToken: true, allowed: false }).fallback).toBe(false);
    expect(decideFallback({ rejected: true, hasToken: true, index: 2, max: 3 }).fallback).toBe(true);
    expect(decideFallback({ rejected: true, hasToken: true, index: 3, max: 3 }).fallback).toBe(false);
    expect(decideFallback({ rejected: true, hasToken: true, index: 0, max: 0 }).fallback).toBe(false);
  });
  it('a limit is a whole number, else the default', () => {
    expect(limitFrom('0', 6)).toBe(0);
    expect(limitFrom('12', 6)).toBe(12);
    for (const bad of [undefined, '', '-1', '2.5', 'all']) expect(limitFrom(bad, 6)).toBe(6);
  });
  it('covers the shortest cadence first, then the order of the night', () => {
    const days: Record<string, number> = { slow: 7, a: 1, mid: 3, b: 1 };
    expect(fallbackSlugs(['slow', 'b', 'mid', 'a'], 3, (s) => days[s])).toEqual(['b', 'a', 'mid']);
    expect(fallbackSlugs(['a'], 0, () => 1)).toEqual([]);
  });

  const run = (messages: unknown[], hasToken: string, extra: string[] = []) => {
    const dir = mkdtempSync(join(tmpdir(), 'cf-'));
    const file = join(dir, 'execution.json');
    const out = join(dir, 'out');
    writeFileSync(file, JSON.stringify(messages));
    writeFileSync(out, '');
    writeFileSync(`${out}-env`, '');
    execFileSync('npx', ['tsx', 'scripts/ci/claude-fallback.ts', 'decide', '--execution', file, ...extra], {
      env: { ...process.env, HAS_FALLBACK_TOKEN: hasToken, GITHUB_OUTPUT: out, GITHUB_ENV: `${out}-env`, GITHUB_STEP_SUMMARY: '' },
    });
    const outputs = readFileSync(out, 'utf8');
    // The credential switch follows the decision, and is written only on a yes.
    expect(readFileSync(`${out}-env`, 'utf8')).toBe(outputs.includes('fallback=true') ? 'CLAUDE_ON_FALLBACK_TOKEN=true\n' : '');
    return outputs;
  };
  const rejected = [{ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', rateLimitType: 'seven_day', resetsAt: 1798423200 } }];

  it('reads the cut-off from the execution file', () => {
    expect(run(rejected, 'true')).toContain('fallback=true');
    expect(run(rejected, 'false')).toContain('fallback=false');
    expect(run(rejected, 'true', ['--allowed', 'false'])).toContain('fallback=false');
    // An unset repo variable arrives as an empty --max: the default (3) holds.
    expect(run(rejected, 'true', ['--index', '3', '--max', ''])).toContain('fallback=false');
  }, 30_000);
  it('a session that failed for any other reason does not switch accounts', () => {
    expect(run([{ type: 'result', subtype: 'error_max_turns', is_error: true }], 'true')).toContain('fallback=false');
  }, 30_000);
});
