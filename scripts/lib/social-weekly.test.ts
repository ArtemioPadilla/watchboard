import { describe, it, expect } from 'vitest';
import { buildWeeklyThread, mergeWeekly, fits, voteLine } from './social-weekly';
import { threadLastPost } from '../bluesky-post';
import { platformLink } from './social-links';
import { hasDisclosure } from '../../src/lib/ai-disclosure';
import { graphemes, withXLabel } from './social-disclosure';
import { isDueOn } from './social-due';

const now = new Date('2026-12-06T16:03:20Z'); // a Sunday run
const long = 'Salvadoran and Haitian forces, with Vectus Global, launched a sea-borne operation on Dec 2–3 that retook a power facility and the Admiral Killick Coast Guard base in Carrefour. Haiti\'s army said it retook the National Penitentiary, and the GSF reported 40 arrests near the airport. PM Fils-Aimé called it a new phase of the fight.';

const trackers = [
  { slug: 'haiti-crisis', name: 'Haiti', digests: [
    { date: '2026-12-05', summary: long, sectionsUpdated: ['events', 'map-points', 'meta'] },
    { date: '2026-12-03', summary: 'Earlier update.', sectionsUpdated: ['events'] },
  ] },
  { slug: 'quiet', name: 'Quiet', digests: [
    { date: '2026-12-05', summary: 'No new verified events this run.', sectionsUpdated: ['meta'] },
  ] },
  { slug: 'old', name: 'Old', digests: [{ date: '2026-11-01', summary: 'Old news.', sectionsUpdated: ['events'] }] },
];

describe('weekly thread (SC-04 / S-e)', () => {
  const e = buildWeeklyThread(trackers, { now, baseUrl: 'https://watchboard.dev', newId: () => 'w1' })!;

  it('is auto-approved, with an honest judge and the analyst voice', () => {
    expect(e.status).toBe('auto_approved');
    expect(e.voice).toBe('analyst');
    expect(e.judge).toMatchObject({ method: 'template', verdict: 'PUBLISH' });
    // So the next poster run puts it on Bluesky without anyone approving it.
    expect(isDueOn(e, 'bluesky', new Date('2026-12-06T18:00:00Z'), { allowAutoApproved: true })).toBe(true);
    // X keeps the owner's gate.
    expect(isDueOn(e, 'x', new Date('2026-12-06T18:00:00Z'), { allowAutoApproved: false })).toBe(false);
  });

  it('leaves out hollow digests and anything older than the week', () => {
    expect(e.threadTweets!.join('\n')).not.toContain('Quiet');
    expect(e.threadTweets!.join('\n')).not.toContain('Old news');
    expect(e.threadTweets![0]).toContain('1 tracker recorded verified news');
    expect(e.threadTweets![1]).toMatch(/^Haiti \(2 updates\)\n/);
  });

  it('every part fits X and Bluesky, the last one with the link appended', () => {
    e.threadTweets!.forEach((t, i, all) => {
      expect(fits(i === all.length - 1 ? `${t}\n\n${e.link}` : t)).toBe(true);
    });
    expect(e.threadTweets![1]).toContain('https://watchboard.dev/haiti-crisis/');
    expect(e.threadTweets![1]).toMatch(/fight\.|airport\.|Carrefour\./);
  });

  it('drops "nothing found" sentences from the summary it quotes', () => {
    const t = buildWeeklyThread([{ slug: 'gaza', name: 'Gaza', digests: [
      { date: '2026-12-05', summary: 'No verifiable new events for Dec 7 were found. The Dec 6 strike entry was enriched with AP reporting. No other events were found.', sectionsUpdated: ['events'] },
    ] }], { now, baseUrl: 'https://watchboard.dev', newId: () => 'g' })!;
    expect(t.threadTweets![1]).toBe('Gaza (1 update)\nThe Dec 6 strike entry was enriched with AP reporting.\nhttps://watchboard.dev/gaza/');
  });

  it('returns null when no tracker had real news', () => {
    expect(buildWeeklyThread([trackers[1]], { now, baseUrl: 'https://watchboard.dev', newId: () => 'x' })).toBeNull();
  });

  it('replaces an earlier unposted weekly thread but never a posted one', () => {
    const daily = { id: 'd', type: 'digest', tracker: 'haiti-crisis', status: 'auto_approved' } as never;
    const oldWeekly = { id: 'o', type: 'thread', tracker: 'watchboard', status: 'auto_approved' } as never;
    const posted = { id: 'p', type: 'thread', tracker: 'watchboard', status: 'posted', postedTo: { bluesky: {} } } as never;
    expect(mergeWeekly([daily, oldWeekly, posted], e as never).map((x: { id: string }) => x.id)).toEqual(['d', 'p', 'w1']);
  });
});

