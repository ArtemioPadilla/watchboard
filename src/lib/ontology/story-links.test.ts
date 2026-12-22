import { describe, expect, it } from 'vitest';
import type { ArcEvent } from './arcs';
import type { EventRelation } from './relations';
import { buildStoryLinks } from './story-links';

const ev = (tracker: string, id: string, date: string, title: string): ArcEvent => ({ tracker, id, date, title });
const rel = (type: EventRelation['type'], earlier: ArcEvent, later: ArcEvent): EventRelation => {
  const end = (e: ArcEvent) => ({ tracker: e.tracker, event: e.id, date: e.date!, title: e.title });
  const [from, to] = type === 'causes' ? [end(earlier), end(later)] : [end(later), end(earlier)];
  return { type, from, to, source: 'title', rule: 'consequence-cue', cue: 'after', clause: '', score: 1, common: [], days: 1 };
};
const ids = (steps: { event: string }[]) => steps.map((s) => s.event);

// Words that no other event of the topic uses, so that no thread links them by itself.
const strike = ev('war', 'strike', '2026-12-18', 'Ukraine strikes Kerch rail bridge');
const halt = ev('war', 'halt', '2026-12-19', 'Trains halted for a day');
const second = ev('war', 'second', '2026-12-20', 'Another attack overnight');
const ferry = ev('war', 'ferry', '2026-12-21', 'Moscow promises boats');
const cut = ev('energy', 'cut', '2026-12-21', 'Power company reports losses');
const alone = ev('war', 'alone', '2026-12-20', 'Budget vote in parliament');

describe('the steps of a story', () => {
  const links = buildStoryLinks({
    events: [ferry, alone, second, halt, strike, cut],
    relations: [rel('causes', strike, halt), rel('respondsTo', halt, second), rel('causes', second, ferry), rel('causes', second, cut)],
  });

  it('walks back to where it comes from, oldest first', () => {
    expect(ids(links.before('war', 'second'))).toEqual(['strike', 'halt']);
    expect(ids(links.before('war', 'ferry', 2))).toEqual(['halt', 'second']);
    expect(links.before('war', 'strike')).toEqual([]);
  });

  it('walks forward through every branch, nearest first, other topics too', () => {
    expect(ids(links.after('war', 'strike', 9))).toEqual(['halt', 'second', 'cut', 'ferry']);
    expect(links.after('war', 'second')[0]).toEqual({ tracker: 'energy', event: 'cut', date: '2026-12-21', title: 'Power company reports losses' });
  });

  it('an event nothing links has no steps', () => {
    expect([...links.before('war', 'alone'), ...links.after('war', 'alone'), ...links.after('war', 'missing')]).toEqual([]);
  });

  it('a relation to an event that has no page is not a step', () => {
    const l = buildStoryLinks({ events: [halt], relations: [rel('causes', strike, halt)] });
    expect(l.before('war', 'halt')).toEqual([]);
  });

  it('a loop in the relations ends', () => {
    const l = buildStoryLinks({ events: [strike, halt], relations: [rel('causes', strike, halt), rel('causes', halt, strike)] });
    expect(ids(l.before('war', 'halt'))).toEqual(['strike']);
    expect(ids(l.after('war', 'halt'))).toEqual(['strike']);
  });

  it('titles that share words the topic rarely uses are one story', () => {
    const filler = Array.from({ length: 30 }, (_, i) => ev('war', `f${i}`, '2026-06-01', `Shelling reported near village number ${i}`));
    const a = ev('war', 'a', '2026-12-18', 'Ukraine strikes Kerch rail bridge linking Crimea to Russia');
    const b = ev('war', 'b', '2026-12-20', 'Kerch rail bridge closed for repairs while passengers wait for ferries');
    const l = buildStoryLinks({ events: [...filler, a, b], relations: [] });
    expect(ids(l.before('war', 'b'))).toEqual(['a']);
    expect(ids(l.after('war', 'a'))).toEqual(['b']);
  });
});
