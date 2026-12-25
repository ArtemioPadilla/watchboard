/** /og/es/{topic}.png — the share card of a topic in Spanish (topic-og-card.ts). */
import type { APIRoute, GetStaticPaths } from 'astro';
import { topicCardPng } from '../../../lib/topic-og-card';
import type { TrackerConfig } from '../../../lib/tracker-config';
import { loadAllTrackers } from '../../../lib/tracker-registry';

export const getStaticPaths = (() =>
  loadAllTrackers().filter((t) => t.status !== 'draft').map((config) => ({ params: { tracker: config.slug }, props: { config } }))) satisfies GetStaticPaths;

export const GET: APIRoute = async ({ props }) =>
  new Response((await topicCardPng(props.config as TrackerConfig, 'es')) as BodyInit, { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=86400' } });
