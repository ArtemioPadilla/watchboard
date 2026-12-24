import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { namesDate } from './lib/date-named';
import { renderUpcomingPrompt } from './prompts/upcoming';
import { judgeRow, settleUpcoming } from './settle-upcoming';

const TODAY = '2026-12-22';
const AJ = { name: 'Al Jazeera', url: 'https://www.aljazeera.com/news/2026/12/18/unifil', tier: 2 as const };
const row = (over: Record<string, unknown> = {}) => ({ id: 'mandate-ends', date: '2026-12-31', title: 'The mandate of the UN force in Lebanon ends', titleEs: 'Termina el mandato de la fuerza de la ONU en Líbano', sources: [AJ], ...over });
const page = (text: string, status = 200) => async () => ({ status, text });

describe('namesDate', () => {
  it.each([
    ['ends on Dec 31, 2026', '2026-12-31'], ['ends on 31 December', '2026-12-31'], ['December 31st', '2026-12-31'],
    ['el 18 de julio de 2027', '2027-07-18'], ['le 18 juillet 2027', '2027-07-18'], ['a pause for 24-26 December', '2026-12-26'],
    ['a pause for 24-26 December', '2026-12-24'], ['Dec 24–26', '2026-12-26'], ['(Mar 27-28, 2027)', '2027-03-28'], ['on 2027-01-05', '2027-01-05'],
    ['North Rhine-Westphalia in April 2027', '2027-04'], ['en abril de 2027', '2027-04'],
  ])('%s names %s', (text, date) => expect(namesDate(text, date)).toBe(true));
  it.each([
    ['ends on December 3', '2026-12-31'], ['in December 2026', '2026-12-31'], ['they may vote on 5 of 12 items', '2027-05-05'],
    ['the vote in April', '2027-04'], ['a pause for 24-26 December', '2026-12-25'], ['version 2027-01-051', '2027-01-05'],
  ])('%s does not name %s', (text, date) => expect(namesDate(text, date)).toBe(false));
});

