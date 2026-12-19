/**
 * External scheduler (review 2026-12, P-02) and the /cron lock (C-03).
 *
 * The Worker's cron trigger dispatches GitHub workflows with a PAT that can
 * dispatch ANY workflow in the repo, so these tests pin: the hard-coded
 * allowlist and its slots, the no-token no-op, the request GitHub receives,
 * what lands in KV, that wrangler.toml's cron is the one the code listens to,
 * and that no HTTP route reaches GitHub.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import {
  DISPATCH_CRON,
  DISPATCH_RULES,
  GITHUB_REPO,
  kvKeyFor,
  rulesDue,
  runScheduledDispatch,
  workflowsDue,
  type DispatchDeps,
  type DispatchRecord,
} from '../worker/handlers/dispatch';
import worker, { isCronAuthorized, type Env } from '../worker/index';
import { cronMatches, nextFire, parseCron } from '../scripts/ci/schedule-guard';
import { parse as parseYaml } from 'yaml';

const ROOT = path.resolve(__dirname, '..');

function fakeKv(seed: Record<string, string> = {}) {
  const store = new Map(Object.entries(seed));
  return {
    store,
    get: vi.fn(async (key: string, type?: string) => {
      const v = store.get(key);
      if (v === undefined) return null;
      return type === 'json' ? JSON.parse(v) : v;
    }),
    put: vi.fn(async (key: string, value: string) => {
      store.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

function makeEnv(extra: Partial<Env> = {}, seed: Record<string, string> = {}) {
  const kv = fakeKv(seed);
  const env = { PUSH_SUBSCRIPTIONS: kv, VAPID_SUBJECT: 'mailto:x@example.org', ...extra } as unknown as Env;
  return { env, kv };
}

function deps(fetchImpl: (url: string, init: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(fetchImpl);
  const log = { log: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const d: DispatchDeps = {
    fetch: fetchMock as unknown as typeof fetch,
    now: () => Date.parse('2026-12-08T10:15:02Z'),
    log,
  };
  return { d, fetchMock, log };
}

const at = (iso: string) => Date.parse(iso);

describe('workflowsDue', () => {
  it('dispatches the light scan in every quarter-hour slot', () => {
    for (const m of ['00', '15', '30', '45']) {
      expect(workflowsDue(at(`2026-12-08T04:${m}:00Z`))).toEqual(['light-scan.yml']);
      expect(workflowsDue(at(`2026-12-08T03:${m}:00Z`))).toContain('light-scan.yml');
    }
  });

  it('adds the social poster only in its four UTC slots, on the hour', () => {
    for (const h of ['08', '13', '18', '22']) {
      expect(workflowsDue(at(`2026-12-08T${h}:00:00Z`))).toEqual(['light-scan.yml', 'post-social-queue.yml']);
      expect(workflowsDue(at(`2026-12-08T${h}:15:00Z`))).not.toContain('post-social-queue.yml');
    }
    expect(workflowsDue(at('2026-12-08T09:00:00Z'))).toEqual(['light-scan.yml']);
  });

  it('fires the weekly and per-day rules only on their weekdays', () => {
    // 2026-12-20 is a Sunday, 12-21 a Monday, 12-22 a Tuesday.
    const slotsAt = (t: string) => rulesDue(at(t)).filter((r) => r.workflow === 'translate-data.yml').map((r) => r.slot);
    expect(slotsAt('2026-12-20T21:45:00Z')).toEqual(['0 22 * * 0']);
    expect(slotsAt('2026-12-21T21:45:00Z')).toEqual(['0 22 * * 1,5,6']);
    expect(slotsAt('2026-12-22T21:45:00Z')).toEqual(['0 22 * * 2']);
    expect(slotsAt('2026-12-22T21:30:00Z')).toEqual([]);
    expect(workflowsDue(at('2026-12-21T13:15:00Z'))).toContain('weekly-retro.yml');
    expect(workflowsDue(at('2026-12-22T13:15:00Z'))).not.toContain('weekly-retro.yml');
    expect(workflowsDue(at('2026-12-20T15:45:00Z'))).toContain('weekly-digest.yml');
  });

  it('maps a tick reported a few seconds late to its own slot', () => {
    expect(workflowsDue(at('2026-12-08T13:00:07Z'))).toContain('post-social-queue.yml');
    expect(workflowsDue(at('2026-12-08T13:14:59Z'))).toContain('post-social-queue.yml');
    expect(workflowsDue(at('2026-12-08T13:15:00Z'))).not.toContain('post-social-queue.yml');
  });

  it('never dispatches the Claude-quota workflows that lack a duplicate guard', () => {
    const all = DISPATCH_RULES.map((r) => r.workflow);
    expect(all).not.toContain('hourly-scan.yml');
    expect(all).not.toContain('update-data.yml');
  });

  it('only lists workflows that exist and accept workflow_dispatch', () => {
    for (const { workflow } of DISPATCH_RULES) {
      const yml = readFileSync(path.join(ROOT, '.github/workflows', workflow), 'utf8');
      expect(yml, workflow).toMatch(/^\s+workflow_dispatch:/m);
    }
  });
});

describe('wrangler.toml', () => {
  it('declares the cron expression the dispatcher listens to', () => {
    const toml = readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const crons = /^crons\s*=\s*\[([^\]]*)\]/m.exec(toml)?.[1] ?? '';
    expect(crons).toContain(`"${DISPATCH_CRON}"`);
  });

  it('keeps tokens out of [vars]', () => {
    const toml = readFileSync(path.join(ROOT, 'wrangler.toml'), 'utf8');
    const vars = toml.split(/^\[vars\]/m)[1]?.split(/^\[/m)[0] ?? '';
    expect(vars).not.toMatch(/GITHUB_DISPATCH_TOKEN|CRON_SECRET|VAPID_PRIVATE_KEY/);
  });
});

describe('runScheduledDispatch', () => {
  const tick = { cron: DISPATCH_CRON, scheduledTime: at('2026-12-08T13:00:00Z') };

  it('without the token: warns, calls nothing, writes nothing', async () => {
    const { env, kv } = makeEnv();
    const { d, fetchMock, log } = deps(async () => new Response(null, { status: 204 }));
    const out = await runScheduledDispatch(tick, env, d);
    expect(out).toEqual({ skipped: 'no-token', records: [] });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(kv.put).not.toHaveBeenCalled();
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('GITHUB_DISPATCH_TOKEN is not set'));
  });

  it('treats a blank token as missing', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: '   ' });
    const { d, fetchMock } = deps(async () => new Response(null, { status: 204 }));
    expect((await runScheduledDispatch(tick, env, d)).skipped).toBe('no-token');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('ignores ticks from any other cron trigger', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const { d, fetchMock } = deps(async () => new Response(null, { status: 204 }));
    const out = await runScheduledDispatch({ ...tick, cron: '0 14 * * *' }, env, d);
    expect(out.skipped).toBe('other-cron');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('POSTs one dispatch per due workflow with ref main and the right headers', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok-123' });
    const { d, fetchMock } = deps(async () => new Response(null, { status: 204 }));
    await runScheduledDispatch(tick, env, d);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map((c) => c[0]);
    expect(urls).toEqual([
      `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/light-scan.yml/dispatches`,
      `https://api.github.com/repos/${GITHUB_REPO}/actions/workflows/post-social-queue.yml/dispatches`,
    ]);
    const init = fetchMock.mock.calls[0][1];
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ ref: 'main' });
    const h = init.headers as Record<string, string>;
    expect(h.Authorization).toBe('Bearer tok-123');
    expect(h.Accept).toBe('application/vnd.github+json');
    expect(h['X-GitHub-Api-Version']).toBe('2022-11-28');
    expect(h['User-Agent']).toBeTruthy();
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('records the run id GitHub returns on 200, and a 204 as success too', async () => {
    const { env, kv } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const { d } = deps(async (url) =>
      url.includes('light-scan')
        ? Response.json({ workflow_run_id: 987654, run_url: 'x', html_url: 'y' })
        : new Response(null, { status: 204 }),
    );
    const out = await runScheduledDispatch(tick, env, d);
    expect(out.records.every((r) => r.ok)).toBe(true);

    const light = JSON.parse(kv.store.get(kvKeyFor('light-scan.yml'))!) as DispatchRecord;
    expect(light).toMatchObject({
      workflow: 'light-scan.yml',
      ok: true,
      status: 200,
      runId: 987654,
      slot: '2026-12-08T13:00:00.000Z',
      at: '2026-12-08T10:15:02.000Z',
    });
    const social = JSON.parse(kv.store.get(kvKeyFor('post-social-queue.yml'))!) as DispatchRecord;
    expect(social).toMatchObject({ ok: true, status: 204 });
    expect(social.runId).toBeUndefined();
  });

  it('records a GitHub rejection (expired token) without throwing, and logs it', async () => {
    const { env, kv } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'expired' });
    const { d, log } = deps(async () => new Response('{"message":"Bad credentials"}', { status: 401 }));
    const out = await runScheduledDispatch({ ...tick, scheduledTime: at('2026-12-08T13:15:00Z') }, env, d);
    expect(out.records).toHaveLength(1);
    expect(out.records[0]).toMatchObject({ ok: false, status: 401 });
    expect(out.records[0].error).toContain('Bad credentials');
    expect(JSON.parse(kv.store.get(kvKeyFor('light-scan.yml'))!).ok).toBe(false);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('light-scan.yml failed: HTTP 401'));
  });

  it('records a network failure as status 0', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const { d } = deps(async () => {
      throw new Error('connection reset');
    });
    const out = await runScheduledDispatch({ ...tick, scheduledTime: at('2026-12-08T13:15:00Z') }, env, d);
    expect(out.records[0]).toMatchObject({ ok: false, status: 0, error: 'connection reset' });
  });

  it('sends the slot as the scheduler_slot input for the guarded workflows', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const { d, fetchMock } = deps(async () => new Response(null, { status: 204 }));
    // Sunday 21:45: the light scan and the Sunday Spanish translation.
    const out = await runScheduledDispatch({ cron: DISPATCH_CRON, scheduledTime: at('2026-12-20T21:45:00Z') }, env, d);
    expect(out.records.map((r) => r.workflow)).toEqual(['light-scan.yml', 'translate-data.yml']);
    const bodies = fetchMock.mock.calls.map((c) => JSON.parse(String(c[1].body)));
    expect(bodies).toEqual([{ ref: 'main' }, { ref: 'main', inputs: { scheduler_slot: '0 22 * * 0' } }]);
  });

  it('one failing workflow does not stop the other', async () => {
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const { d } = deps(async (url) =>
      url.includes('light-scan') ? new Response('boom', { status: 500 }) : new Response(null, { status: 204 }),
    );
    const out = await runScheduledDispatch(tick, env, d);
    expect(out.records.map((r) => [r.workflow, r.ok])).toEqual([
      ['light-scan.yml', false],
      ['post-social-queue.yml', true],
    ]);
  });
});

describe('worker HTTP routes', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function stubFetch() {
    const f = vi.fn(async (_input: string | URL | Request, _init?: RequestInit) => new Response('<rss></rss>', { status: 200 }));
    vi.stubGlobal('fetch', f);
    return f;
  }

  const req = (p: string, init: RequestInit = {}) => new Request(`https://push.watchboard.dev${p}`, init);

  it('POST /cron without a secret configured is 401 and polls nothing', async () => {
    const f = stubFetch();
    const { env } = makeEnv();
    const res = await worker.fetch(req('/cron', { method: 'POST' }), env);
    expect(res.status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });

  it('POST /cron with a wrong or missing bearer is 401', async () => {
    const f = stubFetch();
    const { env } = makeEnv({ CRON_SECRET: 's3cret' });
    expect((await worker.fetch(req('/cron', { method: 'POST' }), env)).status).toBe(401);
    expect(
      (await worker.fetch(req('/cron', { method: 'POST', headers: { Authorization: 'Bearer nope' } }), env)).status,
    ).toBe(401);
    expect(
      (await worker.fetch(req('/cron', { method: 'POST', headers: { Authorization: 'Bearer s3cret-longer' } }), env))
        .status,
    ).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });

  it('POST /cron with the right bearer runs the poll', async () => {
    const f = stubFetch();
    const { env } = makeEnv({ CRON_SECRET: 's3cret' });
    const res = await worker.fetch(
      req('/cron', { method: 'POST', headers: { Authorization: 'Bearer s3cret' } }),
      env,
    );
    expect(res.status).toBe(200);
    expect(f).toHaveBeenCalledWith('https://watchboard.dev/rss.xml', expect.anything());
  });

  it('isCronAuthorized accepts only an exact bearer match', () => {
    const r = (h?: string) => new Request('https://x/cron', { method: 'POST', headers: h ? { Authorization: h } : {} });
    expect(isCronAuthorized(r('Bearer abc'), { CRON_SECRET: 'abc' })).toBe(true);
    expect(isCronAuthorized(r('bearer abc'), { CRON_SECRET: 'abc' })).toBe(true);
    expect(isCronAuthorized(r('Bearer ab'), { CRON_SECRET: 'abc' })).toBe(false);
    expect(isCronAuthorized(r('abc'), { CRON_SECRET: 'abc' })).toBe(false);
    expect(isCronAuthorized(r(), { CRON_SECRET: 'abc' })).toBe(false);
    expect(isCronAuthorized(r('Bearer '), { CRON_SECRET: '' })).toBe(false);
  });

  it('GET /health reports the last dispatch without calling GitHub or leaking the token', async () => {
    const f = stubFetch();
    const rec: DispatchRecord = {
      workflow: 'light-scan.yml',
      at: '2026-12-08T10:00:01.000Z',
      slot: '2026-12-08T10:00:00.000Z',
      ok: true,
      status: 200,
      runId: 42,
    };
    const { env } = makeEnv(
      { GITHUB_DISPATCH_TOKEN: 'ghp-very-secret' },
      { [kvKeyFor('light-scan.yml')]: JSON.stringify(rec) },
    );
    const res = await worker.fetch(req('/health'), env);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain('ghp-very-secret');
    const body = JSON.parse(text);
    expect(body.dispatch.configured).toBe(true);
    expect(body.dispatch.workflows['light-scan.yml']).toEqual(rec);
    expect(body.dispatch.workflows['post-social-queue.yml']).toBeNull();
    expect(f).not.toHaveBeenCalled();
  });

  it('no route reaches api.github.com, whatever the method', async () => {
    const f = stubFetch();
    const { env } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok', CRON_SECRET: 's' });
    const paths = ['/', '/health', '/dispatch', '/dispatches', '/cron', '/scheduled', '/subscribe', '/preferences'];
    for (const p of paths) {
      for (const method of ['GET', 'POST', 'PUT']) {
        await worker.fetch(req(p, { method, headers: { Authorization: 'Bearer s' } }), env);
      }
    }
    const githubCalls = f.mock.calls.filter((c) => String(c[0]).includes('api.github.com'));
    expect(githubCalls).toEqual([]);
  });
});

describe('scheduled()', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('dispatches even when the RSS poll fails', async () => {
    const f = vi.fn(async (url: string) =>
      url.includes('api.github.com') ? new Response(null, { status: 204 }) : new Response('down', { status: 503 }),
    );
    vi.stubGlobal('fetch', f);
    const { env, kv } = makeEnv({ GITHUB_DISPATCH_TOKEN: 'tok' });
    const pending: Promise<unknown>[] = [];
    const ctx = { waitUntil: (p: Promise<unknown>) => pending.push(p), passThroughOnException: () => {} };
    await worker.scheduled(
      { cron: DISPATCH_CRON, scheduledTime: at('2026-12-08T10:30:00Z'), type: 'scheduled', noRetry: () => {} } as never,
      env,
      ctx as never,
    );
    await Promise.all(pending);
    const gh = f.mock.calls.filter((c) => String(c[0]).includes('api.github.com'));
    expect(gh).toHaveLength(1);
    expect(JSON.parse(kv.store.get(kvKeyFor('light-scan.yml'))!).ok).toBe(true);
  });
});

/**
 * light-scan.yml keeps GitHub's schedule as a fallback. Its guard job must turn
 * a schedule run into a no-op when the Worker already dispatched the slot, and
 * must never skip a dispatched run or skip because the lookup failed. These
 * run the guard's real shell block with a fake `gh` that applies the real
 * --jq filter to a fixture.
 */
