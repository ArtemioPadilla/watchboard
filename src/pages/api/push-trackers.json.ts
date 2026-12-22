/** The topics the notifications panel offers, fetched when a reader opens it (PushSubscriptionManager.tsx). */
import type { APIRoute } from 'astro';
import { loadAllTrackers } from '../../lib/tracker-registry';
import { trackerNameEs } from '../../lib/tracker-names-es';

export const GET: APIRoute = () => new Response(
  JSON.stringify(loadAllTrackers().filter((t) => t.status === 'active').map((t) => ({ slug: t.slug, shortName: t.shortName, nameEs: trackerNameEs(t.slug), icon: t.icon, domain: t.domain }))),
  { headers: { 'Content-Type': 'application/json' } },
);
