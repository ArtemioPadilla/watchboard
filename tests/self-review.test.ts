import { describe, it, expect } from 'vitest';
import {
  dueDimensions, fingerprint, fingerprintMarker, extractFingerprint,
  filterFindings, retirableIssues, nextState, resolved, DAY_MS,
  sameFinding, titleOverlap, openFindingRef, duplicateIssues, nextDue, opsSummary,
  SUMMARY_MAX_CHARS,
  type Registry, type Finding, type OpenIssue,
} from '../scripts/lib/self-review';
import { readFileSync } from 'fs';

const reg: Registry = {
  defaults: { intervalDays: 14, maxFindings: 3, maxTurns: 30 },
  dimensions: [
    { id: 'a', title: 'A', prompt: 'p', intervalDays: 7 },
    { id: 'b', title: 'B', prompt: 'p' },
    { id: 'c', title: 'C', prompt: 'p', enabled: false },
  ],
};
const NOW = new Date('2026-10-15T00:00:00Z');
const ago = (d: number) => new Date(NOW.getTime() - d * DAY_MS).toISOString();

describe('resolved', () => {
  it('falls back to registry defaults', () => {
    expect(resolved(reg.dimensions[1], reg)).toEqual({ intervalDays: 14, maxFindings: 3, maxTurns: 30 });
  });
  it('lets a dimension override', () => {
    expect(resolved(reg.dimensions[0], reg).intervalDays).toBe(7);
  });
});

describe('dueDimensions', () => {
  it('runs one at a time by default', () => {
    // Six agent runs in one cron would be a lot of spend and would land six
    // batches of issues at once.
    expect(dueDimensions(reg, {}, NOW)).toHaveLength(1);
  });

  it('treats a never-run dimension as most overdue', () => {
    expect(dueDimensions(reg, { a: ago(0) }, NOW, 5).map((d) => d.id)).toEqual(['b']);
  });

  it('skips dimensions that are not due yet', () => {
    expect(dueDimensions(reg, { a: ago(3), b: ago(3) }, NOW, 5)).toEqual([]);
  });

  it('orders by how overdue, not by registry order', () => {
    const ids = dueDimensions(reg, { a: ago(30), b: ago(100) }, NOW, 5).map((d) => d.id);
    expect(ids).toEqual(['b', 'a']);
  });

  it('never runs a disabled dimension', () => {
    expect(dueDimensions(reg, {}, NOW, 99).map((d) => d.id)).not.toContain('c');
  });

  it('tolerates cron jitter: a 7-day dimension is due a few minutes early', () => {
    // Stamped 09:05 one Tuesday, the next cron starts 09:02: without slack a
    // weekly dimension would skip a whole week on runner jitter.
    const almost = new Date(NOW.getTime() - 7 * DAY_MS + 3 * 60_000).toISOString();
    expect(dueDimensions(reg, { a: almost, b: ago(0) }, NOW, 5).map((d) => d.id)).toEqual(['a']);
  });

  it('honours the per-dimension interval', () => {
    // a is 7 days, b is the 14-day default; at 10 days only a is due.
    expect(dueDimensions(reg, { a: ago(10), b: ago(10) }, NOW, 5).map((d) => d.id)).toEqual(['a']);
  });
});

describe('fingerprint', () => {
  it('does not depend on the wording, which the agent changes every week', () => {
    expect(fingerprint({ dimension: 'd', file: 'a.ts' })).toBe('d|a.ts');
    expect(fingerprint({ dimension: 'd', file: './a.ts ' })).toBe('d|a.ts');
  });
  it('separates the same claim in different files', () => {
    expect(fingerprint({ dimension: 'd', file: 'a.ts' }))
      .not.toBe(fingerprint({ dimension: 'd', file: 'b.ts' }));
  });
  it('round-trips through the issue-body marker', () => {
    const fp = fingerprint({ dimension: 'd', file: 'a.ts' });
    expect(extractFingerprint(`body\n${fingerprintMarker(fp)}\nmore`)).toBe(fp);
  });
  it('returns null when there is no marker', () => {
    expect(extractFingerprint('an ordinary human issue')).toBeNull();
  });
});