describe('light-scan.yml fallback guard', () => {
  const yml = readFileSync(path.join(ROOT, '.github/workflows/light-scan.yml'), 'utf8');

  function guardScript(): string {
    const start = yml.indexOf('- name: Skip a schedule run the external scheduler already covered');
    expect(start).toBeGreaterThan(0);
    const runAt = yml.indexOf('run: |\n', start) + 'run: |\n'.length;
    const end = yml.indexOf('\n\n  scan:', runAt);
    const block = yml.slice(runAt, end).split('\n');
    const indent = /^ */.exec(block[0])![0].length;
    return block.map((l) => l.slice(indent)).join('\n');
  }

  function runGuard(event: string, runs: Array<{ minutesAgo: number; conclusion: string | null }> | 'fail') {
    const dir = mkdtempSync(path.join(tmpdir(), 'guard-'));
    const fixture = path.join(dir, 'runs.json');
    const now = Date.now();
    writeFileSync(
      fixture,
      JSON.stringify({
        workflow_runs:
          runs === 'fail'
            ? []
            : runs.map((r) => ({
                created_at: new Date(now - r.minutesAgo * 60_000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
                conclusion: r.conclusion,
              })),
      }),
    );
    const gh = path.join(dir, 'gh');
    writeFileSync(
      gh,
      [
        '#!/usr/bin/env bash',
        '[ -n "$FAKE_GH_FAIL" ] && exit 1',
        'while [ $# -gt 0 ]; do if [ "$1" = --jq ]; then shift; expr="$1"; fi; shift; done',
        'jq "$expr" "$FAKE_GH_FIXTURE"',
      ].join('\n'),
    );
    chmodSync(gh, 0o755);
    const out = path.join(dir, 'out');
    writeFileSync(out, '');
    const res = spawnSync('bash', ['-e', '-c', guardScript()], {
      env: {
        ...process.env,
        PATH: `${dir}:${process.env.PATH}`,
        EVENT_NAME: event,
        GITHUB_OUTPUT: out,
        GITHUB_REPOSITORY: 'o/r',
        FAKE_GH_FIXTURE: fixture,
        ...(runs === 'fail' ? { FAKE_GH_FAIL: '1' } : {}),
      },
      encoding: 'utf8',
    });
    expect(res.status, res.stderr).toBe(0);
    const skip = /skip=(\w+)/.exec(readFileSync(out, 'utf8'))?.[1];
    return { skip, stdout: res.stdout };
  }

  it('the scan job depends on the guard and the fallback cron is off the quarter-hours', () => {
    expect(yml).toMatch(/\n  scan:\n    needs: guard\n    if: needs\.guard\.outputs\.skip != 'true'\n/);
    expect(yml).toMatch(/cron: '7,22,37,52 \* \* \* \*'/);
    expect(yml).toMatch(/^\s+workflow_dispatch:/m);
  });

  it('never skips a dispatched run', () => {
    expect(runGuard('workflow_dispatch', [{ minutesAgo: 1, conclusion: null }]).skip).toBe('false');
  });

  it('skips a schedule run when a dispatched run was created in the last 15 min', () => {
    expect(runGuard('schedule', [{ minutesAgo: 6, conclusion: 'success' }]).skip).toBe('true');
    expect(runGuard('schedule', [{ minutesAgo: 2, conclusion: null }]).skip).toBe('true');
  });

  it('runs the fallback when the recent dispatched run failed or is older', () => {
    expect(runGuard('schedule', [{ minutesAgo: 6, conclusion: 'failure' }]).skip).toBe('false');
    const old = runGuard('schedule', [{ minutesAgo: 40, conclusion: 'success' }]);
    expect(old.skip).toBe('false');
    expect(old.stdout).toContain('external scheduler');
  });

  it('runs the fallback when the run lookup fails', () => {
    expect(runGuard('schedule', 'fail').skip).toBe('false');
  });
});

/**
 * The guarded rules (wave 2). A dispatch with `slot` stands in for one cron of
 * the workflow's own schedule; GitHub's late run of that cron must find it and
 * stop (scripts/ci/schedule-guard.ts). That only works if the workflow names
 * dispatched runs after the slot, has the guard job gating every other job,
 * and the Worker fires before the cron, never after it.
 */
describe('guarded scheduler rules', () => {
  const slotted = DISPATCH_RULES.filter((r) => r.slot);
  const wf = (file: string) => readFileSync(path.join(ROOT, '.github/workflows', file), 'utf8');
  const MIN = 60_000;

  it('covers the workflows chosen for wave 2 and the weekly Scout and self-review', () => {
    expect([...new Set(slotted.map((r) => r.workflow))].sort()).toEqual([
      'credential-canary.yml',
      'metrics-daily.yml',
      'self-review.yml',
      'tracker-lifecycle.yml',
      'translate-data.yml',
      'weekly-digest.yml',
      'weekly-retro.yml',
    ]);
  });

  it.each([...new Set(slotted.map((r) => r.workflow))])('%s takes the slot, names the run after it and gates every job on the guard', (file) => {
    const text = wf(file);
    const y = parseYaml(text) as {
      'run-name'?: string;
      on: { schedule?: { cron: string }[]; workflow_dispatch?: { inputs?: Record<string, unknown> } };
      jobs: Record<string, { needs?: string | string[]; if?: string; steps?: { run?: string; env?: Record<string, string> }[] }>;
    };
    expect(y['run-name']).toContain("format('{0} [scheduler {1}]', github.workflow, inputs.scheduler_slot)");
    expect(y.on.workflow_dispatch?.inputs).toHaveProperty('scheduler_slot');
    const crons = (y.on.schedule ?? []).map((s) => s.cron);
    for (const r of slotted.filter((x) => x.workflow === file)) expect(crons, `${file} schedule`).toContain(r.slot);

    const guard = y.jobs.guard;
    expect(guard, `${file} guard job`).toBeTruthy();
    expect(guard.if, 'the guard itself must never be skipped').toBeUndefined();
    const check = guard.steps!.find((s) => s.run?.includes('scripts/ci/schedule-guard.ts'));
    expect(check?.env?.WORKFLOW_FILE).toBe(file);
    expect(check?.env?.EVENT_SCHEDULE).toBe('${{ github.event.schedule }}');
    for (const [name, job] of Object.entries(y.jobs)) {
      if (name === 'guard') continue;
      const needs = ([] as string[]).concat(job.needs ?? []);
      // Directly, or through a job that itself needs the guard.
      const gated = needs.includes('guard') && (job.if ?? '').includes("needs.guard.outputs.skip != 'true'");
      const viaOther = needs.some((n) => n !== 'guard' && ([] as string[]).concat(y.jobs[n]?.needs ?? []).includes('guard'));
      expect(gated || viaOther, `${file}#${name} must wait for the guard`).toBe(true);
    }
  });

  it('every guarded rule fires 1-30 min before its cron, and every cron fire has one', () => {
    const start = at('2026-12-14T00:00:00Z');
    const end = at('2026-12-28T00:00:00Z');
    for (const r of slotted) {
      const cron = parseCron(r.slot!);
      const fires: number[] = [];
      for (let t = start; t < end; t += 15 * MIN) if (rulesDue(t, [r]).length) fires.push(t);
      expect(fires.length, r.slot).toBeGreaterThan(0);
      for (const w of fires) {
        const lead = (nextFire(r.slot!, w)! - w) / MIN;
        expect(lead, `${r.workflow} ${r.slot} at ${new Date(w).toISOString()}`).toBeGreaterThan(0);
        expect(lead).toBeLessThanOrEqual(30);
      }
      for (let t = start + 60 * MIN; t < end; t += MIN) {
        if (!cronMatches(cron, t)) continue;
        expect(fires.some((w) => w < t && t - w <= 30 * MIN), `${r.workflow} ${r.slot} fire at ${new Date(t).toISOString()} has no Worker dispatch before it`).toBe(true);
      }
    }
  });

  it("translate-data's crons are all covered, and each maps to a locale", () => {
    const text = wf('translate-data.yml');
    const crons = ((parseYaml(text) as { on: { schedule: { cron: string }[] } }).on.schedule).map((s) => s.cron);
    for (const c of crons) {
      expect(slotted.some((r) => r.workflow === 'translate-data.yml' && r.slot === c), c).toBe(true);
      expect(text).toContain(`'${c}')`);
    }
  });
});
