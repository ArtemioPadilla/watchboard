/** The calendar files (plan 4.2) of the dates the topics really hold: one per language, valid, and linked by the page. */
import { describe, expect, it } from 'vitest';
import { getStaticPaths, GET } from '../src/pages/dates/[tracker]/[id].ics';
import { loadAllTrackers } from '../src/lib/tracker-registry';
import { calendarPath } from '../src/lib/upcoming';
import { loadUpcoming } from '../src/lib/upcoming-node';

type Path = { params: { tracker: string; id: string }; props: { slug: string; topic: string; row: { id: string; date: string }; locale: 'en' | 'es' } };
const paths = (getStaticPaths as unknown as () => Path[])();
const topics = loadAllTrackers().filter((t) => t.status !== 'draft');

describe('/dates/{topic}/{id}.ics', () => {
  it('has a file for every link a page can draw, and no other', () => {
    const linked = topics.flatMap((t) => loadUpcoming(t.slug).flatMap((r) => (['en', 'es'] as const).map((l) => calendarPath(t.slug, r, l, '/')).filter(Boolean)));
    expect(paths.map((p) => `/dates/${p.params.tracker}/${p.params.id}.ics`).sort()).toEqual([...linked].sort());
  });

  it('no topic holds two rows of one id', () => {
    for (const t of topics) { const ids = loadUpcoming(t.slug).map((r) => r.id); expect(new Set(ids).size, t.slug).toBe(ids.length); }
  });

  it('every file is one all-day entry that links its topic in its language', async () => {
    for (const p of paths) {
      const res = await (GET as unknown as (c: object) => Response)({ props: p.props, site: new URL('https://watchboard.dev') });
      expect(res.headers.get('Content-Type')).toContain('text/calendar');
      const text = (await res.text()).replace(/\r\n /g, '');
      expect(text.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
      expect(text).toContain(`DTSTART;VALUE=DATE:${p.props.row.date.replace(/-/g, '')}`);
      expect(text).toContain(`URL:https://watchboard.dev/${p.props.locale === 'es' ? 'es/' : ''}${p.props.slug}/#sec-upcoming`);
    }
  });
});
