import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { checkQuote, checkSeries, pageText } from './lib/evidence-check';
import { settle, type Fetcher } from './settle-evidence';

const HTML = `<html><head><script type="application/ld+json">{"articleBody":"She added: \\u201cwe will rebuild every single school\\u201d"}</script>
<script>var quote = "never shown to anybody at all";</script></head>
<body><article><p>Danielle Bell, head of the mission, urged the world not to &ldquo;become <em>numb</em> to the deadly toll the war exacts on Ukraine&rsquo;s civilians.&rdquo;</p>
<p>The rate went from 1.00 in June to 1.25 in September and 1.50 on Friday.</p></article></body></html>`;

describe('checkQuote', () => {
  const page = pageText(HTML);
  const said = 'become numb to the deadly toll the war exacts on Ukraine’s civilians';

  it('finds literal words through tags, entities and typographic quotes', () => {
    expect(checkQuote(`“${said}.”`, 'Danielle Bell', page)).toEqual({ ok: true });
    expect(checkQuote('become numb […] exacts on Ukraine\'s civilians', 'Bell', page)).toEqual({ ok: true });
    expect(checkQuote('We will rebuild every single school', 'Danielle Bell', page)).toEqual({ ok: true });
  });

  it('refuses a paraphrase, a changed word, a few words, another speaker and text nobody sees', () => {
    expect(checkQuote('become indifferent to the deadly toll of the war', 'Danielle Bell', page).ok).toBe(false);
    expect(checkQuote(said.replace('deadly', 'terrible'), 'Danielle Bell', page).ok).toBe(false);
    expect(checkQuote('the deadly toll', 'Danielle Bell', page)).toMatchObject({ ok: false, reason: 'only 3 literal word(s)' });
    expect(checkQuote(said, 'António Guterres', page)).toMatchObject({ ok: false, reason: 'the page does not name the speaker' });
    expect(checkQuote('never shown to anybody at all', 'Danielle Bell', page).ok).toBe(false);
    // Segments out of order are not what was said.
    expect(checkQuote('exacts on Ukraine\'s civilians … become numb to the deadly toll', 'Bell', page).ok).toBe(false);
  });
});

describe('checkSeries', () => {
  const page = pageText(HTML);
  it('keeps values the page prints, ending in the card\'s figure', () => {
    expect(checkSeries([{ value: 1 }, { value: 1.25 }, { value: 1.5 }], '1.50%', page)).toEqual({ ok: true });
    expect(checkSeries([{ value: 1 }, { value: 1.25 }], '1.50%', page)).toMatchObject({ ok: false, reason: 'the curve ends at 1.25, the card says 1.50%' });
    expect(checkSeries([{ value: 0.9 }, { value: 1.5 }], '1.50%', page)).toMatchObject({ ok: false });
  });
});

