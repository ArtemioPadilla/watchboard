import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { lintEvent, toEventRef, type EventRef } from '../scripts/lib/event-lint';
import { GitError, extractPublishedDate, fetchSourceTexts, type FetchLike } from '../scripts/lib/new-events';
import { lintRepo, main } from '../scripts/lint-new-events';

const NOW = new Date('2026-12-08T12:00:00Z');

interface FixtureEvent {
  tracker: string;
  partition: string;
  event: Record<string, unknown>;
}
interface FixtureCase extends FixtureEvent {
  tag: string;
  audit: string;
  verdict: string;
  expectRule: string | null;
}
const fixture = JSON.parse(
  readFileSync(join(__dirname, 'fixtures/lint-new-events/fact-check-2026-12.json'), 'utf8'),
) as { cases: FixtureCase[]; context: FixtureEvent[] };

/** Lint one fact-check event as if a run had just added it, against its tracker's context events. */
function lintCase(c: FixtureCase) {
  const ctxEvents = fixture.context.filter((e) => e.tracker === c.tracker);
  const refs: EventRef[] = ctxEvents.map((e, i) => ({
    ...toEventRef(e.event, e.tracker, `trackers/${e.tracker}/data/events/${e.partition}.json`, e.partition, false),
    order: i,
  }));
  const file = `trackers/${c.tracker}/data/events/${c.partition}.json`;
  const self = { ...toEventRef(c.event, c.tracker, file, c.partition, true), order: refs.length };
  return lintEvent(c.event, {
    tracker: c.tracker,
    temporal: 'live',
    file,
    partitioned: true,
    self,
    corpus: [...refs, self],
    now: NOW,
  }).issues;
}

/**
 * Review item AI-05, "Hecho cuando": the fact-check errors that are
 * detectable offline are rejected in a fixture test. The fixture holds the
 * 26 sampled events whose verdict was not "Correcto", copied from the data.
 */
describe('the 2026-12 fact-check, replayed', () => {
  const detectable = fixture.cases.filter((c) => c.expectRule);
  const undetectable = fixture.cases.filter((c) => !c.expectRule);

  it.each(detectable.map((c) => [c.tag, c.verdict, c.expectRule, c] as const))(
    '%s (%s) is rejected by %s',
    (_tag, _verdict, rule, c) => {
      const errors = lintCase(c).filter((i) => i.severity === 'error');
      expect(errors.map((i) => i.rule)).toContain(rule);
      expect(errors.every((i) => i.file === `trackers/${c.tracker}/data/events/${c.partition}.json` && i.id === c.event.id)).toBe(true);
    },
  );

  it('rejects at least the 18 the review counted as detectable', () => {
    const rejected = fixture.cases.filter((c) => lintCase(c).some((i) => i.severity === 'error'));
    expect(rejected.length).toBeGreaterThanOrEqual(18);
    expect(rejected.map((c) => c.tag).sort()).toEqual(detectable.map((c) => c.tag).sort());
  });

  // What a deterministic offline check cannot see: an exaggerated frame
  // (general #1), a date error with no date in the URL (general #16, #29).
  // Conflicto #14 cites only a Google News link: its date is still not
  // checkable, but since 2026-12-20 the one "unverified" rule rejects it for
  // resting on tier 4 alone. Conflicto #5 is Reuters found through Google News,
  // which since 2026-12-24 is Reuters by the table (outletBehindGoogleNews).
  // Pinned so a future rule
  // that starts catching them updates the fixture deliberately.
  it.each(undetectable.map((c) => [c.tag, c.verdict, c] as const))('%s (%s) is not detectable offline', (_tag, _verdict, c) => {
    expect(lintCase(c).filter((i) => i.severity === 'error')).toEqual([]);
  });
});

// ── git diff integration ──

function git(dir: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'user.email=lint@test', '-c', 'user.name=lint', '-c', 'commit.gpgsign=false', ...args], { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
}