describe('settleUpcoming', () => {
  let root: string;
  const path = () => join(root, 'trackers/lebanon/data/upcoming.json');
  const put = (rel: string, v: unknown) => { const p = join(root, rel); mkdirSync(dirname(p), { recursive: true }); writeFileSync(p, JSON.stringify(v)); };
  const rows = () => JSON.parse(readFileSync(path(), 'utf8')) as Record<string, unknown>[];
  const git = (...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: root, stdio: 'pipe' });
  const run = (read = page('nothing here')) => settleUpcoming(root, { base: 'HEAD', today: TODAY, read });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'up-'));
    put('trackers/lebanon/data/events/2026-12-18.json', [{ id: 'unifil', title: 'UN Security Council sets the terms of UNIFIL exit', detail: 'The UN force in Lebanon leaves: its mandate ends on Dec 31, 2026.', year: 'Dec 18, 2026', sources: [AJ] }]);
    git('init', '-q'); git('add', '-A'); git('commit', '-qm', 'x');
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it('keeps a row that an event citing the same page states, without opening the page', async () => {
    put('trackers/lebanon/data/upcoming.json', [row({ eventId: 'unifil' })]);
    let opened = 0;
    expect(await run(async () => { opened++; return { status: 200, text: '' }; })).toEqual([{ tracker: 'lebanon', id: 'mandate-ends', did: 'kept' }]);
    expect(opened).toBe(0);
    expect(rows()).toHaveLength(1);
  });

  it('opens the page when no event says it, and an unreadable page proves nothing', async () => {
    const other = { name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 as const };
    const own = row({ id: 'budget', date: '2027-01-20', title: 'Parliament votes on the budget', titleEs: undefined, sources: [other] });
    put('trackers/lebanon/data/upcoming.json', [own]);
    expect((await run(page('Parliament votes on the budget on January 20.')))[0].did).toBe('kept');
    put('trackers/lebanon/data/upcoming.json', [own]);
    expect((await run(page('', 403)))[0]).toMatchObject({ did: 'out', reason: 'no source that could be read names the day' });
    expect(rows()).toEqual([]);
  });

  it.each([
    ['a day nobody states', { date: '2027-01-15' }, /names the day/],
    ['a name nobody states', { title: 'The mandate ends with President Macron in Lebanon' }, /names not in the data/],
    ['a figure nobody states', { title: 'The mandate of 9,800 UN troops in Lebanon ends' }, /figures not in the data/],
    ['a tier 4 source alone', { sources: [{ name: 'X', url: 'https://x.com/a/status/1', tier: 2 }] }, /no tier 1-2 source/],
    ['a past day', { date: '2026-12-20' }, /passed/],
    ['a row that is not one', { date: 'soon' }, /date/],
  ])('takes out %s', async (_n, over, reason) => {
    put('trackers/lebanon/data/upcoming.json', [row({ eventId: 'unifil', ...over })]);
    const [o] = await run();
    expect(o.did).toBe('out');
    expect(o.reason).toMatch(reason);
    expect(rows()).toEqual([]);
  });

  it('drops Spanish that says another figure, and keeps the row', async () => {
    put('trackers/lebanon/data/upcoming.json', [row({ titleEs: 'Termina el mandato de los 9,800 soldados de la ONU en Líbano' })]);
    expect((await run())[0].did).toBe('kept');
    expect(rows()[0].titleEs).toBeUndefined();
  });

  it('puts back a published row a run spoiled, and leaves an untouched one unread', async () => {
    put('trackers/lebanon/data/upcoming.json', [row()]);
    git('add', '-A'); git('commit', '-qm', 'y');
    put('trackers/lebanon/data/upcoming.json', [row({ date: '2027-02-28' })]);
    expect((await run())[0].did).toBe('restored');
    expect(rows()[0].date).toBe('2026-12-31');
    expect(await run()).toEqual([]);
  });

  it('a row leaves days after its day, so the nightly can record what happened first', async () => {
    put('trackers/lebanon/data/upcoming.json', [row({ id: 'old', date: '2026-12-18' }), row({ id: 'recent', date: '2026-12-20' }), row()]);
    git('add', '-A'); git('commit', '-qm', 'y');
    expect(await run()).toEqual([{ tracker: 'lebanon', id: 'old', did: 'over' }]);
    expect(rows().map((r) => r.id)).toEqual(['recent', 'mandate-ends']);
  });
});

it('the prompt asks what happened on the days that have come', () => {
  const text = renderUpcomingPrompt('lebanon', [row({ id: 'old', date: '2026-12-20' }), row()] as never, TODAY);
  const [ahead, over] = text.split('THEIR DAY HAS COME');
  expect(ahead).toContain('mandate-ends');
  expect(ahead).not.toContain('2026-12-20');
  expect(over).toContain('2026-12-20 · old');
  expect(renderUpcomingPrompt('x', [], TODAY)).not.toContain('THEIR DAY');
});

it('the last day may be in the second source', async () => {
  const other = { name: 'Reuters', url: 'https://www.reuters.com/x', tier: 2 as const };
  const read = async (url: string) => ({ status: 200, text: url === AJ.url ? 'The mandate of the UN force in Lebanon ends on Dec 31, 2026.' : 'Troops leave through January 5, 2027.' });
  const v = await judgeRow(row({ until: '2027-01-05', sources: [AJ, other] }), { today: TODAY, read, ownEvents: [], context: () => '' });
  expect(v).toMatchObject({ row: { until: '2027-01-05' } });
});

it('the agent is told what is happening now, and which rows a calendar keeps', () => {
  const text = renderUpcomingPrompt('markets', [row({ id: 'truce', date: '2026-12-21', until: '2026-12-23' }), row()] as never, TODAY);
  const now = text.split('IT IS HAPPENING NOW')[1];
  expect(now).toContain('· truce');
  expect(now).not.toContain('mandate-ends');
  expect(text).toContain('fomc-<day>');
  expect(renderUpcomingPrompt('lebanon', [row()] as never, TODAY)).not.toMatch(/HAPPENING NOW|fomc/);
});
