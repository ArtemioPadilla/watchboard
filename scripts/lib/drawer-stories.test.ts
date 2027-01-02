import { describe, expect, it } from 'vitest';
import { drawerStories, type DrawerEvent } from './drawer-stories';
import { buildRouteContext, emptyState, ingest, step } from './story-queue';

const ev = (date: string, title: string): DrawerEvent => ({ id: `${date}-${title.length}`, date, title, tier12: 1 });
const none = new Set(['italy']);
const go = (events: DrawerEvent[]) => drawerStories(events, none, '2026-12-30');
const KERING = [
  ev('2026-12-26', 'Video shows the boss of Kering mocking its clients'),
  ev('2026-12-28', 'Shares of Kering fall as clients complain about prices'),
  ev('2026-12-30', "Kering's chief says sorry to the clients he mocked"),
];

describe('drawerStories', () => {
  it('one name on three days is a story that goes on', () => {
    const [p, ...rest] = go([...KERING, ev('2026-12-29', 'A crush at the stadium of Yaoundé kills many people')]);
    expect(rest).toEqual([]);
    expect(p).toMatchObject({ slug: 'kering-2026', name: 'Kering', startDate: '2026-12-26', sighting: { source: 'drawer', tier12: 3 } });
    expect(p.topic).toContain('3 news items on 3 days');
  });

  it('two days are not, nor a country, nor what is over', () => {
    expect(go(KERING.slice(1))).toEqual([]);
    expect(go(KERING.map((e) => ({ ...e, title: e.title.replace('Kering', 'Italy') })))).toEqual([]);
    expect(drawerStories(KERING, none, '2027-02-01')).toEqual([]);
  });

  it('is not folded into a topic that shares a word: the triage already looked for one', () => {
    const now = new Date('2026-12-30T10:00:00Z');
    const ctx = buildRouteContext([{ slug: 'kering-shares', name: 'Kering shares and clients', status: 'active', tags: ['Kering', 'clients', 'shares'] }]);
    const s = step(ingest(emptyState(now), go(KERING), now), { ctx, lastRuns: {}, now });
    expect(s.stories.map((x) => x.status)).toEqual(['queued']);
  });
});
