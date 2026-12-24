import { economyFacts, type EconomyFact } from './edition';
import { describe, expect, it } from 'vitest';
import {
  chooseStories, EDITION_MAX, EditionSchema, exclusion, groupEvents, isConflict, MAX_CONFLICT, nearness, offeredDates, storySources, storyText, storyTitle, toStory, upcomingDates,
  type Edition, type EditionEvent,
} from './edition';

const TODAY = '2026-12-22';
let n = 0;
/** A word of its own per event, so no two headlines look alike. */
const word = (i: number, salt: string) => `${salt}${[...String(i)].map((d) => 'bcdfghklmn'[Number(d)] + 'aeiou'[Number(d) % 5]).join('')}`;
const ev = (over: Partial<EditionEvent> = {}): EditionEvent => {
  n++;
  const tracker = over.tracker ?? `t${n}`;
  return {
    tracker, id: `e${n}`, day: '2026-12-21', kind: 'politics', unverified: false, outlets: ['A', 'B', 'C'],
    title: `${word(n, 'Par')} ${word(n, 'vot')} ${word(n, 'ley')} ${word(n, 'mes')} ${word(n, 'rio')}`,
    detail: `The vote passed on Monday in chamber ${n}. The law starts in March. It needs a decree.`,
    sources: [{ name: 'Reuters', url: `https://www.reuters.com/world/story-${n}/`, tier: 2 }],
    ...over,
  };
};
const edition = (date: string, events: EditionEvent[]): Edition => ({
  version: 1, date, generatedAt: `${date}T12:00:00Z`, next: [], considered: events.length,
  stories: chooseStories(events, [], date).picks.map(toStory),
  provenance: { method: 'heuristic', generatedAt: `${date}T12:00:00Z`, pipeline: 'edition' },
});

describe('what can be a story', () => {
  it.each([
    [{ day: '2026-12-19' }, /outside/],
    [{ day: '2026-12-23' }, /outside/],
    [{ unverified: true }, /unverified/],
    [{ sources: [{ name: 'Blog', url: 'https://blog.example/x', tier: 3 }] }, /tier 1-2/],
    [{ title: 'Talks resume' }, /too short/],
    [{ detail: ' ' }, /no text/],
  ] as [Partial<EditionEvent>, RegExp][])('%o is not', (over, why) => expect(exclusion(ev(over), TODAY)).toMatch(why));

  it('two outlets at least', () => {
    const alone = ev({ outlets: ['Reuters'] });
    expect(chooseStories([alone, ev()], [], TODAY).picks.map((p) => p.lead.id)).not.toContain(alone.id);
  });
});

describe('one fact is one story', () => {
  it('by happening or by a shared article, but not by a shared live blog', () => {
    const a = ev({ happening: 'hp_1' });
    const b = ev({ happening: 'hp_1' });
    const c = ev({ sources: a.sources });
    expect(groupEvents([a, b, c])).toEqual([[a, b, c]]);
    const live = [{ name: 'Al Jazeera', url: 'https://www.aljazeera.com/news/liveblog/2026/12/21/x', tier: 2 }];
    expect(groupEvents([ev({ sources: live }), ev({ sources: live })])).toHaveLength(2);
  });

  it('the story names the other trackers that tell it', () => {
    const [a, b] = [ev({ happening: 'hp_1', outlets: ['A', 'B', 'C', 'D'] }), ev({ happening: 'hp_1' })];
    const { picks } = chooseStories([a, b], [], TODAY);
    expect(picks).toHaveLength(1);
    expect(toStory(picks[0])).toMatchObject({ tracker: a.tracker, happening: 'hp_1', alsoIn: [{ tracker: b.tracker, eventId: b.id, day: b.day }] });
  });
});