const goodEvent = (id: string, date: string) => ({
  id,
  year: date,
  title: `Event ${id}`,
  type: 'political',
  detail: 'd',
  sources: [{ name: 'Reuters', tier: 2, url: `https://www.reuters.com/world/${id}` }],
});

describe('lintRepo on a git checkout', () => {
  let dir: string;
  const evFile = (d: string) => join(dir, 'trackers/demo/data/events', `${d}.json`);

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'lint-events-'));
    mkdirSync(join(dir, 'trackers/demo/data/events'), { recursive: true });
    writeFileSync(join(dir, 'trackers/demo/tracker.json'), JSON.stringify({ slug: 'demo', temporal: 'live' }));
    // An existing event that is itself bad: it must NOT be reported, it is not new.
    writeFileSync(evFile('2026-12-01'), JSON.stringify([{ ...goodEvent('old-bad', 'Dec 1, 2026'), year: '2026' }]));
    git(dir, 'init', '-q');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'base');

    // The run: one event appended to a tracked file, one new untracked partition.
    writeFileSync(
      evFile('2026-12-01'),
      JSON.stringify([
        { ...goodEvent('old-bad', 'Dec 1, 2026'), year: '2026', title: 'edited title' },
        goodEvent('appended-ok', 'Dec 1, 2026'),
      ]),
    );
    writeFileSync(
      evFile('2026-12-02'),
      JSON.stringify([
        { ...goodEvent('gn-tier2', 'Dec 2, 2026'), sources: [{ name: 'Google News', tier: 2, url: 'https://news.google.com/rss/articles/CBMi9' }] },
      ]),
    );
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('lints only events added since the base ref, staged or untracked', async () => {
    const report = await lintRepo({ root: dir, base: 'HEAD', now: NOW, triage: false });
    expect(report.changedFiles).toBe(2);
    expect(report.newEvents).toBe(2);
    expect(report.issues.map((i) => [i.file, i.id, i.rule, i.severity])).toEqual([
      ['trackers/demo/data/events/2026-12-02.json', 'gn-tier2', 'source-tier', 'error'],
      // Its only source is tier 4 by the table: the one "unverified" rule marks it (2026-12-20).
      ['trackers/demo/data/events/2026-12-02.json', 'gn-tier2', 'unverified-high-impact', 'error'],
      ['trackers/demo/data/events/2026-12-02.json', 'gn-tier2', 'report-date', 'warning'],
    ]);
  });

  it('sees a new partition after `git add` too (the nightly finalize stages trackers/)', async () => {
    git(dir, 'add', 'trackers');
    const report = await lintRepo({ root: dir, base: 'HEAD', now: NOW, triage: false });
    expect(report.newEvents).toBe(2);
    git(dir, 'reset', '-q');
  });

  it('--strict exits 1 on errors, 0 without; a bad ref exits 2 instead of reporting nothing', async () => {
    const out: string[] = [];
    expect(await main(['--strict', '--no-triage'], (s) => out.push(s), dir)).toBe(1);
    expect(out.join('\n')).toMatch(/ERROR\s+trackers\/demo\/data\/events\/2026-12-02\.json\s+gn-tier2\s+\[source-tier\]/);
    expect(await main(['--no-triage'], () => {}, dir)).toBe(0);
    expect(await main(['--base', 'no-such-ref'], () => {}, dir)).toBe(2);
    await expect(lintRepo({ root: dir, base: 'no-such-ref' })).rejects.toBeInstanceOf(GitError);
  });

  it('--github emits one annotation per issue with file and id', async () => {
    const out: string[] = [];
    await main(['--github', '--no-triage'], (s) => out.push(s), dir);
    expect(out.filter((l) => l.startsWith('::'))).toEqual([
      expect.stringMatching(/^::error file=trackers\/demo\/data\/events\/2026-12-02\.json,title=source-tier::gn-tier2: /),
      expect.stringMatching(/^::error file=trackers\/demo\/data\/events\/2026-12-02\.json,title=unverified-high-impact::gn-tier2: /),
      expect.stringMatching(/^::warning file=trackers\/demo\/data\/events\/2026-12-02\.json,title=report-date::gn-tier2: /),
    ]);
  });
});

