/** `/dates/nigeria/presidential-election.ics` and, in Spanish, `….es.ics`: one date for the reader's calendar. */
import type { APIRoute, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../../lib/tracker-registry';
import { trackerNameEs } from '../../../lib/tracker-names-es';
import { calendarFile } from '../../../lib/upcoming';
import { loadUpcoming } from '../../../lib/upcoming-node';
import type { UpcomingItem } from '../../../lib/schemas';

interface Props { slug: string; topic: string; row: UpcomingItem; locale: 'en' | 'es' }

export const getStaticPaths = (() => loadAllTrackers()
  .filter((t) => t.status !== 'draft')
  .flatMap((t) => loadUpcoming(t.slug).filter((row) => row.date.length === 10).flatMap((row) => [
    { params: { tracker: t.slug, id: row.id }, props: { slug: t.slug, topic: t.shortName, row, locale: 'en' } satisfies Props },
    { params: { tracker: t.slug, id: `${row.id}.es` }, props: { slug: t.slug, topic: trackerNameEs(t.slug) ?? t.shortName, row, locale: 'es' } satisfies Props },
  ]))) satisfies GetStaticPaths;

export const GET: APIRoute<Props> = ({ props, site }) => {
  const url = new URL(`${import.meta.env.BASE_URL}${props.locale === 'es' ? 'es/' : ''}${props.slug}/#sec-upcoming`, site ?? 'https://watchboard.dev').href;
  return new Response(calendarFile({ ...props, url, stamp: new Date().toISOString() }), { headers: { 'Content-Type': 'text/calendar; charset=utf-8' } });
};
