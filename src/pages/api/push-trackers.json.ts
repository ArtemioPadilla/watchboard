/** The topics the notifications panel offers, fetched when a reader opens it (PushSubscriptionManager.tsx). */
import type { APIRoute } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { topicName } from '../../lib/local-text';

export const GET: APIRoute = () => new Response(
  JSON.stringify(loadAllTrackers().filter((t) => t.status === 'active').map((t) => ({ slug: t.slug, shortName: t.shortName, nameEs: topicName(t.slug, t.shortName, 'es'), icon: t.icon, domain: t.domain }))),
  { headers: { 'Content-Type': 'application/json' } },
);
