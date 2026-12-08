import { describe, it, expect } from 'vitest';
import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  readingFromMessages, levelOf, normalizeUtilization, effectiveIntervalDays, applyGuard, parseExecutionFile,
  recordReading, SLOW_INTERVAL_DAYS,
} from './quota';

// Shape of the SDK message as written to claude-code-action's execution file
// (SDKRateLimitEvent in @anthropic-ai/claude-agent-sdk), values from the
// 2026-12-06 audit sample.
const event = (info: Record<string, unknown>) => ({ type: 'rate_limit_event', rate_limit_info: info, uuid: 'u', session_id: 's' });
const NOW = '2026-12-08T14:00:00.000Z';

describe('readingFromMessages', () => {
  it('reads utilization, window and reset from the rate_limit_event', () => {
    const r = readingFromMessages([
      { type: 'system', subtype: 'init' },
      event({ status: 'allowed_warning', utilization: 0.98, rateLimitType: 'seven_day', resetsAt: 1765159200, overageStatus: 'rejected' }),
      { type: 'result', subtype: 'success' },
    ], 'nightly', NOW);
    expect(r).toMatchObject({ level: 'critical', utilization: 0.98, rateLimitType: 'seven_day', overageStatus: 'rejected', resetsAt: '2025-12-08T02:00:00.000Z' });
  });

  it('keeps the worst event of a session, not the last', () => {
    const r = readingFromMessages([event({ status: 'allowed_warning', utilization: 0.96 }), event({ status: 'allowed_warning', utilization: 0.86 })], 's', NOW);
    expect(r.utilization).toBe(0.96);
  });

  it('a session with no event is unknown, never ok', () => {
    expect(readingFromMessages([{ type: 'result' }], 's', NOW).level).toBe('unknown');
  });
});

describe('levelOf', () => {
  it('maps the thresholds and the cut-off', () => {
    expect(levelOf({ status: 'rejected', utilization: null })).toBe('rejected');
    expect(levelOf({ status: 'allowed_warning', utilization: 0.95 })).toBe('critical');
    expect(levelOf({ status: 'allowed_warning', utilization: 0.85 })).toBe('warn');
    expect(levelOf({ status: 'allowed_warning', utilization: 0.84 })).toBe('ok');
    // Below the warning band the CLI reports no number: allowed is still a real "ok".
    expect(levelOf({ status: 'allowed', utilization: null })).toBe('ok');
    expect(levelOf({ status: 'allowed_warning', utilization: null })).toBe('warn');
    expect(levelOf({ status: null, utilization: null })).toBe('unknown');
  });
  it('accepts percentages too', () => {
    expect(normalizeUtilization(97)).toBe(0.97);
    expect(normalizeUtilization(0.5)).toBe(0.5);
    expect(normalizeUtilization('x')).toBeNull();
  });
});

describe('guard', () => {
  it('uses the same cadence rule as the resolve step', () => {
    expect(effectiveIntervalDays({ ai: { updateIntervalDays: 7 } }, {})).toBe(7);
    expect(effectiveIntervalDays({ ai: { updatePolicy: { escalation: [1, 3, 7, 14] } } }, { consecutiveQuietRuns: 2 })).toBe(7);
    expect(effectiveIntervalDays({ ai: { updatePolicy: { escalation: [1, 3] } } }, { consecutiveQuietRuns: 9 })).toBe(3);
    expect(effectiveIntervalDays({}, {})).toBe(1);
  });

  it('drops slow trackers only from critical up', () => {
    const interval = (s: string) => (s.startsWith('slow') ? SLOW_INTERVAL_DAYS : 1);
    const slugs = ['live-a', 'slow-b', 'live-c', 'slow-d'];
    expect(applyGuard(slugs, 'warn', interval)).toEqual({ keep: slugs, skipped: [] });
    expect(applyGuard(slugs, 'unknown', interval).skipped).toEqual([]);
    expect(applyGuard(slugs, 'critical', interval)).toEqual({ keep: ['live-a', 'live-c'], skipped: ['slow-b', 'slow-d'] });
    expect(applyGuard(slugs, 'rejected', interval).skipped).toEqual(['slow-b', 'slow-d']);
  });
});

describe('parseExecutionFile', () => {
  it('reads the JSON array and JSON lines', () => {
    expect(parseExecutionFile('[{"type":"a"},{"type":"b"}]')).toHaveLength(2);
    expect(parseExecutionFile('{"type":"a"}\n{"type":"b"}\nnot json')).toHaveLength(2);
    expect(parseExecutionFile('')).toEqual([]);
  });
});

describe('recordReading', () => {
  it('appends and bounds the history', () => {
    let s = null as ReturnType<typeof recordReading> | null;
    for (let i = 0; i < 130; i++) s = recordReading(s, readingFromMessages([], `r${i}`, NOW), NOW);
    expect(s!.history).toHaveLength(120);
    expect(s!.latest?.source).toBe('r129');
  });
});

describe('CLI', () => {
  const run = (args: string[], env: Record<string, string> = {}) => {
    const dir = mkdtempSync(join(tmpdir(), 'quota-'));
    const out = join(dir, 'gh-output');
    writeFileSync(out, '');
    const r = spawnSync('npx', ['tsx', 'scripts/metrics/quota.ts', ...args], {
      encoding: 'utf8',
      env: { ...process.env, GITHUB_OUTPUT: out, TELEGRAM_BOT_TOKEN: '', TELEGRAM_ALERT_CHAT_ID: '', ...env },
    });
    return { ...r, outputs: readFileSync(out, 'utf8') };
  };

  it('read --fail-on-rejected fails the job only when the session was cut off', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quota-exec-'));
    const cut = join(dir, 'cut.json');
    writeFileSync(cut, JSON.stringify([event({ status: 'rejected', rateLimitType: 'seven_day' })]));
    const ok = join(dir, 'ok.json');
    writeFileSync(ok, JSON.stringify([event({ status: 'allowed' })]));
    const a = run(['read', '--file', cut, '--fail-on-rejected']);
    expect(a.status).toBe(1);
    expect(a.outputs).toContain('level=rejected');
    expect(run(['read', '--file', ok, '--fail-on-rejected']).status).toBe(0);
    expect(run(['read', '--file', join(dir, 'missing.json'), '--fail-on-rejected']).outputs).toContain('level=unknown');
  }, 30_000);

  it('guard filters slugs_json at 0.95 and warns that the alert had no credentials', () => {
    const dir = mkdtempSync(join(tmpdir(), 'quota-guard-'));
    for (const [slug, cfg] of [['live', { ai: { updateIntervalDays: 1 } }], ['slow', { ai: { updateIntervalDays: 30 } }]] as const) {
      mkdirSync(join(dir, slug, 'data'), { recursive: true });
      writeFileSync(join(dir, slug, 'tracker.json'), JSON.stringify(cfg));
    }
    const reading = join(dir, 'reading.json');
    writeFileSync(reading, JSON.stringify(readingFromMessages([event({ status: 'allowed_warning', utilization: 0.97 })], 'probe', NOW)));
    const r = run(['guard', '--reading', reading, '--slugs-json', '["live","slow"]', '--trackers-dir', dir]);
    expect(r.status).toBe(0);
    expect(r.outputs).toContain('slugs_json=["live"]');
    expect(r.outputs).toContain('skipped=slow');
    expect(r.stdout).toContain('alert not sent');
    // A hand-picked run is left alone.
    expect(run(['guard', '--reading', reading, '--slugs-json', '["live","slow"]', '--trackers-dir', dir, '--manual']).outputs).toContain('slugs_json=["live","slow"]');
  }, 30_000);
});
