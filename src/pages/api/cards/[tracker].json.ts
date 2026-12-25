/** /api/cards/{slug}.json — asked for by the map when a topic is chosen, told or compared (src/lib/topic-card-node.ts). */
import type { APIRoute, GetStaticPaths } from 'astro';
import { loadAllTrackers } from '../../../lib/tracker-registry';
import { topicCard } from '../../../lib/topic-card-node';

export const getStaticPaths: GetStaticPaths = () =>
  loadAllTrackers().filter((t) => t.status !== 'draft').map((config) => ({ params: { tracker: config.slug }, props: { config } }));

export const GET: APIRoute = ({ props }) =>
  new Response(JSON.stringify(topicCard(props.config)), { headers: { 'Content-Type': 'application/json' } });
