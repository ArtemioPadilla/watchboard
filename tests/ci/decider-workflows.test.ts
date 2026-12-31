/**
 * The decision model on the runners: the shared decider-serve action (its
 * readiness wait, which used to abort every probe on a cold CPU), the shadow
 * workflow that uses it, and the heavy scan's prefilter wiring
 * (docs/proposals/decision-models.md).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile, execFileSync } from 'node:child_process';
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
const heavy = parse(WF('hourly-scan.yml')) as { jobs: { scan: { steps: Step[]; ['timeout-minutes']: number } } };

describe('decider-serve action', () => {
  it('is a composite action whose defaults are the pins decider-shadow.yml runs', () => {
    expect(action.runs.using).toBe('composite');
    const env = shadow.jobs.shadow.env;
    expect(action.inputs.model.default).toBe(env.DECIDER_MODEL);
    expect(action.inputs.revision.default).toBe(env.DECIDER_REVISION);
    expect(action.inputs.version.default).toBe(env.STRANDS_DECIDER_VERSION);
    expect(Object.keys(action.outputs).sort()).toEqual(['cpu', 'model', 'probe-seconds', 'revision', 'slow', 'url', 'warmup-seconds']);
  });

  it('installs CPU-only torch before the package and serves bf16 on the CPU', () => {
    const run = action.runs.steps.map((s) => s.run ?? '').join('\n');
    expect(run).toMatch(/--index-url https:\/\/download\.pytorch\.org\/whl\/cpu "torch==\$\{TORCH_VERSION\}" "torchvision==\$\{TORCHVISION_VERSION\}"[\s\S]*strands-decider==\$\{STRANDS_DECIDER_VERSION\}/);
    // Pinned (security audit round 3, N10): an exact CPU build of each, never "whatever the index has today".
    const env = action.runs.steps.find((s) => (s.run ?? '').includes('TORCH_VERSION'))!.env as Record<string, string>;
    expect(env.TORCH_VERSION).toMatch(/^\d+\.\d+\.\d+\+cpu$/);
    expect(env.TORCHVISION_VERSION).toMatch(/^\d+\.\d+\.\d+\+cpu$/);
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

// ── cpu-fit.sh: known before anything is installed ──────────────────────

describe('a runner whose CPU cannot serve the model', () => {
  const fit = (cpuinfo: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), 'decider-cpu-'));
    const info = join(dir, 'cpuinfo');
    const out = join(dir, 'output');
    if (cpuinfo !== null) writeFileSync(info, cpuinfo);
    writeFileSync(out, '');
    const stdout = execFileSync('bash', [join(ACTION_DIR, 'cpu-fit.sh')], { env: { PATH: process.env.PATH ?? '', DECIDER_CPUINFO: info, GITHUB_OUTPUT: out }, encoding: 'utf8' });
    return { stdout, out: readFileSync(out, 'utf8') };
  };
  // Shortened from the two kinds of runner GitHub hands out.
  const cpu = (name: string, flags: string) => `processor\t: 0\nmodel name\t: ${name}\nflags\t\t: fpu sse4_2 avx2 ${flags}\n\nprocessor\t: 1\nmodel name\t: ${name}\nflags\t\t: fpu sse4_2 avx2 ${flags}\n`;

  it('is told apart by its bf16 instructions', () => {
    expect(fit(cpu('A newer CPU', 'avx512f avx512_bf16')).out).toBe('fit=true\ncpu=A newer CPU\n');
    expect(fit(cpu('Another newer CPU', 'avx512f amx_bf16 amx_tile')).out).toBe('fit=true\ncpu=Another newer CPU\n');
    const old = fit(cpu('An older CPU', 'avx512f avx512_vnni'));
    expect(old.out).toBe('fit=false\ncpu=An older CPU\n');
    expect(old.stdout).toContain('CPU An older CPU, bf16 instructions: false');
  });

  it('counts as unable when its CPU cannot be read, without failing the step', () => {
    expect(fit(null).out).toBe('fit=false\ncpu=unknown\n');
  });

  it('installs, downloads and serves nothing, and tells the caller slow=true', () => {
    const [first, ...rest] = action.runs.steps;
    expect(first).toMatchObject({ id: 'cpu', run: 'bash "$GITHUB_ACTION_PATH/cpu-fit.sh"' });
    expect(first.if).toBeUndefined();
    expect(rest.length).toBeGreaterThanOrEqual(3);
    for (const s of rest) expect(s.if, s.name ?? s.uses).toBe("steps.cpu.outputs.fit == 'true'");
    expect(action.outputs.slow.value).toBe("${{ steps.cpu.outputs.fit != 'true' && 'true' || steps.serve.outputs.slow }}");
  });

  it('says which CPU it was and how long the warm-up took, in a warning', () => {
    const step = shadow.jobs.shadow.steps.find((s) => s.name === 'Stand down on a slow runner')!;
    expect(step.env).toEqual({
      CPU: '${{ steps.decider.outputs.cpu }}',
      WARMUP_S: '${{ steps.decider.outputs.warmup-seconds }}',
      PROBE_S: '${{ steps.decider.outputs.probe-seconds }}',
    });
    const say = (env: Record<string, string>) => {
      const summary = join(mkdtempSync(join(tmpdir(), 'decider-')), 'summary');
      return execFileSync('bash', ['-eo', 'pipefail', '-c', step.run!], { env: { PATH: process.env.PATH ?? '', GITHUB_STEP_SUMMARY: summary, ...env }, encoding: 'utf8' });
    };
    expect(say({ CPU: 'A slow CPU', WARMUP_S: '17', PROBE_S: '9' })).toMatch(/^::warning::.*A slow CPU.*warm-up 17 s, then 9 s/);
    expect(say({ CPU: 'An older CPU', WARMUP_S: '', PROBE_S: '' })).toMatch(/^::warning::.*An older CPU.*no bf16 instructions/);
  });

  it('makes the shadow run stand down and leaves the heavy scan its candidates', async () => {
    const steps = shadow.jobs.shadow.steps;
    expect(steps.find((s) => s.name === 'Stand down on a slow runner')!.if).toBe("format('{0}', steps.decider.outputs.slow) == 'true'");
    expect(steps.find((s) => s.name === 'Shadow run')!.if).toBe("format('{0}', steps.decider.outputs.slow) != 'true'");
    // The prefilter gets an empty URL from a successful step (scripts/decider/prefilter.test.ts).
    expect(heavy.jobs.scan.steps.find((s) => s.name === 'Decision-model prefilter')!.env?.DECIDER_URL).toBe('${{ steps.decider.outputs.url }}');
  });
});

// ── wait-ready.sh against a fake server ─────────────────────────────────

/** /health answers 503 `healthFailures` times, then 200; /v1/systemone answers after `firstPassMs`. */
async function fakeServer(healthFailures: number, firstPassMs: number, laterMs = 0): Promise<{ url: string; calls: string[]; close: () => Promise<void> }> {
  const calls: string[] = [];
  let health = 0;
  let posts = 0;
  const server: Server = createServer((req, res) => {
    calls.push(`${req.method} ${req.url}`);
    if (req.url === '/health') {
      res.statusCode = health++ < healthFailures ? 503 : 200;
      res.end('{}');
      return;
    }
    req.resume();
    setTimeout(() => res.end('{"answers":{}}'), posts++ === 0 ? firstPassMs : laterMs);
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
  it('waits on /health, then sends one warm-up that may take longer than any probe, then one speed probe', async () => {
    // A first pass of 2.5 s: the old loop's probe timeout scaled down would abort it every time.
    const s = await fakeServer(3, 2500);
    try {
      const r = await waitReady({ DECIDER_URL: s.url, DECIDER_READY_TIMEOUT_S: '20', DECIDER_WARMUP_TIMEOUT_S: '10' });
      expect(r.out).toMatch(/warm-up answered/);
      expect(r.code).toBe(0);
      expect(s.calls.filter((c) => c === 'GET /health')).toHaveLength(4);
      // The warm-up, then the speed probe.
      expect(s.calls.filter((c) => c === 'POST /v1/systemone')).toHaveLength(2);
      expect(r.out).toMatch(/speed probe answered in \d+ s \(slow=false\)/);
    } finally {
      await s.close();
    }
  }, 30_000);

  it('reports slow=true to the caller when a request after the warm-up is slow', async () => {
    // Two runs of 20 Dec 2026: the warm-up answered, then every request took over 60 s.
    const s = await fakeServer(0, 0, 2500);
    const out = join(mkdtempSync(join(tmpdir(), 'decider-')), 'output');
    writeFileSync(out, '');
    try {
      const r = await waitReady({ DECIDER_URL: s.url, DECIDER_SLOW_PROBE_S: '1', GITHUB_OUTPUT: out });
      expect(r.code).toBe(0);
      expect(r.out).toMatch(/::warning::the decision model answers slowly/);
      expect(readFileSync(out, 'utf8')).toMatch(/^slow=true\nwarmup_seconds=\d+\nprobe_seconds=\d+$/m);
    } finally {
      await s.close();
    }
  }, 30_000);

  it('reports slow=false on a runner that answers fast', async () => {
    const s = await fakeServer(0, 0, 0);
    const out = join(mkdtempSync(join(tmpdir(), 'decider-')), 'output');
    writeFileSync(out, '');
    try {
      const r = await waitReady({ DECIDER_URL: s.url, GITHUB_OUTPUT: out });
      expect(r.code).toBe(0);
      expect(readFileSync(out, 'utf8')).toMatch(/^slow=false$/m);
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

// ── hourly-scan.yml: the prefilter ──────────────────────────────────────

describe('hourly-scan.yml: decision-model prefilter', () => {
  const steps = heavy.jobs.scan.steps;
  const at = (name: string) => {
    const i = steps.findIndex((s) => s.name === name);
    expect(i, name).toBeGreaterThanOrEqual(0);
    return i;
  };
  const GATED = "fromJSON(steps.decider-count.outputs.n || '0') >= 3";

  it('runs after the triage context is built and before the AI triage', () => {
    const order = ['Build triage context', 'Count candidates for the decision model', 'Read the decision-model gate', 'Free disk for the decision model', 'Serve the decision model', 'Decision-model prefilter', 'AI triage', 'Record triage decisions', 'Commit state'];
    const positions = order.map(at);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('starts the model only with 3 or more candidates, and can be switched off by a repo variable', () => {
    expect(steps[at('Count candidates for the decision model')].if).toBe("steps.poll.outputs.has_candidates == 'true' && vars.DECIDER_PREFILTER != 'off'");
    expect(steps[at('Read the decision-model gate')].if).toBe(GATED);
    for (const n of ['Free disk for the decision model', 'Serve the decision model', 'Decision-model prefilter']) {
      expect(steps[at(n)].if, n).toBe(`${GATED} && steps.decider-gate.outputs.open == 'true'`);
    }
  });

  it('reads the gate before serving, so a closed gate downloads and serves nothing', () => {
    const g = steps[at('Read the decision-model gate')];
    expect(g.run).toBe('npx tsx scripts/decider/prefilter.ts --gate');
    expect(g['continue-on-error']).toBe(true);
    expect(g.id).toBe('decider-gate');
  });

  it('never stops the heavy scan: every decider step fails open, with a time cap on the slow ones', () => {
    for (const n of ['Count candidates for the decision model', 'Read the decision-model gate', 'Free disk for the decision model', 'Serve the decision model', 'Decision-model prefilter']) {
      expect(steps[at(n)]['continue-on-error'], n).toBe(true);
    }
    expect(steps[at('Serve the decision model')]['timeout-minutes']).toBeLessThanOrEqual(12);
    expect(steps[at('Decision-model prefilter')]['timeout-minutes']).toBeLessThanOrEqual(8);
    expect(heavy.jobs.scan['timeout-minutes']).toBeGreaterThanOrEqual(20 + 8);
  });

  it('hands the prefilter the server and its outcome through env, not the script text', () => {
    const p = steps[at('Decision-model prefilter')];
    expect(p.run).toBe('npx tsx scripts/decider/prefilter.ts /tmp/hourly-candidates.json');
    expect(p.env).toEqual({
      DECIDER_URL: '${{ steps.decider.outputs.url }}',
      DECIDER_MODEL: '${{ steps.decider.outputs.model }}',
      DECIDER_REVISION: '${{ steps.decider.outputs.revision }}',
      DECIDER_SERVE_OUTCOME: '${{ steps.decider.outcome }}',
      DECIDER_SLOW: '${{ steps.decider.outputs.slow }}',
    });
    expect(steps[at('Serve the decision model')].uses).toBe('./.github/actions/decider-serve');
  });

  it('skips the Claude triage only when the prefilter left nothing (an unset output keeps it on)', () => {
    // A bare `outputs.remaining != '0'` is false when the output is null
    // (GitHub compares null and '0' as numbers): the triage never ran while
    // the gate was closed. format() makes null ''.
    const cond = "steps.poll.outputs.has_candidates == 'true' && format('{0}', steps.decider-prefilter.outputs.remaining) != '0'";
    expect(steps[at('AI triage')].if).toBe(cond);
    expect(steps[at('Fail when candidates went untriaged')].if).toBe(cond);
    expect(steps[at('Fail when candidates went untriaged')].run).toMatch(/hourly-action-plan\.json[\s\S]*exit 1/);
    expect(at('Fail when candidates went untriaged')).toBeLessThan(at('Commit state'));
    expect(steps[at('Commit state')].if).toBeUndefined();
  });

  it('checks that the prefilter\'s discards were staged with the other heavy decisions', () => {
    const commit = steps[at('Commit state')];
    expect(commit.env?.PREFILTER_RECORDED).toBe('${{ steps.decider-prefilter.outputs.recorded || 0 }}');
    expect(commit.run).toMatch(/PREFILTER_RECORDED:-0\}" -gt 0[\s\S]*heavy-triage\.json/);
  });

  it('only the heavy scan runs the prefilter', () => {
    const runners = readdirSync(join(ROOT, '.github/workflows')).filter((f) => WF(f).includes('scripts/decider/prefilter.ts'));
    expect(runners).toEqual(['hourly-scan.yml']);
  });
});