describe('settle', () => {
  const roots: string[] = [];
  afterEach(() => { for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true }); });

  const legacy = { id: 'bell', name: 'Danielle Bell', role: 'Head of HRMMU', avatar: 'un', initial: 'D', quote: 'An old quotation nobody sourced.', lastUpdated: '2026-03-01' };
  const quote = 'become numb to the deadly toll the war exacts on Ukraine’s civilians';
  const quoteSource = { name: 'UN News', url: 'https://news.un.org/en/story/1', date: '2026-11-17', tier: 1 };

  function repo(rows: unknown[], file = 'political.json') {
    const root = mkdtempSync(join(tmpdir(), 'evidence-'));
    roots.push(root);
    const path = join(root, 'trackers/t/data', file);
    mkdirSync(dirname(path), { recursive: true });
    const put = (v: unknown) => writeFileSync(path, JSON.stringify(v, null, 2) + '\n');
    put(rows);
    const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...a], { cwd: root });
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'base');
    return { root, put, get: () => JSON.parse(readFileSync(path, 'utf8')) };
  }
  const read: Fetcher = async (url) => (url.includes('403') ? { status: 403, text: '' } : { status: 200, text: pageText(HTML) });

  it('keeps a quote its page prints, with the tier of the table, and reads no untouched row', async () => {
    const r = repo([legacy]);
    const urls: string[] = [];
    r.put([legacy, { ...legacy, id: 'new', quote, quoteSource: { ...quoteSource, url: 'https://example-blog.net/a', tier: 1 } }]);
    const out = await settle(r.root, { base: 'HEAD', read: async (u) => (urls.push(u), read(u)) });
    expect(out).toMatchObject([{ rowId: 'new', kept: true }]);
    expect(urls).toEqual(['https://example-blog.net/a']);
    expect(r.get()[0]).toEqual(legacy);
    expect(r.get()[1].quoteSource.tier).toBe(3);
  });

  it('puts an unproven quote back to the base text and leaves it out of a new row; other fields stay', async () => {
    const r = repo([legacy]);
    r.put([
      { ...legacy, role: 'Former head of HRMMU', quote: 'Words with no page behind them at all.' },
      { ...legacy, id: 'refused', quote, quoteSource: { ...quoteSource, url: 'https://news.un.org/403' } },
      { ...legacy, id: 'aggregator', quote, quoteSource: { ...quoteSource, url: 'https://news.google.com/rss/articles/x' } },
      { ...legacy, id: 'malformed', quote, quoteSource: { url: 'javascript:alert(1)' } },
    ]);
    const out = await settle(r.root, { base: 'HEAD', read });
    expect(out.map((o) => o.kept)).toEqual([false, false, false, false]);
    const [a, ...rest] = r.get();
    expect(a).toEqual({ ...legacy, role: 'Former head of HRMMU' });
    for (const row of rest) {
      expect(row).not.toHaveProperty('quote');
      expect(row).not.toHaveProperty('quoteSource');
      expect(row.name).toBe('Danielle Bell');
    }
  });

  it('drops a curve the page does not print and claim links that do not exist', async () => {
    const econ = { id: 'rate', label: 'Rate', value: '1.50%', change: '+0.25', direction: 'up', color: 'red', source: 'BOJ' };
    const src = { name: 'BOJ', url: 'https://www.boj.or.jp/x', tier: 1 };
    const e = repo([econ], 'econ.json');
    e.put([{ ...econ, series: [{ date: '2026-09', value: 1.25 }, { date: '2026-12', value: 1.5 }], seriesSource: src }]);
    expect(await settle(e.root, { base: 'HEAD', read })).toMatchObject([{ kind: 'series', kept: true }]);
    e.put([{ ...econ, series: [{ date: '2026-09', value: 7 }, { date: '2026-12', value: 1.5 }], seriesSource: src }]);
    expect(await settle(e.root, { base: 'HEAD', read })).toMatchObject([{ kind: 'series', kept: false }]);
    expect(e.get()).toEqual([econ]);

    const claim = { id: 'c', question: 'q', sideA: { label: 'a', text: 'a' }, sideB: { label: 'b', text: 'b' }, resolution: 'r' };
    const c = repo([claim], 'claims.json');
    c.put([{ ...claim, sources: [src, { ...src, url: 'https://gone.example/404' }, { ...src, url: 'https://paywall.example/403' }] }]);
    const out = await settle(c.root, { base: 'HEAD', read: async (u) => (u.includes('404') ? { status: 404, text: '' } : read(u)) });
    expect(out.map((o) => o.kept)).toEqual([true, false, true]);
    expect(c.get()[0].sources.map((s: { url: string }) => s.url)).toEqual(['https://www.boj.or.jp/x', 'https://paywall.example/403']);
  });

  it('past its time budget nothing is accepted', async () => {
    const r = repo([legacy]);
    r.put([legacy, { ...legacy, id: 'late', quote, quoteSource }]);
    let now = 0;
    const out = await settle(r.root, { base: 'HEAD', read, budgetMs: -1, clock: () => now++ });
    expect(out).toMatchObject([{ kept: false }]);
  });

  describe('figures', () => {
    const kpi = { id: 'k', label: 'Schools rebuilt', value: '1.25', color: 'red', source: 'UN News (Nov 17, 2026)', sourceUrl: 'https://news.un.org/en/story/1', contested: false, lastUpdated: '2026-12-21' };
    const opts = { base: 'HEAD', read, today: '2026-12-24' };

    it('keep a page that prints them and lose one that does not, whoever wrote it', async () => {
      const r = repo([kpi], 'kpis.json');
      r.put([{ ...kpi, value: '1.50', lastUpdated: '2026-12-24' }]);
      expect(await settle(r.root, opts)).toMatchObject([{ kind: 'figure', kept: true }]);
      expect(r.get()[0].sourceUrl).toBe(kpi.sourceUrl);
      // The old page under a new figure is a source for nothing.
      r.put([{ ...kpi, value: '9.75', source: 'Another body', lastUpdated: '2026-12-24' }]);
      expect(await settle(r.root, opts)).toMatchObject([{ kind: 'figure', kept: false }]);
      expect(r.get()[0]).not.toHaveProperty('sourceUrl');
    });

    it('drop an address that is none before the schema sees it, and give back a good one', async () => {
      const r = repo([kpi], 'kpis.json');
      r.put([{ ...kpi, sourceUrl: 'see the report' }]);
      await settle(r.root, opts);
      expect(r.get()).toEqual([kpi]);
    });

    it('were checked the day their text changed', async () => {
      const r = repo([kpi], 'kpis.json');
      r.put([{ ...kpi, value: '1.50', delta: 'down 2% on Dec 23' }]);
      await settle(r.root, opts);
      expect(r.get()[0].lastUpdated).toBe('2026-12-24');
      r.put([{ ...kpi, value: '1.50', delta: 'down 2% on Dec 23', lastUpdated: '2026-12-22' }]);
      await settle(r.root, opts);
      expect(r.get()[0].lastUpdated).toBe('2026-12-24');
    });
  });
});