describe('the mix', () => {
  const war = (i: number) => ev({ title: `Missile hits ${word(i, 'Por')} ${word(i, 'dep')} ${word(i, 'cal')} ${word(i, 'muel')}`, kind: 'conflict.assault', domain: 'conflict', outlets: 'ABCDEFGHIJKLMN'.split('') });

  it('never more than five, two of conflict, or one of a tracker', () => {
    const events = [...Array.from({ length: 6 }, (_, i) => war(i)), ...Array.from({ length: 6 }, () => ev()), ev({ tracker: 'same' }), ev({ tracker: 'same' })];
    const { picks } = chooseStories(events, [], TODAY);
    expect(picks).toHaveLength(EDITION_MAX);
    expect(picks.filter((p) => p.conflict)).toHaveLength(MAX_CONFLICT);
    expect(new Set(picks.map((p) => p.lead.tracker)).size).toBe(EDITION_MAX);
  });

  it('keeps a seat for Mexico or Latin America when something there qualifies', () => {
    const loud = Array.from({ length: 6 }, () => ev({ outlets: 'ABCDEFGHIJKLMNOP'.split('') }));
    const quiet = ev({ country: 'PE', outlets: ['A', 'B'] });
    expect(chooseStories([...loud, quiet], [], TODAY).picks.map((p) => p.lead.id)).toContain(quiet.id);
  });

  it('two of one country at most', () => {
    const us = Array.from({ length: 5 }, () => ev({ country: 'US' }));
    expect(chooseStories(us, [], TODAY).picks).toHaveLength(2);
  });

  it('puts the wider story first', () => {
    const [small, wide] = [ev(), ev({ outlets: 'ABCDEFGH'.split('') })];
    expect(chooseStories([small, wide], [], TODAY).picks.map((p) => p.lead.id)).toEqual([wide.id, small.id]);
  });
});

describe('memory', () => {
  it('does not tell again what one of the last seven editions told, by id, happening, article or title', () => {
    const first = [ev({ happening: 'hp_9' }), ev(), ev(), ev()];
    const before = edition('2026-12-21', first);
    expect(before.stories).toHaveLength(4);
    const again = [
      first[1],
      ev({ happening: 'hp_9' }),
      ev({ sources: first[2].sources }),
      ev({ title: `${first[3].title} at last` }),
    ];
    const fresh = ev();
    expect(chooseStories([...again, fresh], [before], TODAY).picks.map((p) => p.lead.id)).toEqual([fresh.id]);
    // Eight days later it is no longer remembered; the edition of today itself never counts (a re-run picks the same).
    expect(chooseStories(first, [{ ...before, date: '2026-12-14' }], TODAY).picks).toHaveLength(4);
    expect(chooseStories(first, [{ ...before, date: TODAY }], TODAY).picks).toHaveLength(4);
  });
});

describe('what kind of story', () => {
  it.each([
    [{ kind: 'conflict.assault', title: 'x' }, true],
    [{ kind: 'economy.trade', title: 'Tanker struck by unknown projectile near Hormuz' }, true],
    [{ kind: 'politics', title: 'Eisenkot wins the confidence vote', domain: 'conflict' }, false],
    [{ kind: 'other', title: 'A quiet day at the border', domain: 'conflict' }, true],
    [{ kind: 'economy.finance', title: 'Bank of Russia holds key rate at 14%', domain: 'economy' }, false],
  ])('%o → conflict %s', (e, want) => expect(isConflict(e)).toBe(want));

  it.each([
    [{ country: 'MX', title: 'x' }, 'mexico'],
    [{ country: 'US', title: 'Sheinbaum says she would meet Trump' }, 'mexico'],
    [{ country: 'CO', title: 'x' }, 'latam'],
    [{ country: 'US', title: 'Order on deportation protections for Venezuelans' }, 'latam'],
    [{ country: 'TR', title: "Turkey's central bank holds its rate" }, undefined],
  ])('%o is near: %s', (e, want) => expect(nearness(e)).toBe(want));
});

describe('text', () => {
  it('drops the credit at the end of a headline, and nothing else', () => {
    expect(storyTitle('Barrot enters Gaza, first such visit since 2023, The National reports')).toBe('Barrot enters Gaza, first such visit since 2023');
    expect(storyTitle('Tanker struck near Hormuz, UKMTO says')).toBe('Tanker struck near Hormuz');
    expect(storyTitle('Colombia severs ties with Cuba, Nicaragua')).toBe('Colombia severs ties with Cuba, Nicaragua');
  });

  it("takes the event's own first two sentences, one when two are too long, and no note about the run", () => {
    expect(storyText('One. Two happened. Three too.')).toBe('One. Two happened.');
    const long = `${'a'.repeat(300)}.`;
    expect(storyText(`A ${long} B ${long}`)).toBe(`A ${long}`);
  });

  it('lists three outlets at most: best tier first, an article before a post, each once', () => {
    const s = (name: string, url: string, tier: number) => ({ name, url, tier });
    expect(storySources([ev({ sources: [
      s('Reuters (Bluesky)', 'https://bsky.app/profile/reuters.com/post/1', 2), s('Reuters', 'https://www.reuters.com/a', 2),
      s('UN News', 'https://news.un.org/a', 1), s('CSIS', 'https://csis.org/a', 3), s('AP', 'https://apnews.com/a', 2),
    ] })]).map((x) => `${x.name} ${x.tier} ${x.url}`)).toEqual([
      'UN News 1 https://news.un.org/a', 'Reuters 2 https://www.reuters.com/a', 'AP 2 https://apnews.com/a',
    ]);
  });
});