// The three issues the self-review filed about its own rotation bug, exactly
// as they sit on GitHub: one defect, three titles, three weeks.
const REAL_DUPES: OpenIssue[] = [
  {
    number: 374,
    title: "[silent-failure] self-review 'Record the run' never commits state.json on first run (untracked file passes `git diff --quiet`)",
    body: "...\n**Location:** `.github/workflows/self-review.yml:122`\n\n<!-- self-review-fp: silent-failure|.github/workflows/self-review.yml|self-review record the run never commits state.json on first run (untracked file passes git diff --quiet) -->",
  },
  {
    number: 380,
    title: '[silent-failure] self-review state.json never committed: `git diff --quiet` ignores untracked files',
    body: '...\n**Location:** `.github/workflows/self-review.yml:122`\n\n<!-- self-review-fp: silent-failure|.github/workflows/self-review.yml|self-review state.json never committed: git diff --quiet ignores untracked files -->',
  },
  {
    number: 394,
    title: "[silent-failure] self-review 'Record the run' guard is always true while state.json is untracked, so nothing is ever committed",
    body: "...\n**Location:** `.github/workflows/self-review.yml:120`\n\n<!-- self-review-fp: silent-failure|.github/workflows/self-review.yml|self-review record the run guard is always true while state.json is untracked, so nothing is ever committed -->",
  },
  {
    number: 384,
    title: '[silent-failure] Post-fix Zod revalidation treats a crashed validator as zero errors',
    body: '...\n**Location:** `.github/workflows/update-data.yml:856`\n\n<!-- self-review-fp: silent-failure|.github/workflows/update-data.yml|post-fix zod revalidation treats a crashed validator as zero errors -->',
  },
];

describe('sameFinding', () => {
  const ref = (title: string, line?: number, file = 'a.ts') => ({ fingerprint: `d|${file}`, title, line });

  it('matches nearby lines in the same file whatever the wording', () => {
    expect(sameFinding(ref('guard is always true', 120), ref('state never committed', 122))).toBe(true);
  });
  it('matches the same claim after its line moved', () => {
    expect(sameFinding(ref('state.json never committed: git diff ignores untracked files', 40),
      ref('state.json is never committed because git diff ignores untracked file', 140))).toBe(true);
  });
  it('keeps distinct defects far apart in one file apart', () => {
    expect(sameFinding(ref('commit with nothing staged', 40), ref('swallowed fetch error', 400))).toBe(false);
  });
  it('never matches across files', () => {
    expect(sameFinding(ref('same words', 1, 'a.ts'), ref('same words', 1, 'b.ts'))).toBe(false);
  });
  it('scores word overlap on stems, ignoring digits and stopwords', () => {
    expect(titleOverlap('commits the files', 'committed file')).toBe(1);
    expect(titleOverlap('step 3 runs too early', 'step 11 runs too early')).toBe(1);
    expect(titleOverlap('', 'x')).toBe(0);
  });
});

describe('openFindingRef', () => {
  it('reads old title-bearing markers as the new identity, plus the line', () => {
    expect(openFindingRef(REAL_DUPES[0])).toEqual({
      number: 374,
      fingerprint: 'silent-failure|.github/workflows/self-review.yml',
      line: 122,
      title: "self-review 'Record the run' never commits state.json on first run (untracked file passes `git diff --quiet`)",
    });
  });
  it('ignores issues a human filed', () => {
    expect(openFindingRef({ number: 1, title: 'x', body: 'no marker' })).toBeNull();
  });
});

describe('duplicateIssues', () => {
  it('collapses #380 and #394 onto #374 and leaves the unrelated finding alone', () => {
    expect(duplicateIssues(REAL_DUPES).map((d) => [d.issue.number, d.of])).toEqual([[380, 374], [394, 374]]);
  });
  it('never touches human issues', () => {
    const human: OpenIssue = { number: 1, title: REAL_DUPES[0].title, body: 'same title, no marker' };
    expect(duplicateIssues([human, REAL_DUPES[0]])).toEqual([]);
  });
});