// ── --fetch (opt-in; never in CI) ──

describe('fetchSourceTexts', () => {
  const page = (published: string, body: string) =>
    `<html><head><meta property="article:published_time" content="${published}"><script>var x = "149";</script></head><body><p>${body}</p></body></html>`;

  it('extracts the publication date and visible text, skipping aggregator links and counting failures', async () => {
    const seen: string[] = [];
    const fetchImpl: FetchLike = async (url) => {
      seen.push(url);
      if (url.includes('broken')) throw new Error('ECONNRESET');
      return {
        ok: true,
        status: 200,
        headers: { get: () => 'text/html; charset=utf-8' },
        text: async () => page('2026-10-05T08:00:00+05:30', 'Russia says it hit a Kyiv bridge, 2 vessels'),
      };
    };
    const { texts, stats } = await fetchSourceTexts(
      ['https://www.thehindu.com/news/a.ece', 'https://news.google.com/rss/articles/x', 'https://broken.example.com/x'],
      { fetchImpl },
    );
    expect(seen).not.toContain('https://news.google.com/rss/articles/x');
    expect(stats).toEqual({ attempted: 2, fetched: 1, failed: 1, skipped: 1 });
    const t = texts.get('thehindu.com/news/a.ece')!;
    expect(t.publishedAt).toBe('2026-10-05');
    expect(t.text).toContain('Kyiv bridge');
    expect(t.text).not.toContain('var x'); // scripts are not page text
  });

  it('reads JSON-LD datePublished when there is no meta tag', () => {
    expect(extractPublishedDate('<script type="application/ld+json">{"datePublished":"2026-08-19T10:00:00Z"}</script>')).toBe('2026-08-19');
    expect(extractPublishedDate('<p>no date</p>')).toBeNull();
  });

  it('feeds lintRepo: a fetched publication date makes a re-dated event a stale-source error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-fetch-'));
    try {
      mkdirSync(join(dir, 'trackers/demo/data/events'), { recursive: true });
      writeFileSync(join(dir, 'trackers/demo/tracker.json'), '{}');
      git(dir, 'init', '-q');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
      writeFileSync(
        join(dir, 'trackers/demo/data/events/2026-10-16.json'),
        JSON.stringify([{ ...goodEvent('bridge', 'Oct 16, 2026'), sources: [{ name: 'The Hindu', tier: 2, url: 'https://www.thehindu.com/news/a.ece' }] }]),
      );
      const fetchImpl: FetchLike = async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => page('2026-10-05', 'x') });
      const offline = await lintRepo({ root: dir, now: NOW, triage: false });
      expect(offline.issues).toEqual([]);
      const online = await lintRepo({ root: dir, now: NOW, triage: false, fetchImpl });
      expect(online.issues.map((i) => i.rule)).toEqual(['stale-source']);
      expect(online.fetch).toMatchObject({ fetched: 1 });
      const lastYear = await lintRepo({ root: dir, now: NOW, triage: false, fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => 'text/html' }, text: async () => page('2025-10-17', 'x') }) });
      expect(lastYear.issues.map((i) => [i.rule, i.severity])).toEqual([['old-source', 'error']]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('lintRepo never turns a broken file into "no new events"', () => {
  it('reports an unparseable changed partition as an invalid-file error', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'lint-broken-'));
    try {
      mkdirSync(join(dir, 'trackers/demo/data/events'), { recursive: true });
      git(dir, 'init', '-q');
      git(dir, 'commit', '-q', '--allow-empty', '-m', 'base');
      writeFileSync(join(dir, 'trackers/demo/data/events/2026-12-01.json'), '[{"id": "a",');
      const report = await lintRepo({ root: dir, now: NOW, triage: false });
      expect(report.issues).toMatchObject([{ rule: 'invalid-file', severity: 'error', file: 'trackers/demo/data/events/2026-12-01.json' }]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
