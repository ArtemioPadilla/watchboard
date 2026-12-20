import { describe, expect, it } from 'vitest';
import { checkSummary, emptySummary, figuresOf, summaryView, type CheckContext, type SummaryFile } from './bullets';

const SRC = 'https://www.reuters.com/world/peru-quake';
const ctx = (over: Partial<CheckContext> = {}): CheckContext => ({
  events: new Map([['quake', { title: 'Magnitude 7.1 earthquake strikes southern Peru', detail: 'At least 21 people were killed and 1,200 homes damaged.', sources: [SRC] }]]),
  now: '2026-12-10T12:00:00.000Z',
  pipeline: 'hourly-scan',
  ...over,
});
const withBullets = (bullets: unknown[]) => ({ version: 1, events: { quake: { bullets } } });

describe('figuresOf', () => {
  it('normalises thousands separators and decimal commas', () => {
    expect(figuresOf('1,200 homes, 7.1 quake, 3,5 % y 1.200 casas')).toEqual(['1200', '7.1', '3.5']);
  });
});

describe('checkSummary', () => {
  it('accepts a sourced bullet and stamps id, time and pipeline', () => {
    const r = checkSummary(emptySummary(), withBullets([{ text: 'Officials said at least 21 people were killed, Reuters reports.', sources: [SRC] }]), ctx());
    expect(r.rejected).toEqual([]);
    const b = r.file.events.quake.bullets[0];
    expect(b).toMatchObject({ addedAt: '2026-12-10T12:00:00.000Z', pipeline: 'hourly-scan' });
    expect(b.id).toMatch(/^b-[a-z0-9]+$/);
  });
  it('refuses figures absent from the event and its sources, URLs the event does not cite and pipeline wording', () => {
    const r = checkSummary(emptySummary(), withBullets([
      { text: 'Officials said at least 35 people were killed in the quake.', sources: [SRC] },
      { text: 'Rescuers are still searching collapsed homes in the south.', sources: ['https://other.example/x'] },
      { text: 'Watchboard logged the quake as the strongest in a decade.', sources: [SRC] },
      { text: 'Too short', sources: [SRC] },
    ]), ctx());
    expect(r.accepted).toEqual([]);
    expect(r.rejected.map((x) => x.reason)).toEqual([
      'figure 35 is not in the event or its sources',
      'cites no source URL of the event or of its coverage',
      'pipeline wording',
      'text must be 20-280 characters',
    ]);
  });
  it('accepts a bullet citing an outlet of the coverage, with figures from its headline', () => {
    const AP = 'https://apnews.com/article/peru-quake-toll';
    const c = ctx({ events: new Map([['quake', { title: 'Magnitude 7.1 earthquake strikes southern Peru', detail: 'At least 21 people were killed.', sources: [SRC], coverage: [{ url: AP, headline: 'Peru quake toll climbs to 35 as rescuers dig' }] }]]) });
    const r = checkSummary(emptySummary(), withBullets([
      { text: 'The AP reports the death toll climbed to 35 as rescuers kept digging.', sources: [AP] },
      { text: 'The AP reports 40 people are still missing in the south.', sources: [AP] },
    ]), c);
    expect(r.accepted).toHaveLength(1);
    expect(r.rejected.map((x) => x.reason)).toEqual(['figure 40 is not in the event or its sources']);
  });
  it('accepts a figure found in the text of a cited source page', () => {
    const r = checkSummary(emptySummary(), withBullets([{ text: 'The death toll rose to 35, the civil defence agency said.', sources: [SRC] }]), ctx({ sourceText: new Map([[SRC, 'The toll rose to 35 on Thursday.']]) }));
    expect(r.accepted).toHaveLength(1);
  });
  it('restores committed bullets the agent edited, and corrects by superseding', () => {
    const first = checkSummary(emptySummary(), withBullets([{ text: 'At least 21 people were killed, officials said.', sources: [SRC] }]), ctx()).file;
    const old = first.events.quake.bullets[0];
    const edited = withBullets([{ ...old, text: 'At least 1,200 people were killed, officials said.' }, { text: 'Officials raised the count of damaged homes to 1,200.', sources: [SRC], supersedes: old.id }]);
    const r = checkSummary(first as SummaryFile, edited, ctx({ now: '2026-12-11T08:00:00.000Z' }));
    expect(r.restored).toBe(1);
    const [a, b] = r.file.events.quake.bullets;
    expect(a.text).toBe(old.text);
    expect(a.supersededBy).toBe(b.id);
    const view = summaryView(r.file.events.quake.bullets);
    expect(view.current.map((x) => x.id)).toEqual([b.id]);
    expect(view.history.map((x) => x.id)).toEqual([b.id, a.id]);
    expect(view.updatedAt).toBe('2026-12-11T08:00:00.000Z');
  });
  it('refuses a bullet that repeats a current one, and an unknown event', () => {
    const base = checkSummary(emptySummary(), withBullets([{ text: 'At least 21 people were killed, officials said.', sources: [SRC] }]), ctx()).file;
    const again = { version: 1, events: { quake: { bullets: [...base.events.quake.bullets, { text: 'Officials said at least 21 people were killed.', sources: [SRC] }] }, nope: { bullets: [{ text: 'Something happened somewhere today.', sources: [SRC] }] } } };
    const r = checkSummary(base as SummaryFile, again, ctx());
    expect(r.rejected.map((x) => x.reason)).toEqual(['unknown event id', 'says what an existing bullet says']);
  });
});