describe('filterFindings', () => {
  const f = (over: Partial<Finding> = {}): Finding =>
    ({ dimension: 'd', title: 't', file: 'exists.ts', detail: 'x', ...over });
  const exists = (p: string) => p.startsWith('exists');

  it('drops a finding whose cited file is not there', () => {
    // Hallucinated or already fixed; either way it costs a human to find out.
    const r = filterFindings([f({ file: 'gone.ts' })], [], exists, 5);
    expect(r.keep).toHaveLength(0);
    expect(r.dropped[0].reason).toMatch(/does not exist/);
  });

  it('requires a file at all', () => {
    const r = filterFindings([f({ file: '' })], [], exists, 5);
    expect(r.dropped[0].reason).toMatch(/no file cited/);
  });

  it('does not refile something already open', () => {
    const fp = fingerprint(f());
    const open: OpenIssue[] = [{ number: 1, title: 't', body: fingerprintMarker(fp) }];
    expect(filterFindings([f()], open, exists, 5).keep).toHaveLength(0);
  });

  it('does not refile the rotation bug under a fourth title (#374/#380/#394)', () => {
    const fourth = f({
      dimension: 'silent-failure',
      file: '.github/workflows/self-review.yml',
      line: 121,
      title: 'Rotation never advances because Record the run skips an untracked state.json',
    });
    const r = filterFindings([fourth], REAL_DUPES, () => true, 5);
    expect(r.keep).toEqual([]);
    expect(r.dropped[0].reason).toBe('already filed as #374 and still open');
  });

  it('still files a different defect in a file that already has one open', () => {
    const other = f({
      dimension: 'silent-failure',
      file: '.github/workflows/self-review.yml',
      line: 180,
      title: 'Gate step is skipped when the filing step throws',
    });
    expect(filterFindings([other], REAL_DUPES, () => true, 5).keep).toHaveLength(1);
  });

  it('collapses duplicates inside one run', () => {
    expect(filterFindings([f(), f()], [], exists, 5).keep).toHaveLength(1);
  });

  it('enforces the per-run cap and says so', () => {
    const many = [f({ title: 'commit with nothing staged' }), f({ title: 'guard always true' }), f({ title: 'swallowed fetch error' })];
    const r = filterFindings(many, [], exists, 2);
    expect(r.keep).toHaveLength(2);
    expect(r.dropped[0].reason).toMatch(/cap of 2/);
  });

  it('treats two findings differing only by a number as one claim', () => {
    // Intentional: the fingerprint strips digits so a finding that moves
    // from line 42 to line 87 is not filed a second time. The cost is that
    // "3 tests missing" and "40 tests missing" collapse too, which is the
    // behaviour we want — it is the same claim.
    const r = filterFindings(
      [f({ title: 'step 3 runs too early' }), f({ title: 'step 11 runs too early' })],
      [], exists, 5,
    );
    expect(r.keep).toHaveLength(1);
    expect(r.dropped[0].reason).toMatch(/duplicate/);
  });
});

describe('retirableIssues', () => {
  const mk = (n: number, file: string): OpenIssue =>
    ({ number: n, title: 't', body: fingerprintMarker(`dim|${file}`) });

  it('reads the file out of an old title-bearing marker too', () => {
    const old: OpenIssue = { number: 2, title: 't', body: fingerprintMarker('dim|gone.ts|some title') };
    expect(retirableIssues([old], () => false).map((i) => i.number)).toEqual([2]);
  });

  it('retires a finding whose file is gone', () => {
    expect(retirableIssues([mk(1, 'gone.ts')], (p) => p === 'here.ts').map((i) => i.number))
      .toEqual([1]);
  });

  it('leaves a finding alone while its file still exists', () => {
    // The file being present says nothing about whether the problem was
    // fixed; guessing would close real work.
    expect(retirableIssues([mk(1, 'here.ts')], (p) => p === 'here.ts')).toEqual([]);
  });

  it('never touches an issue a human filed', () => {
    const human: OpenIssue = { number: 9, title: 'real bug', body: 'no marker here' };
    expect(retirableIssues([human], () => false)).toEqual([]);
  });
});

describe('nextState', () => {
  it('stamps only the dimensions that ran', () => {
    const s = nextState({ a: ago(30), b: ago(30) }, [reg.dimensions[0]], NOW);
    expect(s.a).toBe(NOW.toISOString());
    expect(s.b).toBe(ago(30));
  });
});

