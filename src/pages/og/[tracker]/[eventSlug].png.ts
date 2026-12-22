/**
 * /og/{topic}/{day-event}.png — the share card of a recent event. Only the
 * events og-event-policy.ts keeps have one: all of them were 16,525 PNGs
 * (695 MB) and pushed the Pages artifact over its limit (B-01). Every other
 * event page names its topic's card.
 */
import type { APIRoute, GetStaticPaths } from 'astro';
import { loadTrackerData } from '../../../lib/data';
import { eventCardLimit, eventCardPng, type EventCardProps } from '../../../lib/event-card';
import { eventToSlug } from '../../../lib/event-slug';
import { eventsWithOgImage } from '../../../lib/og-event-policy';
import { flattenTimelineEvents } from '../../../lib/timeline-utils';
import { loadAllTrackers } from '../../../lib/tracker-registry';

export const getStaticPaths = (() => {
  const paths: { params: { tracker: string; eventSlug: string }; props: EventCardProps }[] = [];
  for (const config of loadAllTrackers().filter((t) => t.status !== 'draft')) {
    let data;
    try {
      data = loadTrackerData(config.slug, config.eraLabel);
    } catch {
      continue;
    }
    for (const event of eventsWithOgImage(flattenTimelineEvents(data.timeline)).slice(0, eventCardLimit())) {
      paths.push({ params: { tracker: config.slug, eventSlug: eventToSlug(event.resolvedDate, event.id) }, props: { config, event, locale: 'en' } });
    }
  }
  return paths;
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response((await eventCardPng(props as EventCardProps)) as BodyInit, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