describe('upcomingDates', () => {
  const at = (detail: string, over: Partial<EditionEvent> = {}) => upcomingDates([ev({ detail, ...over })], TODAY).map((u) => u.day);
  it('finds the days ahead that a text names, across the new year, and only those', () => {
    expect(at('The pause runs from Dec 24 to Dec 26. The ban starts on January 1, 2027.')).toEqual(['2026-12-24', '2026-12-26', '2027-01-01']);
    expect(at('It resumes on Jan. 1.')).toEqual(['2027-01-01']);
    expect(at('The vote was on Dec 18. The next one is on March 3.')).toEqual([]);
    expect(at('The pause starts on Dec 24.', { unverified: true })).toEqual([]);
  });
  it('keeps the newest event that names a day', () => {
    const [old, recent] = [ev({ tracker: 'x', day: '2026-12-10', detail: 'Launch set for Dec 24.' }), ev({ tracker: 'x', day: '2026-12-20', detail: 'The Dec 24 launch was postponed.' })];
    expect(upcomingDates([old, recent], TODAY)).toMatchObject([{ day: '2026-12-24', eventId: recent.id }]);
  });
});

describe('EditionSchema', () => {
  const ok = edition(TODAY, [ev(), ev(), ev()]);
  it('refuses fewer than three stories, a repeated tracker, and a third story of conflict', () => {
    expect(EditionSchema.safeParse(ok).success).toBe(true);
    expect(EditionSchema.safeParse({ ...ok, stories: ok.stories.slice(1) }).success).toBe(false);
    expect(EditionSchema.safeParse({ ...ok, stories: [...ok.stories, ok.stories[0]] }).success).toBe(false);
    expect(EditionSchema.safeParse({ ...ok, stories: ok.stories.map((s) => ({ ...s, conflict: true })) }).success).toBe(false);
  });
});

describe('offeredDates', () => {
  const u = (day: string, tracker: string, sentence: string) => ({ day, tracker, eventId: 'e', eventDay: '2026-12-01', sentence });
  it('a kept row wins its topic and day, and only near ones are offered', () => {
    const kept = [u('2026-12-31', 'lebanon', 'kept'), u('2027-04-18', 'france', 'far'), u('2026-12-21', 'russia', 'past')];
    const named = [u('2026-12-31', 'lebanon', 'named'), u('2026-12-24', 'russia', 'named')];
    expect(offeredDates(kept, named, '2026-12-22', 12).map((x) => [x.day, x.sentence])).toEqual([['2026-12-24', 'named'], ['2026-12-31', 'kept']]);
    expect(offeredDates(kept, named, '2026-12-22', 1).map((x) => x.sentence)).toEqual(['kept']);
  });
});

describe('also in the economy', () => {
  const f = (id: string, over: Partial<EconomyFact> = {}): EconomyFact => ({ tracker: id, id, day: '2026-12-23', title: `${id} ${id}x ${id}y moved`, sources: [{ tier: 2 }], ...over });
  const ids = (xs: EconomyFact[], told: { id: string; title: string }[] = []) => economyFacts(xs, told, '2026-12-24').map((e) => e.id);
  it('the newest three: by day, then by when the source came out', () => {
    expect(ids([f('brent', { day: '2026-12-22' }), f('pce', { published: '2026-12-23T16:25:00Z' }), f('basra', { published: '2026-12-23T20:56:00Z' }), f('yen')])).toEqual(['basra', 'pce', 'yen']);
  });
  it('nothing the stories told, nothing told twice, nothing old, unverified or without a tier 1-2 source', () => {
    const truce = 'US and China extend trade truce six months';
    expect(ids([f('truce', { title: truce }), f('again', { title: `${truce}, AP reports` })], [{ id: 'x', title: truce }])).toEqual([]);
    expect(ids([f('one', { title: truce }), f('two', { title: `${truce}, AP reports` })])).toEqual(['one']);
    expect(ids([f('old', { day: '2026-12-21' }), f('doubt', { unverified: true }), f('weak', { sources: [{ tier: 3 }] }), f('tomorrow', { day: '2026-12-25' })])).toEqual([]);
  });
  it('two of a topic at most', () => expect(ids(['fed', 'ecb', 'boj'].map((x) => f(x, { tracker: 'markets' })))).toHaveLength(2));
});
