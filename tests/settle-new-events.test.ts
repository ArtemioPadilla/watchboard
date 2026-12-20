import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { main } from '../scripts/ci/settle-new-events';

function git(dir: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'user.email=t@test', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

/**
 * The hourly act job's settle pass on a real git checkout: what the agent
 * added against HEAD is merged, cleaned or marked; what was there is not.
 */
describe('settle-new-events on a git checkout', () => {
  const dir = mkdtempSync(join(tmpdir(), 'settle-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const ev = join(dir, 'trackers/israel/data/events');
  mkdirSync(ev, { recursive: true });
  const scmp = { name: 'SCMP', tier: 2, url: 'https://www.scmp.com/news/world/article/3378731/israel-protests' };
  const old = { id: 'tel-aviv-protests', year: 'Dec 19, 2026', title: 'Six police officers injured in Tel Aviv protests against the government', type: 'political', detail: 'd', sources: [scmp], status: 'unverified', confidenceReason: 'Single source rated tier 4 (aggregator).' };
  const untouched = { id: 'old-note', year: 'Dec 18, 2026', title: 'Old', type: 'political', detail: 'The article could not be opened by this job.', sources: [scmp] };
  writeFileSync(join(ev, '2026-12-19.json'), JSON.stringify([old], null, 2));
  writeFileSync(join(ev, '2026-12-18.json'), JSON.stringify([untouched], null, 2));
  git(dir, 'init', '-q');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'base');

  it('merges the duplicate, writes the id map, and leaves events that were on HEAD alone', () => {
    const guardian = { name: 'The Guardian', tier: 2, url: 'https://www.theguardian.com/world/2026/dec/20/israel-protests' };
    writeFileSync(join(ev, '2026-12-20.json'), JSON.stringify([
      { id: 'protests-guardian', year: 'Dec 20, 2026', title: 'Six police officers injured as protests against the government hit Tel Aviv', type: 'political', detail: 'd', sources: [guardian] },
    ], null, 2));
    const out = join(dir, 'merged.json');
    expect(main(['--tracker', 'israel', '--out', out], dir, new Date('2026-12-20T10:00:00Z'))).toBe(0);
    expect(JSON.parse(readFileSync(out, 'utf8'))).toEqual({ 'protests-guardian': 'tel-aviv-protests' });
    expect(JSON.parse(readFileSync(join(ev, '2026-12-20.json'), 'utf8'))).toEqual([]);
    const merged = JSON.parse(readFileSync(join(ev, '2026-12-19.json'), 'utf8'))[0];
    expect(merged.sources.map((s: { url: string }) => s.url)).toEqual([scmp.url, guardian.url]);
    expect(merged.status).toBeUndefined(); // two tier-2 outlets now, and the old reason only blamed a tier
    expect(JSON.parse(readFileSync(join(ev, '2026-12-18.json'), 'utf8'))[0].detail).toBe(untouched.detail);
  });

  it('refuses a bad slug; a dry run writes nothing', () => {
    expect(main(['--tracker', 'a;b'], dir)).toBe(2);
    writeFileSync(join(ev, '2026-12-21.json'), JSON.stringify([{ id: 'n', year: 'Dec 21, 2026', title: 'Strike kills 4', type: 'military', detail: 'x', sources: [{ name: 'Blog', tier: 3, url: 'https://blog.example/x' }] }], null, 2));
    const before = readFileSync(join(ev, '2026-12-21.json'), 'utf8');
    expect(main(['--tracker', 'israel', '--dry-run'], dir, new Date('2026-12-21T10:00:00Z'))).toBe(0);
    expect(readFileSync(join(ev, '2026-12-21.json'), 'utf8')).toBe(before);
    expect(main(['--tracker', 'israel'], dir, new Date('2026-12-21T10:00:00Z'))).toBe(0);
    expect(JSON.parse(readFileSync(join(ev, '2026-12-21.json'), 'utf8'))[0].status).toBe('unverified');
  });
});
