/**
 * ADR-0005: scripts/ci/state-branch.ts against real git repositories (a bare
 * origin and job clones), the way the workflows use it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  STATE_BRANCHES,
  STATE_DIR,
  main,
  ownerOf,
  pull,
  push,
  readLease,
  type Deps,
  type StateName,
} from '../../scripts/ci/state-branch.js';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const ident = (cwd: string) => { git(cwd, 'config', 'user.email', 'a@b'); git(cwd, 'config', 'user.name', 't'); };

interface Repo { root: string; origin: string; seed: string; lastWithFiles: string; removal: string }

/** main had the scan state in public/_hourly/ until its last commit removed it (ADR-0005's own PR). */
function setup(): Repo {
  const root = mkdtempSync(join(tmpdir(), 'state-branch-'));
  const origin = join(root, 'origin.git');
  git(root, 'init', '-q', '--bare', '-b', 'main', origin);
  git(origin, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  const seed = join(root, 'seed');
  git(root, 'clone', '-q', origin, seed);
  ident(seed);
  mkdirSync(join(seed, STATE_DIR), { recursive: true });
  const w = (f: string, s: string) => writeFileSync(join(seed, STATE_DIR, f), s);
  w('state.json', '{"alerted":["a"]}\n');
  w('pending-candidates.json', '{"entries":[]}\n');
  w('triage-log.json', '{"entries":[1]}\n');
  w('triage-log-2026-W48.json', '{"entries":[0]}\n');
  w('alerts.json', '{"generated":"t0"}\n');
  w('heavy-state.json', '{"lastHeavyScan":"t0"}\n');
  w('telegram-sent.json', '{"entries":[]}\n');
  w('telegram-sent-es.json', '{"entries":["es"]}\n');
  w('freezer-log.json', '{"version":1,"entries":[]}\n');
  w('today-updates.json', '{}\n'); // not scan state under ADR-0005: stays on main
  writeFileSync(join(seed, 'README'), 'x\n');
  git(seed, 'add', '.'); git(seed, 'commit', '-qm', 'base'); git(seed, 'push', '-q', 'origin', 'main');
  const lastWithFiles = git(seed, 'rev-parse', 'HEAD');
  git(seed, 'rm', '-q', '--cached', ...['state.json', 'pending-candidates.json', 'triage-log.json', 'triage-log-2026-W48.json', 'alerts.json', 'freezer-log.json', 'heavy-state.json', 'telegram-sent.json', 'telegram-sent-es.json'].map((f) => `${STATE_DIR}/${f}`));
  git(seed, 'commit', '-qm', 'ADR-0005: state leaves main'); git(seed, 'push', '-q', 'origin', 'main');
  const removal = git(seed, 'rev-parse', 'HEAD');
  return { root, origin, seed, lastWithFiles, removal };
}

function clone(r: Repo, name: string, shallow = false): string {
  const dir = join(r.root, name);
  if (shallow) git(r.root, 'clone', '-q', '--depth', '1', `file://${r.origin}`, dir);
  else git(r.root, 'clone', '-q', r.origin, dir);
  ident(dir);
  return dir;
}

interface Harness { deps: Deps; logs: string[]; alerts: string[]; api: string[] }

/** The commits API answers with the removal commit for every marker path (what GitHub returns after the merge). */
function harness(r: Repo, cwd: string, env: Record<string, string> = {}): Harness {
  const logs: string[] = [];
  const alerts: string[] = [];
  const api: string[] = [];
  const deps: Deps = {
    cwd,
    env: { GITHUB_REPOSITORY: 'o/r', GITHUB_API_URL: 'http://api.test', STATE_PUSH_NO_SLEEP: '1', ...env },
    log: (l) => logs.push(l),
    alert: (t) => alerts.push(t),
    sleep: async () => {},
    fetch: (async (url: string) => {
      api.push(url);
      return new Response(JSON.stringify([{ sha: r.removal, parents: [{ sha: r.lastWithFiles }] }]), { status: 200 });
    }) as unknown as typeof fetch,
  };
  return { deps, logs, alerts, api };
}

const read = (dir: string, f: string) => readFileSync(join(dir, STATE_DIR, f), 'utf8');
const write = (dir: string, f: string, s: string) => { mkdirSync(join(dir, STATE_DIR), { recursive: true }); writeFileSync(join(dir, STATE_DIR, f), s); };
const branchFiles = (r: Repo, b: string) => git(r.origin, 'ls-tree', '--name-only', `refs/heads/${b}`).split('\n').filter(Boolean);
const branchFile = (r: Repo, b: string, f: string) => git(r.origin, 'show', `refs/heads/${b}:${f}`);

describe('STATE_BRANCHES (the ADR-0005 table)', () => {
  it('gives every scan state file exactly one branch, and that branch one workflow', () => {
    const files = ['state.json', 'pending-candidates.json', 'triage-log.json', 'triage-log-2026-W50.json', 'alerts.json', 'gdacs.json', 'freezer-log.json', 'heavy-state.json', 'heavy-triage.json', 'telegram-sent.json', 'telegram-sent-es.json'];
    const owners = files.map((f) => {
      const all = (Object.keys(STATE_BRANCHES) as StateName[]).filter((n) => (STATE_BRANCHES[n].patterns as readonly RegExp[]).some((p) => p.test(f)));
      expect(all, f).toHaveLength(1);
      return [f, ownerOf(f)];
    });
    expect(Object.fromEntries(owners)).toEqual({
      'state.json': 'light-scan', 'pending-candidates.json': 'light-scan', 'triage-log.json': 'light-scan',
      'triage-log-2026-W50.json': 'light-scan', 'alerts.json': 'light-scan', 'gdacs.json': 'light-scan',
      'freezer-log.json': 'light-scan',
      'heavy-state.json': 'hourly-scan', 'heavy-triage.json': 'hourly-scan',
      'telegram-sent.json': 'telegram', 'telegram-sent-es.json': 'telegram',
    });
    expect(Object.values(STATE_BRANCHES).map((b) => [b.branch, b.workflow])).toEqual([
      ['state/light-scan', 'light-scan.yml'], ['state/hourly-scan', 'hourly-scan.yml'], ['state/telegram', 'telegram-notify.yml'],
    ]);
    for (const f of ['today-updates.json', 'realtime-state.json', 'archive', 'triage-log-latest.json', 'telegram-sent-fr.json', 'freezer-log-old.json']) expect(ownerOf(f), f).toBeUndefined();
  });
});

describe('state-branch.ts', () => {
  let r: Repo;
  beforeEach(() => { r = setup(); });

  it('first run: seeds from the last main commit that had the files, then creates the branch as one parentless commit', async () => {
    const job = clone(r, 'job', true);
    expect(existsSync(join(job, STATE_DIR, 'state.json'))).toBe(false);
    const h = harness(r, job);
    await pull(h.deps, 'light-scan');
    expect(h.api).toEqual([`http://api.test/repos/o/r/commits?sha=main&path=${encodeURIComponent('public/_hourly/state.json')}&per_page=1`]);
    expect(read(job, 'state.json')).toBe('{"alerted":["a"]}\n');
    expect(read(job, 'triage-log-2026-W48.json')).toBe('{"entries":[0]}\n');
    // Only its own files: the heavy scan's and telegram's are not seeded by this pull.
    expect(existsSync(join(job, STATE_DIR, 'heavy-state.json'))).toBe(false);
    expect(readLease(h.deps, 'light-scan')).toBe('');
    expect(h.logs.join('\n')).toMatch(/::warning::state-branch: state\/light-scan does not exist yet; seeded/);

    write(job, 'state.json', '{"alerted":["a","b"]}\n');
    write(job, 'alerts.json', '{"generated":"t1"}\n');
    expect(await push(h.deps, 'light-scan', { require: ['pending-candidates.json'], changed: ['alerts.json'] })).toBe(0);
    expect(branchFiles(r, 'state/light-scan')).toEqual(['alerts.json', 'freezer-log.json', 'pending-candidates.json', 'state.json', 'triage-log-2026-W48.json', 'triage-log.json']);
    expect(branchFile(r, 'state/light-scan', 'state.json')).toBe('{"alerted":["a","b"]}');
    expect(git(r.origin, 'rev-list', '--count', 'refs/heads/state/light-scan')).toBe('1');
    // main is untouched: nothing of the state lands there.
    expect(git(r.origin, 'rev-parse', 'main')).toBe(r.removal);
    // The job's own index and tree are untouched as well.
    expect(git(job, 'status', '--porcelain', '--untracked-files=no')).toBe('');
  });

  it('every later run replaces the one commit (no history) and drops a partition the scan pruned', async () => {
    const a = clone(r, 'a');
    const ha = harness(r, a);
    await pull(ha.deps, 'light-scan');
    expect(await push(ha.deps, 'light-scan')).toBe(0);

    const b = clone(r, 'b');
    write(b, 'triage-log-2026-W01.json', 'stale copy from an old checkout\n');
    write(b, 'heavy-state.json', '{"other":"branch"}\n');
    const hb = harness(r, b);
    await pull(hb.deps, 'light-scan');
    expect(hb.api).toEqual([]); // the branch exists: no seed lookup
    expect(existsSync(join(b, STATE_DIR, 'triage-log-2026-W01.json'))).toBe(false); // owned and not on the branch
    expect(read(b, 'heavy-state.json')).toBe('{"other":"branch"}\n'); // not light-scan's: left alone
    expect(readLease(hb.deps, 'light-scan')).toBe(git(r.origin, 'rev-parse', 'refs/heads/state/light-scan'));

    unlinkSync(join(b, STATE_DIR, 'triage-log-2026-W48.json')); // pruned by the scan
    write(b, 'state.json', '{"alerted":["c"]}\n');
    expect(await push(hb.deps, 'light-scan')).toBe(0);
    expect(branchFiles(r, 'state/light-scan')).not.toContain('triage-log-2026-W48.json');
    expect(git(r.origin, 'rev-list', '--count', 'refs/heads/state/light-scan')).toBe('1');
    expect(git(r.origin, 'rev-list', '--parents', '-n1', 'refs/heads/state/light-scan').split(' ')).toHaveLength(1);
  });

  it('never overwrites a branch another writer pushed after this job read it', async () => {
    const a = clone(r, 'a');
    const ha = harness(r, a);
    await pull(ha.deps, 'hourly-scan');
    expect(await push(ha.deps, 'hourly-scan')).toBe(0);

    const slow = clone(r, 'slow');
    const hs = harness(r, slow);
    await pull(hs.deps, 'hourly-scan');

    const fast = clone(r, 'fast');
    const hf = harness(r, fast);
    await pull(hf.deps, 'hourly-scan');
    write(fast, 'heavy-state.json', '{"lastHeavyScan":"fast"}\n');
    expect(await push(hf.deps, 'hourly-scan')).toBe(0);

    write(slow, 'heavy-state.json', '{"lastHeavyScan":"slow"}\n');
    expect(await push(hs.deps, 'hourly-scan', { attempts: 5 })).toBe(1);
    expect(branchFile(r, 'state/hourly-scan', 'heavy-state.json')).toBe('{"lastHeavyScan":"fast"}');
    expect(hs.logs.filter((l) => /git push rejected/.test(l))).toEqual([]); // not retried
    expect(hs.logs.join('\n')).toMatch(/::error::state-branch: state\/hourly-scan moved since this job read it/);
    expect(hs.alerts).toHaveLength(1);
    expect(hs.alerts[0]).toMatch(/State push failed: state\/hourly-scan/);
  });

  it('two first runs racing to create the branch: the second is refused, not forced', async () => {
    const a = clone(r, 'a');
    const b = clone(r, 'b');
    const ha = harness(r, a);
    const hb = harness(r, b);
    await pull(ha.deps, 'telegram');
    await pull(hb.deps, 'telegram');
    write(a, 'telegram-sent.json', '{"entries":["a"]}\n');
    write(b, 'telegram-sent.json', '{"entries":["b"]}\n');
    expect(await push(ha.deps, 'telegram')).toBe(0);
    expect(await push(hb.deps, 'telegram')).toBe(1);
    expect(branchFile(r, 'state/telegram', 'telegram-sent.json')).toBe('{"entries":["a"]}');
  });

  it('refuses to push without a pull in the same job (no lease = no idea what it would overwrite)', async () => {
    const job = clone(r, 'job');
    write(job, 'telegram-sent.json', '{}\n');
    const h = harness(r, job);
    expect(await push(h.deps, 'telegram')).toBe(1);
    expect(h.logs.join('\n')).toMatch(/no lease for telegram/);
    expect(git(r.origin, 'branch', '--list', 'state/*')).toBe('');
  });

  it('an unchanged tree pushes nothing; --changed fails the step when the run did not rewrite the file', async () => {
    const job = clone(r, 'job');
    const h = harness(r, job);
    await pull(h.deps, 'hourly-scan');
    expect(await push(h.deps, 'hourly-scan')).toBe(0);
    const before = git(r.origin, 'rev-parse', 'refs/heads/state/hourly-scan');
    expect(await push(h.deps, 'hourly-scan', { changed: ['heavy-state.json'] })).toBe(1);
    expect(git(r.origin, 'rev-parse', 'refs/heads/state/hourly-scan')).toBe(before);
    expect(h.logs.join('\n')).toMatch(/heavy-state\.json was not rewritten by this run/);

    write(job, 'heavy-state.json', '{"lastHeavyScan":"t1"}\n');
    expect(await push(h.deps, 'hourly-scan', { changed: ['heavy-state.json'], require: ['heavy-triage.json'] })).toBe(1);
    // The state still landed; only the verification failed.
    expect(branchFile(r, 'state/hourly-scan', 'heavy-state.json')).toBe('{"lastHeavyScan":"t1"}');
    expect(h.logs.join('\n')).toMatch(/heavy-triage\.json is not in state\/hourly-scan after this run/);
  });

  it('copies what it pushed to STATE_SNAPSHOT_DIR for the run artifact', async () => {
    const job = clone(r, 'job');
    const snap = join(r.root, 'snap');
    const h = harness(r, job, { STATE_SNAPSHOT_DIR: snap });
    await pull(h.deps, 'telegram');
    expect(await push(h.deps, 'telegram')).toBe(0);
    expect(readFileSync(join(snap, 'telegram', 'telegram-sent.json'), 'utf8')).toBe('{"entries":[]}\n');
  });

  it('a pull that cannot reach origin fails (a scan must not start without its memory), unless --optional', async () => {
    const job = clone(r, 'job');
    git(job, 'remote', 'set-url', 'origin', join(r.root, 'nope.git'));
    const h = harness(r, job);
    expect(await main(['pull', 'light-scan'], h.deps)).toBe(1);
    expect(h.logs.join('\n')).toMatch(/::error::state-branch: could not pull state\/light-scan/);
    expect(readLease(h.deps, 'light-scan')).toBeUndefined();
    const h2 = harness(r, job);
    expect(await main(['pull', 'light-scan', 'telegram', '--optional'], h2.deps)).toBe(0);
    expect(h2.logs.filter((l) => l.startsWith('::warning::state-branch: could not pull'))).toHaveLength(2);
    // The seed lookup is never reached: ls-remote failing is not "no branch".
    expect(h.api).toEqual([]);
  });

  it('retries a push that fails for network reasons, then alerts the private chat', async () => {
    const job = clone(r, 'job');
    const h = harness(r, job, { PUSH_STATE_DETAIL: 'keys: x' });
    await pull(h.deps, 'telegram');
    git(job, 'remote', 'set-url', 'origin', join(r.root, 'nope.git'));
    expect(await push(h.deps, 'telegram', { attempts: 3 })).toBe(1);
    expect(h.logs.filter((l) => /attempt \d failed/.test(l))).toHaveLength(3);
    expect(h.alerts).toHaveLength(1);
    expect(h.alerts[0]).toMatch(/after 3 attempts/);
    expect(h.alerts[0]).toContain('keys: x');
  });

  it('starts empty, with a warning, when main never had the files (a fresh fork)', async () => {
    const job = clone(r, 'job');
    write(job, 'telegram-sent.json', 'leftover\n');
    const h = harness(r, job);
    h.deps.fetch = (async () => new Response('[]', { status: 200 })) as unknown as typeof fetch;
    await pull(h.deps, 'telegram');
    expect(existsSync(join(job, STATE_DIR, 'telegram-sent.json'))).toBe(false);
    expect(h.logs.join('\n')).toMatch(/starting with no telegram state/);
  });

  it('telegram: seeds and pushes both sent logs, English and Spanish (#614)', async () => {
    const job = clone(r, 'job', true);
    const h = harness(r, job);
    await pull(h.deps, 'telegram');
    expect(read(job, 'telegram-sent.json')).toBe('{"entries":[]}\n');
    expect(read(job, 'telegram-sent-es.json')).toBe('{"entries":["es"]}\n');
    write(job, 'telegram-sent-es.json', '{"entries":["es","es2"]}\n');
    expect(await push(h.deps, 'telegram', { changed: ['telegram-sent-es.json'] })).toBe(0);
    expect(branchFiles(r, 'state/telegram')).toEqual(['telegram-sent-es.json', 'telegram-sent.json']);
    expect(branchFile(r, 'state/telegram', 'telegram-sent-es.json')).toBe('{"entries":["es","es2"]}');
  });

  it("seeds from main's tip while main still has the files, not from the commit that last touched the marker", async () => {
    // Before the merge: a Spanish-only run rewrote telegram-sent-es.json after
    // the last change to telegram-sent.json. The commits API (path = the
    // marker) answers with that older commit; seeding from it would bring
    // back a sent log without the latest Spanish posts, and re-post them.
    const pre = join(r.root, 'pre');
    git(r.root, 'init', '-q', '--bare', '-b', 'main', pre);
    git(pre, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
    const w = clone({ ...r, origin: pre }, 'pre-work');
    write(w, 'telegram-sent.json', '{"entries":["en"]}\n');
    write(w, 'telegram-sent-es.json', '{"entries":["es1"]}\n');
    git(w, 'add', '.'); git(w, 'commit', '-qm', 'both'); git(w, 'push', '-q', 'origin', 'main');
    const touchedMarker = git(w, 'rev-parse', 'HEAD');
    write(w, 'telegram-sent-es.json', '{"entries":["es1","es2"]}\n');
    git(w, 'add', '.'); git(w, 'commit', '-qm', 'spanish only'); git(w, 'push', '-q', 'origin', 'main');

    const job = clone({ ...r, origin: pre }, 'pre-job', true);
    const h = harness(r, job);
    h.deps.fetch = (async () => new Response(JSON.stringify([{ sha: touchedMarker, parents: [] }]), { status: 200 })) as unknown as typeof fetch;
    await pull(h.deps, 'telegram');
    expect(read(job, 'telegram-sent-es.json')).toBe('{"entries":["es1","es2"]}\n');
    expect(read(job, 'telegram-sent.json')).toBe('{"entries":["en"]}\n');
    expect(readLease(h.deps, 'telegram')).toBe('');
  });

  it('CLI: rejects unknown names and a push of two branches at once', async () => {
    const h = harness(r, clone(r, 'job'));
    expect(await main(['pull', 'state'], h.deps)).toBe(2);
    expect(await main(['push', 'light-scan', 'telegram'], h.deps)).toBe(2);
    expect(await main(['nope', 'light-scan'], h.deps)).toBe(2);
  });
});
