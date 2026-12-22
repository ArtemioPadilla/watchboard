/**
 * The rules of the daily edition over fourteen real days (plan 1.2): the mix
 * holds and nothing is told twice, whatever the bots have filed since.
 */
import { describe, expect, it } from 'vitest';
import { chooseStories, EDITION_MAX, EDITION_MIN, EditionSchema, MAX_CONFLICT, titleOverlap, toStory, type Edition } from '../src/lib/edition';
import { loadEditionEvents } from '../scripts/edition/load';
import { loadAllTrackers } from '../scripts/lib/load-trackers-node';

const LAST = '2026-12-22';
const day = (i: number) => new Date(Date.parse(LAST) - (13 - i) * 86_400_000).toISOString().slice(0, 10);

describe('fourteen editions in a row', () => {
  const events = loadEditionEvents(process.cwd(), loadAllTrackers(), LAST, 20);
  const editions: Edition[] = [];
  for (let i = 0; i < 14; i++) {
    const { picks, considered } = chooseStories(events, editions, day(i));
    if (picks.length < EDITION_MIN) continue;
    const at = `${day(i)}T11:50:00Z`;
    editions.push({ version: 1, date: day(i), generatedAt: at, stories: picks.map(toStory), next: [], considered, provenance: { method: 'heuristic', generatedAt: at, pipeline: 'edition' } });
  }

  it('there are editions, and each one validates', () => {
    expect(editions.length).toBeGreaterThan(0);
    for (const e of editions) expect(EditionSchema.safeParse(e).error?.issues ?? [], e.date).toEqual([]);
  });

  it('the mix: at most five, two of conflict, and always something that is not', () => {
    for (const e of editions) {
      expect(e.stories.length, e.date).toBeLessThanOrEqual(EDITION_MAX);
      expect(e.stories.filter((s) => s.conflict).length, e.date).toBeLessThanOrEqual(MAX_CONFLICT);
      expect(e.stories.some((s) => !s.conflict), e.date).toBe(true);
      for (const s of e.stories) expect(Math.min(...s.sources.map((x) => x.tier)), `${e.date} ${s.eventId}`).toBeLessThanOrEqual(2);
    }
  });

  it('nothing is told twice in a week', () => {
    editions.forEach((e, i) => {
      const before = editions.slice(0, i).filter((p) => Date.parse(e.date) - Date.parse(p.date) <= 7 * 86_400_000).flatMap((p) => p.stories);
      for (const s of e.stories) {
        expect(before.some((b) => b.eventId === s.eventId || (b.happening && b.happening === s.happening) || titleOverlap(b.title.en, s.title.en) >= 0.75), `${e.date} ${s.title.en}`).toBe(false);
      }
    });
  });
});