describe('weekly thread links /vote (VT-01)', () => {
  const base = 'https://watchboard.dev';
  const many = Array.from({ length: 14 }, (_, i) => ({
    slug: `tracker-${i}`, name: `Tracker ${i}`,
    digests: [{ date: '2026-12-05', summary: long, sectionsUpdated: ['events'] }],
  }));

  for (const [label, input] of [['one tracker', trackers], ['more trackers than fit', many]] as const) {
    it(`puts the vote link in the last post only, within Bluesky's 300 graphemes with the poster's link and AI label (${label})`, () => {
      const t = buildWeeklyThread(input, { now, baseUrl: base, newId: () => 'v' })!;
      const parts = t.threadTweets!;
      const last = parts[parts.length - 1];
      expect(last.startsWith(voteLine(base))).toBe(true);
      expect(last).toContain('https://watchboard.dev/vote/');
      expect(parts.slice(0, -1).join('\n')).not.toContain('/vote/');
      // The closing line still leads into the link the poster appends.
      expect(last).toMatch(/(Every tracker:|more trackers\.) #Watchboard$/);

      const bsky = threadLastPost(last, platformLink(t.link, 'bluesky', t), t.lang);
      expect(graphemes(bsky)).toBeLessThanOrEqual(300);
      expect(hasDisclosure(bsky)).toBe(true);

      expect(fits(`${last}\n\n${t.link}`)).toBe(true);
      expect(hasDisclosure(withXLabel(`${last}\n\n${platformLink(t.link, 'x', t)}`))).toBe(true);
    });
  }
});

describe('sentence cuts keep decimals and abbreviations', () => {
  it('newsText does not drop the start of a sentence with "5.1" in it', async () => {
    const { newsText, fitSummary } = await import('./social-weekly');
    expect(newsText('A magnitude 5.1 aftershock struck. No new events were found.')).toBe('A magnitude 5.1 aftershock struck.');
    const long = `A magnitude 5.1 aftershock struck the U.S. coast. ${'More detail follows here. '.repeat(20)}`;
    expect(fitSummary(long, (s) => s)).toMatch(/^A magnitude 5\.1 aftershock struck the U\.S\. coast\./);
  });
});

describe('weekly thread never cuts a sentence (2026-12-15)', () => {
  it('leaves out a summary whose first sentence does not fit, instead of cutting it with "…"', async () => {
    const { buildWeeklyThread, fitSummary } = await import('./social-weekly');
    const huge = `${'The longest single sentence anyone ever wrote about this tracker goes on '.repeat(6)}and ends here.`;
    expect(fitSummary(huge, (x) => x)).toBe('');
    const t = buildWeeklyThread([{ slug: 'big', name: 'Big', digests: [{ date: '2026-12-05', summary: huge, sectionsUpdated: ['events'] }] }],
      { now: new Date('2026-12-06T10:00:00Z'), baseUrl: 'https://watchboard.dev', newId: () => 'w' })!;
    expect(t.threadTweets![1]).toBe('Big (1 update)\nhttps://watchboard.dev/big/');
    expect(t.threadTweets!.join('\n')).not.toContain('…');
  });
});
