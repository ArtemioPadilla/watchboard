import { describe, expect, it } from 'vitest';
import type { TriageLogEntry } from '../hourly-types';
import { MAX_PER_SCAN, namesOf, wideStories } from './wide-stories';

const NOW = new Date('2026-12-30T18:00:00Z');
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();
let n = 0;
const said = (handle: string, title: string, h = 2, over: Partial<TriageLogEntry> = {}): TriageLogEntry => ({
  timestamp: at(h), decision: 'discard', reason: 'low score', confidence: 0, model: null, scanType: 'light',
  candidate: { title, url: `https://bsky.app/profile/${handle}/post/${++n}`, source: `bsky:${handle}`, timestamp: at(h), matchedTracker: null, feedOrigin: 'bluesky' },
  ...over,
});
/** Days of other news, for what is a common word and what is not. */
const past = Array.from({ length: 60 }, (_, i) => said('reuters.com', `Minister of region ${i} opens a school and meets the workers there`, 60 + i));
const none = () => [];
const go = (entries: TriageLogEntry[], names: Parameters<typeof wideStories>[1] = none) => wideStories([...past, ...entries], names, NOW);

const KERING = [
  said('reuters.com', 'Kering CEO likens top customers to cows for milking, magazine reports'),
  said('lemonde.fr', 'Luca de Meo dit que Kering traite comme des vaches certains clients'),
  said('elpais.com', 'El presidente de Kering se disculpa por llamar locos a sus clientes'),
];

describe('wideStories', () => {
  it('joins a story told in three languages by the name nobody was saying before', () => {
    const [s, ...rest] = go(KERING);
    expect(rest).toEqual([]);
    expect(s.why).toBe('3 outlets');
    expect(s.candidate).toMatchObject({ matchedTracker: null, wide: { outlets: 3 } });
    expect(s.candidate.wide!.headlines).toHaveLength(2);
    expect(s.candidate.wide!.urls).toHaveLength(3);
  });

  it('two outlets are not enough, and one outlet three times is one', () => {
    expect(go(KERING.slice(0, 2))).toEqual([]);
    expect(go(['a', 'b', 'c'].map((x) => said('reuters.com', `Kering shares fall again on day ${x} after the remarks`)))).toEqual([]);
  });

  it('a story already routed or queued is not sent again, nor its follow-ups', () => {
    expect(go([...KERING, said('dw.com', 'Kering boss says sorry to clients after remarks', 1, { decision: 'defer' })])).toEqual([]);
    const first = go(KERING)[0].candidate;
    const queued: TriageLogEntry = { ...said('reuters.com', first.title), candidate: first, decision: 'defer' };
    expect(go([...KERING, queued, said('dw.com', 'Kering boss says sorry to clients after remarks', 0.5)])).toEqual([]);
  });

  it('does not chain: what is like a neighbour is not like the story', () => {
    const r = go([
      said('reuters.com', 'Ferry sinks near Zamboanga harbour with ninety passengers aboard'),
      said('apnews.com', 'Ferry sinks near Zamboanga harbour, ninety passengers missing'),
      said('dw.com', 'Rescuers search for passengers aboard sunken Zamboanga ferry'),
      said('bbc.com', 'Passengers aboard a delayed flight wait in Lisbon'),
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].candidate.wide!.headlines.join()).not.toContain('Lisbon');
  });

  it('one headline of a listed outlet that names two known names is enough; Trump and another is not', () => {
    const org = (id: string) => ({ id, kind: 'organization' });
    const names = (t: string) => [...(/SpaceX/.test(t) ? [org('x')] : []), ...(/Anthropic/.test(t) ? [org('a')] : []), ...(/Trump/.test(t) ? [{ id: 't', kind: 'person' }] : [])];
    expect(go([said('reuters.com', 'SpaceX covertly used Anthropic AI to train Grok')], names).map((s) => s.why)).toEqual(['two known names']);
    const trump = Array.from({ length: 12 }, (_, i) => said('reuters.com', `Trump speaks about item ${i} at a rally in place ${i}`));
    expect(go([...trump, said('apnews.com', 'Trump praises the SpaceX launch from his resort')], names)).toEqual([]);
    expect(go([said('somebody.bsky.social', 'SpaceX covertly used Anthropic AI to train Grok')], names)).toEqual([]);
  });

  it('floods no queue', () => {
    const many = ['Zorvia', 'Quendal', 'Brastov', 'Mirelund', 'Tolvane', 'Haskarn'].flatMap((p) =>
      ['reuters.com', 'apnews.com', 'dw.com'].map((o) => said(o, `Earthquake destroys the old town of ${p} overnight`)));
    expect(go(many).length).toBeLessThanOrEqual(MAX_PER_SCAN);
  });
});

describe('namesOf', () => {
  it('reads capitals in a sentence and none in a headline in title case', () => {
    expect([...namesOf('Leaked video shows Gucci chief Luca de Meo mocking customers')]).toEqual(['leaked', 'gucci', 'luca']);
    expect(namesOf('Gucci Owner Faces Backlash Over Leaked Video').size).toBe(0);
  });
});