describe('opsSummary', () => {
  const base = { filed: [], dropped: 0, closed: [], open: [], now: NOW };

  it('lists the open backlog oldest first, with ages', () => {
    const text = opsSummary({
      ...base,
      dimension: 'doc-drift',
      agentOutcome: 'success',
      open: [
        { number: 394, title: '[silent-failure] c', body: '', createdAt: ago(2) },
        { number: 374, title: '[silent-failure] a', body: '', createdAt: ago(21) },
      ],
      next: 'dead-config',
    });
    expect(text).toContain('Self-review weekly: doc-drift');
    expect(text).toContain('Open self-review issues: 2 (oldest #374, 21 d)');
    expect(text.indexOf('#374 (21 d)')).toBeLessThan(text.indexOf('#394 (2 d)'));
    expect(text).toContain('Next run: dead-config');
  });

  it('says loudly when the rotation did not advance', () => {
    expect(opsSummary({ ...base, dimension: 'x', stateCommitted: false })).toMatch(/did not reach main/);
    expect(opsSummary({ ...base, dimension: 'x', stateCommitted: true })).not.toMatch(/did not reach main/);
  });

  it('never shows an unreadable backlog as zero', () => {
    expect(opsSummary({ ...base, open: null })).toContain('Open self-review issues: unknown');
  });

  it('still reports a week where nothing was due', () => {
    expect(opsSummary(base)).toContain('no dimension due this week');
  });

  it('stays under the Telegram limit with a huge backlog', () => {
    const open = Array.from({ length: 200 }, (_, i) => ({ number: i, title: 'x'.repeat(300), body: '', createdAt: ago(1) }));
    const filed = Array.from({ length: 50 }, () => ({ title: 'y'.repeat(300) }));
    expect(opsSummary({ ...base, dimension: 'x', open, filed }).length).toBeLessThanOrEqual(SUMMARY_MAX_CHARS);
  });
});

describe('the shipped registry', () => {
  const real: Registry = JSON.parse(readFileSync('self-review/dimensions.json', 'utf8'));

  it('parses and every dimension has what the runner needs', () => {
    expect(real.dimensions.length).toBeGreaterThan(0);
    for (const d of real.dimensions) {
      expect(d.id, 'id').toBeTruthy();
      expect(d.prompt.length, `${d.id} prompt`).toBeGreaterThan(80);
      expect(d.why, `${d.id} must say why it earns a slot`).toBeTruthy();
    }
  });

  it('has unique ids, since they key the state file', () => {
    const ids = real.dimensions.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('cannot file an unbounded number of issues in one run', () => {
    for (const d of real.dimensions) {
      expect(resolved(d, real).maxFindings).toBeLessThanOrEqual(6);
    }
  });

  it('rotates rather than firing everything at once', () => {
    // With empty state everything is due; the runner must still take one.
    expect(dueDimensions(real, {}, NOW)).toHaveLength(1);
  });

  it('advances: once a run is stamped, the next weekly run picks another dimension', () => {
    // The acceptance test for O-04. Before the fix state.json never reached
    // main, so every Tuesday started from {} and picked the same dimension.
    const first = dueDimensions(real, {}, NOW)[0];
    const state = nextState({}, [first], NOW);
    const second = nextDue(real, state, NOW);
    expect(second).not.toBeNull();
    expect(second!.id).not.toBe(first.id);
  });

  it('visits every enabled dimension within a few months of weekly runs', () => {
    let state = {};
    const seen = new Set<string>();
    for (let week = 0; week < 16; week++) {
      const now = new Date(NOW.getTime() + week * 7 * DAY_MS);
      const d = dueDimensions(real, state, now)[0];
      if (!d) continue;
      seen.add(d.id);
      state = nextState(state, [d], now);
    }
    const enabled = real.dimensions.filter((d) => d.enabled !== false).map((d) => d.id);
    expect([...seen].sort()).toEqual([...enabled].sort());
  });
});

describe('self-review.yml', () => {
  const wf = readFileSync('.github/workflows/self-review.yml', 'utf8');
  const record = wf.slice(wf.indexOf('- name: Record the run'), wf.indexOf('- name: Gate on the analysis outcome'));

  it('guards the state commit with a check that sees an untracked file', () => {
    // `git diff --quiet` ignores untracked files: with no state.json on main
    // it always said "unchanged", so the rotation never advanced.
    expect(record).not.toMatch(/git diff --quiet/);
    expect(record).toMatch(/git status --porcelain -- self-review\/state\.json/);
  });

  it('pushes the state with the retrying helper, not a bare push', () => {
    expect(record).toMatch(/push-state\.sh/);
    expect(record).not.toMatch(/^\s*git push\s*$/m);
  });

  it('sends a weekly summary to the private ops chat, whatever happened', () => {
    const notify = wf.slice(wf.indexOf('- name: Weekly summary to the ops chat'));
    expect(notify).toMatch(/!cancelled\(\)/);
    expect(notify).toMatch(/scripts\/self-review-notify\.ts/);
    expect(notify).toMatch(/TELEGRAM_ALERT_CHAT_ID/);
    expect(readFileSync('scripts/self-review-notify.ts', 'utf8')).toMatch(/scripts\/ci\/ops-alert\.sh/);
  });
});
