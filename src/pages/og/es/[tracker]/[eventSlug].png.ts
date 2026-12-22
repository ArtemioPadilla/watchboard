/** /og/es/{topic}/{day-event}.png — the share card of a recent event that has a page in Spanish (plan 3.2). */
import type { APIRoute, GetStaticPaths } from 'astro';
import { eventCardLimit, eventCardPng, type EventCardProps } from '../../../../lib/event-card';
import { eventPagePaths } from '../../../../lib/event-page-node';
import { hasEventOgImage } from '../../../../lib/og-event-policy';

export const getStaticPaths = (() => {
  const seen = new Map<string, number>();
  return eventPagePaths('es').filter(({ params: { tracker }, props: { event, ogCutoff } }) => {
    if (!hasEventOgImage(event.resolvedDate, ogCutoff)) return false;
    seen.set(tracker, (seen.get(tracker) ?? 0) + 1);
    return seen.get(tracker)! <= eventCardLimit();
  }).map(({ params, props: { config, event } }) => ({ params: { tracker: params.tracker, eventSlug: params.slug }, props: { config, event, locale: 'es' } satisfies EventCardProps }));
}) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response((await eventCardPng(props as EventCardProps)) as BodyInit, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
