/**
 * The decision model on the runners: the shared decider-serve action (its
 * readiness wait, which used to abort every probe on a cold CPU), the shadow
 * workflow that uses it (docs/proposals/decision-models.md).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { parse } from 'yaml';

const ROOT = join(__dirname, '..', '..');
const ACTION_DIR = join(ROOT, '.github/actions/decider-serve');
const WF = (name: string) => readFileSync(join(ROOT, '.github/workflows', name), 'utf8');

interface Step { name?: string; id?: string; if?: string; run?: string; uses?: string; with?: Record<string, string>; env?: Record<string, string>; ['continue-on-error']?: boolean; ['timeout-minutes']?: number }

const action = parse(readFileSync(join(ACTION_DIR, 'action.yml'), 'utf8')) as {
  inputs: Record<string, { default: string }>;
  outputs: Record<string, { value: string }>;
  runs: { using: string; steps: Step[] };
};
const shadow = parse(WF('decider-shadow.yml')) as { jobs: { shadow: { env: Record<string, string>; steps: Step[] } } };

describe('decider-serve action', () => {
  it('is a composite action whose defaults are the pins decider-shadow.yml runs', () => {
    expect(action.runs.using).toBe('composite');
    const env = shadow.jobs.shadow.env;
    expect(action.inputs.model.default).toBe(env.DECIDER_MODEL);
    expect(action.inputs.revision.default).toBe(env.DECIDER_REVISION);
    expect(action.inputs.version.default).toBe(env.STRANDS_DECIDER_VERSION);
    expect(Object.keys(action.outputs).sort()).toEqual(['model', 'revision', 'url']);
  });

  it('installs CPU-only torch before the package and serves bf16 on the CPU', () => {
    const run = action.runs.steps.map((s) => s.run ?? '').join('\n');
    expect(run).toMatch(/--index-url https:\/\/download\.pytorch\.org\/whl\/cpu torch torchvision[\s\S]*strands-decider==\$\{STRANDS_DECIDER_VERSION\}/);
    expect(run).toMatch(/strands-decider" serve "\$DECIDER_MODEL"[\s\S]*--revision "\$DECIDER_REVISION"[\s\S]*--device cpu --dtype bfloat16/);
    expect(run).toContain('wait-ready.sh');
    // Inputs reach the scripts through env only.
    expect(run).not.toContain('${{');
  });

  it('never probes readiness with a short timeout against /v1/systemone', () => {
    const sh = readFileSync(join(ACTION_DIR, 'wait-ready.sh'), 'utf8');
    expect(sh).toMatch(/curl -sf -m 5 -o \/dev\/null "\$url\/health"/);
    expect(sh).toMatch(/curl -sf -m "\$warmup_timeout"[^\n]*\/v1\/systemone/);
    expect(sh).toMatch(/DECIDER_WARMUP_TIMEOUT_S:-300/);
    expect(sh).toMatch(/DECIDER_READY_TIMEOUT_S:-600/);
  });
});

// ── wait-ready.sh against a fake server ─────────────────────────────────

/** /health answers 503 `healthFailures` times, then 200; /v1/systemone answers after `firstPassMs`. */
async function fakeServer(healthFailures: number, firstPassMs: number): Promise<{ url: string; calls: string[]; close: () => Promise<void> }> {
  const calls: string[] = [];
  let health = 0;
  const server: Server = createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url === '/health') {
      res.statusCode = health++ < healthFailures ? 503 : 200;
      res.end('{}');
      return;
    }
    req.resume();
    setTimeout(() => res.end('{"answers":{}}'), firstPassMs);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${addr.port}`,
    calls,
    close: () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); }),
  };
}

function waitReady(env: Record<string, string>): Promise<{ code: number; out: string }> {
  return new Promise((resolve) => {
    execFile('bash', [join(ACTION_DIR, 'wait-ready.sh')], { env: { PATH: process.env.PATH ?? '', DECIDER_PROBE_INTERVAL_S: '0.1', ...env } }, (err, stdout, stderr) =>
      resolve({ code: err ? Number((err as { code?: number }).code ?? 1) : 0, out: stdout + stderr }),
    );
  });
}

describe('wait-ready.sh', () => {
  it('waits on /health, then sends one warm-up that may take longer than any probe', async () => {
    // A first pass of 2.5 s: the old loop's probe timeout scaled down would abort it every time.
    const s = await fakeServer(3, 2500);
    try {
      const r = await waitReady({ DECIDER_URL: s.url, DECIDER_READY_TIMEOUT_S: '20', DECIDER_WARMUP_TIMEOUT_S: '10' });
      expect(r.out).toMatch(/warm-up answered/);
      expect(r.code).toBe(0);
      expect(s.calls.filter((c) => c === 'GET /health')).toHaveLength(4);
      expect(s.calls.filter((c) => c === 'POST /v1/systemone')).toHaveLength(1);
    } finally {
      await s.close();
    }
  }, 30_000);

  it('fails with the server log when the warm-up runs past its timeout', async () => {
    const s = await fakeServer(0, 3000);
    const log = join(mkdtempSync(join(tmpdir(), 'decider-')), 'serve.log');
    writeFileSync(log, 'loading checkpoint shards: 100%\nRuntimeError: out of memory\n');
    try {
      const r = await waitReady({ DECIDER_URL: s.url, DECIDER_WARMUP_TIMEOUT_S: '1', DECIDER_LOG: log });
      expect(r.code).toBe(1);
      expect(r.out).toMatch(/::error::the warm-up request/);
      expect(r.out).toContain('RuntimeError: out of memory');
    } finally {
      await s.close();
    }
  }, 30_000);

  it('stops waiting as soon as the server process has exited', async () => {
    const t = Date.now();
    // Nothing listens on port 9; pid 2147483646 does not exist.
    const r = await waitReady({ DECIDER_URL: 'http://127.0.0.1:9', DECIDER_PID: '2147483646', DECIDER_READY_TIMEOUT_S: '60' });
    expect(r.code).toBe(1);
    expect(r.out).toMatch(/exited before it answered \/health/);
    expect(Date.now() - t).toBeLessThan(10_000);
  }, 30_000);
});

// ── decider-shadow.yml ──────────────────────────────────────────────────

describe('decider-shadow.yml', () => {
  const steps = shadow.jobs.shadow.steps;
  const idx = (name: string) => steps.findIndex((s) => s.name === name);

  it('serves the model through the action, after freeing disk, and points the run at its URL', () => {
    const serve = steps[idx('Serve the decision model')];
    expect(serve).toMatchObject({ id: 'decider', uses: './.github/actions/decider-serve' });
    expect(serve.with).toEqual({ model: '${{ env.DECIDER_MODEL }}', revision: '${{ env.DECIDER_REVISION }}', version: '${{ env.STRANDS_DECIDER_VERSION }}' });
    expect(idx('Free disk space')).toBeGreaterThanOrEqual(0);
    expect(idx('Free disk space')).toBeLessThan(idx('Serve the decision model'));
    expect(steps[idx('Shadow run')].env?.DECIDER_URL).toBe('${{ steps.decider.outputs.url }}');
    expect(WF('decider-shadow.yml')).not.toMatch(/strands-decider" serve|curl -sf -m 10/);
  });
});
